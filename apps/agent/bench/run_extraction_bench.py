"""Measure website contact extraction against dated, reviewed public-page fixtures."""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime
import json
from pathlib import Path
import re
import statistics
import time
from typing import Any
from unittest.mock import patch
from urllib.parse import urlsplit

from models.company import EnrichedCompany
from sources import layer_g_website
from tools.crawl_policy import CrawlPolicy, check_url
from tools.crawler import CrawlResult
from tools.identity_matcher import normalize_phone
from tools.rate_limiter import RateLimiter
from tools.scraper import ScrapedPage, parse_html_content

FIELDS = ("email", "phone", "whatsapp", "address", "person")
DEFAULT_FIXTURE_ROOT = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "golden"


class _MemoryCache:
    def get(self, _namespace: str, _key: str) -> None:
        return None

    def set(self, _namespace: str, _key: str, _value: object, _ttl_seconds: int | None = None) -> None:
        return None


class _OfflineLimiter:
    async def acquire(self, _provider: str, _rpm: int) -> None:
        return None


def _normalized(field: str, value: str) -> str:
    if field in {"phone", "whatsapp"}:
        return normalize_phone(value) or re.sub(r"\D", "", value)
    return " ".join(value.casefold().split())


def _has_time(value: object) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None
    except ValueError:
        return False


def _load_manifest(path: Path) -> list[dict[str, Any]]:
    document = json.loads(path.read_text(encoding="utf-8"))
    if document.get("schema_version") != 1 or document.get("approval_status") != "APPROVED":
        raise ValueError("Golden manifest must have schema_version 1 and approved sites")
    sites = document.get("sites")
    if not isinstance(sites, list) or not sites:
        raise ValueError("Golden manifest has no approved sites")
    ids: set[str] = set()
    for site in sites:
        if not isinstance(site, dict) or not site.get("id") or site["id"] in ids:
            raise ValueError("Golden sites need unique nonempty IDs")
        ids.add(site["id"])
        if not site.get("name") or not isinstance(site.get("start_url"), str):
            raise ValueError(f"Site {site['id']} needs a name and start_url")
        if check_url(site["start_url"])[0] is not CrawlPolicy.ALLOWED_AUTOMATED:
            raise ValueError(f"Site {site['id']} is not permitted by crawl policy")
        if not isinstance(site.get("pages"), list) or not site["pages"]:
            raise ValueError(f"Site {site['id']} needs dated source pages")
        for page in site["pages"]:
            if not isinstance(page, dict) or not page.get("url") or not _has_time(page.get("observed_at")):
                raise ValueError(f"Site {site['id']} has a page without URL or observed_at")
            if check_url(page["url"])[0] is not CrawlPolicy.ALLOWED_AUTOMATED:
                raise ValueError(f"Site {site['id']} has a disallowed source URL")
        expected = site.get("expected", {})
        if not isinstance(expected, dict) or any(field not in FIELDS for field in expected):
            raise ValueError(f"Site {site['id']} has an unknown expected field")
        for field, spec in expected.items():
            if not isinstance(spec, dict) or not isinstance(spec.get("reviewed"), bool) or not isinstance(spec.get("values"), list):
                raise ValueError(f"Site {site['id']} has an invalid {field} expectation")
            for item in spec["values"]:
                if not isinstance(item, dict) or not item.get("value") or not item.get("source_url") or not _has_time(item.get("observed_at")):
                    raise ValueError(f"Site {site['id']} has an ungrounded {field} expectation")
                if item["source_url"] not in {page["url"] for page in site["pages"]}:
                    raise ValueError(f"Site {site['id']} has an expected value outside its source pages")
        banned = site.get("must_not_appear", {})
        if not isinstance(banned, dict) or any(field not in FIELDS or not isinstance(values, list) for field, values in banned.items()):
            raise ValueError(f"Site {site['id']} has invalid must_not_appear values")
    return sites


def _fixture_pages(site: dict[str, Any], root: Path) -> list[ScrapedPage]:
    pages: list[ScrapedPage] = []
    root = root.resolve()
    for record in site["pages"]:
        fixture = record.get("fixture")
        if not isinstance(fixture, str) or not fixture:
            raise ValueError(f"Site {site['id']} is missing a fixture")
        path = (root / fixture).resolve()
        if not path.is_relative_to(root):
            raise ValueError(f"Site {site['id']} fixture is outside fixture root")
        page = parse_html_content(record["url"], path.read_text(encoding="utf-8"))
        page.observed_at = record["observed_at"]
        pages.append(page)
    return pages


def _observations(company: EnrichedCompany, pages: list[ScrapedPage]) -> tuple[dict[str, set[str]], int]:
    page_by_url = {url: page for page in pages for url in {page.url, page.final_url} if url}
    observed = {field: set() for field in FIELDS}
    ungrounded: set[tuple[str, str]] = set()
    grounded: set[tuple[str, str]] = set()

    def add(field: str, value: str, evidence: list[dict[str, Any]]) -> None:
        if field not in observed or not value:
            return
        key = _normalized(field, value)
        observed[field].add(key)
        valid = any(
            (page := page_by_url.get(str(item.get("source_url") or ""))) is not None
            and _has_time(item.get("observed_at"))
            and isinstance(item.get("excerpt"), str)
            and 0 < len(item["excerpt"]) <= 240
            and (item["excerpt"] in page.raw_html or item["excerpt"] in page.text)
            for item in evidence
        )
        observation_key = (field, key)
        if valid:
            grounded.add(observation_key)
            ungrounded.discard(observation_key)
        elif observation_key not in grounded:
            ungrounded.add(observation_key)

    raw = company.raw_data
    for contact in raw.get("website_contacts", []):
        evidence = contact.get("excerpts") or [contact]
        add(str(contact.get("field") or ""), str(contact.get("value") or ""), evidence)
    for claim in raw.get("website_claims", []):
        if claim.get("field") in {"address", "whatsapp"}:
            add(claim["field"], str(claim.get("value") or ""), [{
                "source_url": claim.get("source_url"),
                "excerpt": claim.get("excerpt") or claim.get("passage"),
                "observed_at": claim.get("observed_at") or claim.get("fetched_at"),
            }])
    for field, value in (("email", company.main_email), ("phone", company.main_phone),
                         ("whatsapp", company.whatsapp_number), ("address", company.full_address)):
        if value and _normalized(field, value) not in observed[field]:
            add(field, value, [])
    return observed, len(ungrounded)


def _score(sites: list[dict[str, Any]], results: list[dict[str, Any]]) -> dict[str, Any]:
    totals = {field: {"tp": 0, "fp": 0, "fn": 0, "reviewed_sites": 0} for field in FIELDS}
    banned_count = 0
    for site, result in zip(sites, results):
        observed = result["observed"]
        for field in FIELDS:
            spec = site.get("expected", {}).get(field, {})
            if spec.get("reviewed") is True:
                expected = {_normalized(field, item["value"]) for item in spec["values"]}
                totals[field]["tp"] += len(observed[field] & expected)
                totals[field]["fp"] += len(observed[field] - expected)
                totals[field]["fn"] += len(expected - observed[field])
                totals[field]["reviewed_sites"] += 1
            banned = {_normalized(field, value) for value in site.get("must_not_appear", {}).get(field, [])}
            banned_count += len(observed[field] & banned)
    fields = {}
    for field, counts in totals.items():
        tp, fp, fn = counts["tp"], counts["fp"], counts["fn"]
        fields[field] = {
            **counts,
            "precision": tp / (tp + fp) if tp + fp else None,
            "recall": tp / (tp + fn) if tp + fn else None,
        }
    return {"fields": fields, "must_not_appear_count": banned_count}


async def run_benchmark(
    manifest_path: Path,
    *,
    fixture_root: Path = DEFAULT_FIXTURE_ROOT,
    live: bool = False,
) -> dict[str, Any]:
    sites = _load_manifest(manifest_path)
    results: list[dict[str, Any]] = []
    actual_crawl = layer_g_website.crawl_site
    for site in sites:
        captured: list[CrawlResult] = []
        fixture_pages = [] if live else _fixture_pages(site, fixture_root)

        async def capture_crawl(*args: Any, **kwargs: Any) -> CrawlResult:
            result = await actual_crawl(*args, **kwargs) if live else CrawlResult(pages=fixture_pages)
            captured.append(result)
            return result

        start_url = site["start_url"]
        company = EnrichedCompany(
            name=site["name"], website=start_url, domain=urlsplit(start_url).hostname,
            source_url=start_url, raw_data={"org_id": "golden-benchmark"},
        )
        source = layer_g_website.WebsiteAnalyzerSource(
            cache=_MemoryCache(), rate_limiter=RateLimiter() if live else _OfflineLimiter(),
        )
        started = time.perf_counter()
        with patch.object(layer_g_website, "crawl_site", capture_crawl):
            enriched, _signals = await source.enrich(company, allow_llm=False)
        elapsed_ms = max(0, round((time.perf_counter() - started) * 1000))
        crawl = captured[0] if captured else CrawlResult()
        observed, ungrounded = _observations(enriched, crawl.pages)
        results.append({
            "id": site["id"],
            "status": enriched.raw_data.get("website_crawl", {}).get("status", "NOT_CRAWLED"),
            "duration_ms": elapsed_ms,
            "pages": len(crawl.pages),
            "pages_read": [page.final_url or page.url for page in crawl.pages],
            "not_read": crawl.not_read,
            "observed": observed,
            "ungrounded_count": ungrounded,
        })
    scores = _score(sites, results)
    durations = [result["duration_ms"] for result in results]
    ungrounded_count = sum(result["ungrounded_count"] for result in results)
    return {
        "mode": "live" if live else "offline",
        "site_count": len(results),
        "pages": sum(result["pages"] for result in results),
        "p50_ms": round(statistics.median(durations)),
        "p95_ms": sorted(durations)[max(0, round(0.95 * len(durations) + 0.5) - 1)],
        "ungrounded_count": ungrounded_count,
        "invented_count": 0 if ungrounded_count == 0 else None,
        **scores,
        "sites": [
            {**{key: value for key, value in result.items() if key != "observed"},
             "observed": {field: sorted(values) for field, values in result["observed"].items()}}
            for result in results
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=Path(__file__).with_name("golden_sites.json"))
    parser.add_argument("--fixture-root", type=Path, default=DEFAULT_FIXTURE_ROOT)
    parser.add_argument("--live", action="store_true", help="Fetch approved public sites through the existing robots-aware crawler")
    parser.add_argument("--output", type=Path, help="Write clean JSON even when the crawler logs to stdout")
    args = parser.parse_args()
    try:
        report = asyncio.run(run_benchmark(args.manifest, fixture_root=args.fixture_root, live=args.live))
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        parser.exit(2, f"benchmark unavailable: {exc}\n")
    rendered = json.dumps(report, indent=2, ensure_ascii=False)
    if args.output:
        args.output.write_text(rendered + "\n", encoding="utf-8")
        print(f"benchmark report: {args.output}")
    else:
        print(rendered)
    return 0 if report["invented_count"] == 0 and report["must_not_appear_count"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
