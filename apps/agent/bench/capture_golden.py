"""Capture only policy-permitted public HTML into the reviewed golden manifest."""

from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from urllib.parse import urlsplit

from tools.crawl_policy import CrawlPolicy, check_url
from tools.scraper import OK, scrape_url

from bench.run_extraction_bench import DEFAULT_FIXTURE_ROOT


async def capture(manifest_path: Path, fixture_root: Path) -> list[dict[str, object]]:
    document = json.loads(manifest_path.read_text(encoding="utf-8"))
    fixture_root.mkdir(parents=True, exist_ok=True)
    root = fixture_root.resolve()
    outcomes: list[dict[str, object]] = []
    for site in document["sites"]:
        start_host = (urlsplit(site["start_url"]).hostname or "").removeprefix("www.")
        for record in site["pages"]:
            url = record["url"]
            host = (urlsplit(url).hostname or "").removeprefix("www.")
            if host != start_host or check_url(url)[0] is not CrawlPolicy.ALLOWED_AUTOMATED:
                raise ValueError(f"Disallowed golden URL for {site['id']}")
            target = (root / record["fixture"]).resolve()
            if not target.is_relative_to(root):
                raise ValueError(f"Fixture outside golden directory for {site['id']}")
            if target.exists():
                raise FileExistsError(f"Fixture already exists: {target}")
            page = await scrape_url(url, use_playwright=False, timeout_ms=15000)
            outcome = {"site": site["id"], "url": url, "outcome": page.outcome, "status_code": page.status_code}
            if page.outcome == OK and page.raw_html:
                target.write_text(page.raw_html, encoding="utf-8")
                record["observed_at"] = page.retrieved_at or datetime.now(timezone.utc).isoformat()
                record["final_url"] = page.final_url or url
                record["sha256"] = hashlib.sha256(target.read_bytes()).hexdigest()
                outcome["bytes"] = target.stat().st_size
            else:
                record["capture_status"] = page.outcome
            outcomes.append(outcome)
    manifest_path.write_text(json.dumps(document, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return outcomes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=Path(__file__).with_name("golden_sites.json"))
    parser.add_argument("--fixture-root", type=Path, default=DEFAULT_FIXTURE_ROOT)
    args = parser.parse_args()
    print(json.dumps(asyncio.run(capture(args.manifest, args.fixture_root)), indent=2))


if __name__ == "__main__":
    main()
