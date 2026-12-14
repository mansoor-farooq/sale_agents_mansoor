"""Free, evidence-preserving adapter for the Verdict backend.

This adapter deliberately exposes only Verdict's DNS, public-website and
HTTPS-only signals.  Verdict's SMTP verifier and Bing harvester remain behind
explicit disabled stubs; importing this module never enables either path.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import hashlib
import os
from pathlib import Path
import re
import sys
import time
from typing import Any

from models.company import EnrichedCompany, RawCompany
from models.evidence import BusinessSignal
from sources.base import BaseSource, ProvenanceRecord, build_provenance_record
from tools.provider_policy import FREE_ONLY_LOCKDOWN
from tools.run_context import ProviderStatus, record_call


_VERDICT_BACKEND = Path(
    os.environ.get("VERDICT_BACKEND_PATH", r"E:\mysales\verdict\backend")
)
if _VERDICT_BACKEND.exists() and str(_VERDICT_BACKEND) not in sys.path:
    sys.path.insert(0, str(_VERDICT_BACKEND))


_PARSER_VERSION = "verdict-source-v1"
_MAX_CONCURRENT_REQUESTS = 2
_REQUEST_DELAY_SECONDS = 0.3
_WEBSITE_PATHS = (
    "/",
    "/team",
    "/about",
    "/contact",
    "/ir",
    "/leadership",
    "/company",
    "/about-us",
    "/press",
    "/privacy",
    "/legal",
    "/terms",
    "/careers",
    "/foundation",
    "/impressum",
)
_EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
_EMAIL_NOISE = (
    "example.",
    "gmail.com",
    "yahoo.",
    "hotmail.",
    "outlook.",
    "icloud.",
    "sentry.io",
    "wixpress",
    "domain.com",
    "email.com",
    "u003e",
)


class CapabilityDisabled(RuntimeError):
    """Raised when a risky or paid Verdict capability is requested."""

    def __init__(self, flag: str) -> None:
        self.flag = flag
        super().__init__(f"Verdict capability disabled: {flag}")


def _normalise_domain(value: str | None) -> str:
    domain = (value or "").strip().lower()
    domain = re.sub(r"^https?://", "", domain).split("/", 1)[0].strip(".")
    if domain.startswith("www."):
        domain = domain[4:]
    return domain


def _email_domain(email: str | None) -> str:
    return (email or "").rsplit("@", 1)[-1].strip().lower()


def _dns_source_url(domain: str, check: str) -> str:
    return f"dns://{domain}/{check}"


class VerdictSource(BaseSource):
    """Wrap Verdict's free DNS, website and HTTPS-only intelligence."""

    code = "VERDICT"
    source_name = "verdict"
    name = "Verdict"
    layer = 2
    reliability = 0.7

    def __init__(self, cache_manager=None, rate_limiter=None, org_context=None) -> None:
        super().__init__(cache_manager, rate_limiter)
        self.org_context = org_context
        self._request_semaphore: asyncio.Semaphore | None = None
        self._semaphore_loop: asyncio.AbstractEventLoop | None = None
        self._pace_lock: asyncio.Lock | None = None
        self._pace_loop: asyncio.AbstractEventLoop | None = None
        self._last_request_at = 0.0
        self._harvested_pages: dict[str, list[dict[str, Any]]] = {}

    def _semaphore(self) -> asyncio.Semaphore:
        loop = asyncio.get_running_loop()
        if self._request_semaphore is None or self._semaphore_loop is not loop:
            self._request_semaphore = asyncio.Semaphore(_MAX_CONCURRENT_REQUESTS)
            self._semaphore_loop = loop
        return self._request_semaphore

    def _pace_lock_for_loop(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._pace_lock is None or self._pace_loop is not loop:
            self._pace_lock = asyncio.Lock()
            self._pace_loop = loop
        return self._pace_lock

    async def _pace_request(self) -> None:
        async with self._pace_lock_for_loop():
            elapsed = time.monotonic() - self._last_request_at
            if self._last_request_at and elapsed < _REQUEST_DELAY_SECONDS:
                await asyncio.sleep(_REQUEST_DELAY_SECONDS - elapsed)
            self._last_request_at = time.monotonic()

    @staticmethod
    def _flag_enabled(flag: str) -> bool:
        return os.environ.get(flag, "").strip().lower() in {"1", "true", "yes", "on"}

    def _provenance(
        self,
        *,
        source: str,
        status: str,
        source_url: str | None = None,
        error: str | None = None,
        source_record_date: str | None = None,
    ) -> dict[str, Any]:
        record = build_provenance_record(
            source=source,
            status=status,
            source_url=source_url,
            source_record_date=source_record_date,
            license_note=None,
            parser_version=_PARSER_VERSION,
            error=error,
        )
        ledger_status = (
            ProviderStatus.OK
            if status in {"ok", "partial", "confirmed"}
            else ProviderStatus.EMPTY
            if status in {"no_signal", "unavailable"}
            else ProviderStatus.ERROR
        )
        record_call("verdict", source, ledger_status, error)
        return record

    def _signal(
        self,
        *,
        signal: str,
        signal_type: str,
        source_url: str,
        provenance: dict[str, Any],
        raw_text: str | None = None,
        confidence: float = 0.6,
        metadata: dict[str, Any] | None = None,
    ) -> BusinessSignal:
        return BusinessSignal(
            signal=signal,
            signal_type=signal_type,
            source_url=source_url,
            source_type=self.code,
            source_layer=self.layer,
            source_reliability=self.current_reliability,
            raw_text=raw_text,
            confidence=max(0.0, min(1.0, confidence)),
            metadata={**(metadata or {}), "provenance": provenance},
        )

    async def discover(self, query_params: dict[str, Any]) -> list[RawCompany]:
        """Verdict enriches known companies; it does not discover companies."""
        return []

    async def enrich(
        self, company: EnrichedCompany
    ) -> tuple[EnrichedCompany, list[BusinessSignal]]:
        """Run the bounded free Verdict enrichment pipeline."""
        domain = _normalise_domain(company.domain or company.website)
        signals: list[BusinessSignal] = []
        if not domain:
            provenance = self._provenance(
                source="verdict:enrich",
                status="error",
                error="Company has no domain or website",
            )
            signals.append(
                self._signal(
                    signal="Verdict enrichment unavailable: no company domain",
                    signal_type="verdict_error",
                    source_url="verdict://enrichment",
                    provenance=provenance,
                    confidence=0.0,
                )
            )
            return company, signals

        signals.extend(await self._audit_domain(domain))

        email = (company.main_email or "").strip()
        if email:
            signals.append(await self._precheck(email))
        else:
            provenance = self._provenance(
                source="verdict:precheck",
                status="unavailable",
                source_url=None,
                error="No main email supplied",
            )
            signals.append(
                self._signal(
                    signal="Email precheck unavailable: no main email",
                    signal_type="email_plausibility",
                    source_url=_dns_source_url(domain, "precheck"),
                    provenance=provenance,
                    confidence=0.0,
                )
            )

        signals.append(await self._classify_domain_safe(domain))
        signals.extend(await self._website_harvest(domain))
        for page in self._harvested_pages.get(domain, []):
            if page.get("html"):
                signals.extend(
                    await self._extract_contacts(
                        page["html"], page["url"], domain
                    )
                )

        if email:
            signals.extend(await self._soft_signals(email))
        founder_signal = await self._confirm_founder(domain)
        if founder_signal is not None:
            signals.append(founder_signal)
        return company, signals

    async def _audit_domain(self, domain: str) -> list[BusinessSignal]:
        """Emit one provenance-backed signal for each DNS posture check."""
        try:
            from engine.domain_audit import audit_domain

            result = await asyncio.to_thread(audit_domain, domain)
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:domain_audit",
                status="error",
                error=str(exc),
            )
            return [
                self._signal(
                    signal=f"Domain audit failed: {exc}",
                    signal_type="domain_audit",
                    source_url=_dns_source_url(domain, "audit"),
                    provenance=provenance,
                    confidence=0.0,
                )
            ]

        if result.get("error"):
            status = "error"
            error = str(result["error"])
        else:
            status = "partial" if result.get("partial") else "ok"
            error = None
        checks = result.get("checks") or []
        if not checks:
            provenance = self._provenance(
                source="verdict:domain_audit",
                status=status,
                error=error,
            )
            return [
                self._signal(
                    signal=f"Domain audit: {error or 'no checks returned'}",
                    signal_type="domain_audit",
                    source_url=_dns_source_url(domain, "audit"),
                    provenance=provenance,
                    confidence=0.0,
                    metadata={
                        "score": result.get("score"),
                        "grade": result.get("grade"),
                    },
                )
            ]

        output: list[BusinessSignal] = []
        for check in checks:
            check_id = str(check.get("id") or check.get("label") or "dns")
            check_status = str(check.get("status") or "unknown")
            detail = str(check.get("detail") or "")
            provenance = self._provenance(
                source="verdict:domain_audit",
                status=status,
                error=error,
            )
            output.append(
                self._signal(
                    signal=f"{check_id}: {check_status}"
                    + (f" — {detail}" if detail else ""),
                    signal_type="domain_audit",
                    source_url=_dns_source_url(domain, check_id),
                    provenance=provenance,
                    raw_text=detail or None,
                    confidence=0.7 if check_status != "unknown" else 0.4,
                    metadata={
                        "check": check,
                        "score": result.get("score"),
                        "grade": result.get("grade"),
                        "headline": result.get("headline"),
                        "partial": result.get("partial", False),
                    },
                )
            )
        return output

    async def _precheck(self, email: str) -> BusinessSignal:
        """Run Verdict's DNS-only email plausibility checks."""
        domain = _email_domain(email)
        source_url = _dns_source_url(domain or "email", "precheck")
        try:
            from engine.precheck import precheck

            result = await asyncio.to_thread(precheck, email)
            verdict = str(result.get("verdict") or "UNKNOWN").upper()
            status = "ok" if verdict != "UNKNOWN" else "partial"
            provenance = self._provenance(
                source="verdict:precheck",
                status=status,
            )
            confidence = {
                "PLAUSIBLE": 0.7,
                "RISKY": 0.55,
                "DEAD": 0.65,
                "UNKNOWN": 0.35,
            }.get(verdict, 0.4)
            return self._signal(
                signal=f"Email plausibility: {verdict}",
                signal_type="email_plausibility",
                source_url=source_url,
                provenance=provenance,
                raw_text=str(result.get("detail") or ""),
                confidence=confidence,
                metadata={"verdict": verdict, "checks": result.get("checks", []), "result": result},
            )
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:precheck",
                status="error",
                error=str(exc),
            )
            return self._signal(
                signal=f"Email precheck failed: {exc}",
                signal_type="email_plausibility",
                source_url=source_url,
                provenance=provenance,
                confidence=0.0,
            )

    async def _classify_domain_safe(self, domain: str) -> BusinessSignal:
        """Classify domain posture from DNS only; never probe a catch-all mailbox."""
        domain = _normalise_domain(domain)
        source_url = _dns_source_url(domain, "classification")
        try:
            from engine.verify import (
                CONSUMER_PROVIDERS,
                DISPOSABLE_DOMAINS,
                ENTERPRISE_GATES,
                resolve_mx,
            )

            mx_host, mx_status = await asyncio.to_thread(resolve_mx, domain)
            domain_lower = domain.lower()
            if mx_status == "dnsfail":
                status = "error"
                classification = "unknown"
                error = "DNS lookup failed"
            elif mx_status == "nomx" or not mx_host:
                status = "ok"
                classification = "no_mx"
                error = None
            elif domain_lower in DISPOSABLE_DOMAINS:
                status = "ok"
                classification = "disposable"
                error = None
            elif domain_lower in CONSUMER_PROVIDERS:
                status = "ok"
                classification = "consumer"
                error = None
            elif any(gate in mx_host.lower() for gate in ENTERPRISE_GATES):
                status = "ok"
                classification = "enterprise_gateway"
                error = None
            else:
                status = "ok"
                classification = "business"
                error = None

            provenance = self._provenance(
                source="verdict:classify_domain_safe",
                status=status,
                error=error,
            )
            return self._signal(
                signal=f"Domain classification: {classification}",
                signal_type="domain_classification",
                source_url=source_url,
                provenance=provenance,
                confidence=0.75 if status == "ok" else 0.0,
                metadata={
                    "classification": classification,
                    "mx_host": mx_host,
                    "mx_status": mx_status,
                    "catch_all": "unknown",
                },
            )
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:classify_domain_safe",
                status="error",
                error=str(exc),
            )
            return self._signal(
                signal=f"Domain classification failed: {exc}",
                signal_type="domain_classification",
                source_url=source_url,
                provenance=provenance,
                confidence=0.0,
                metadata={"classification": "unknown", "catch_all": "unknown"},
            )

    async def _website_harvest(self, domain: str) -> list[BusinessSignal]:
        """Crawl Verdict's company-owned paths without its Bing branch."""
        from tools import crawl_policy
        from tools.scraper import OK, scrape_url

        domain = _normalise_domain(domain)
        urls = [
            f"https://{host}{path}"
            for host in (domain, f"www.{domain}")
            for path in _WEBSITE_PATHS
        ]
        self._harvested_pages[domain] = []

        async def fetch_one(url: str) -> tuple[str, dict[str, Any]]:
            policy, reason = crawl_policy.check_url(url)
            if policy is not crawl_policy.CrawlPolicy.ALLOWED_AUTOMATED:
                return url, {
                    "url": url,
                    "html": "",
                    "outcome": "POLICY_BLOCKED",
                    "status_code": 0,
                    "error": str(reason),
                }
            try:
                async with self._semaphore():
                    await self.rate_limiter.acquire("website", 25)
                    await self._pace_request()
                    page = await scrape_url(
                        url,
                        timeout_ms=12_000,
                        use_playwright=False,
                        respect_robots=True,
                    )
                return url, {
                    "url": page.final_url or page.url or url,
                    "requested_url": url,
                    "html": page.raw_html if page.outcome == OK else "",
                    "outcome": page.outcome,
                    "status_code": page.status_code,
                    "error": page.error,
                    "retrieved_at": page.retrieved_at,
                    "source_record_date": page.source_record_date,
                    "emails": self._website_emails(page.raw_html, domain)
                    if page.outcome == OK
                    else [],
                }
            except Exception as exc:
                return url, {
                    "url": url,
                    "html": "",
                    "outcome": "NETWORK_ERROR",
                    "status_code": 0,
                    "error": str(exc),
                }

        results = await asyncio.gather(*(fetch_one(url) for url in urls))
        signals: list[BusinessSignal] = []
        for requested_url, page in results:
            self._harvested_pages[domain].append(page)
            outcome = str(page.get("outcome") or "NETWORK_ERROR")
            ok = outcome == OK
            status = "ok" if ok else "error"
            error = None if ok else (
                f"HTTP {page['status_code']}"
                if page.get("status_code")
                else str(page.get("error") or outcome)
            )
            source_url = str(page.get("url") or requested_url)
            provenance = self._provenance(
                source="verdict:website_harvest",
                status=status,
                source_url=source_url,
                error=error,
                source_record_date=page.get("source_record_date"),
            )
            signals.append(
                self._signal(
                    signal=(
                        f"Website fetched: {source_url}"
                        if ok
                        else f"Website fetch {outcome}: {requested_url}"
                    ),
                    signal_type="website_page",
                    source_url=source_url,
                    provenance=provenance,
                    confidence=0.65 if ok else 0.0,
                    metadata={
                        "requested_url": requested_url,
                        "final_url": page.get("url"),
                        "outcome": outcome,
                        "status_code": page.get("status_code", 0),
                        "emails_observed": page.get("emails", []),
                    },
                )
            )
        return signals

    @staticmethod
    def _website_emails(html: str, domain: str) -> list[str]:
        found: set[str] = set()
        target = _normalise_domain(domain)
        for match in _EMAIL_RE.findall(html or ""):
            email = match.lower().strip(".,;:)]}")
            local, separator, email_domain = email.rpartition("@")
            if not separator or _normalise_domain(email_domain) != target:
                continue
            if any(noise in email for noise in _EMAIL_NOISE):
                continue
            if local and email_domain:
                found.add(email)
        return sorted(found)

    async def _extract_contacts(
        self, html: str, url: str, domain: str
    ) -> list[BusinessSignal]:
        """Parse published contacts and attach the page as their provenance."""
        try:
            from research.contact_audit import extract_contacts, strip_tags

            # An empty wanted token means "all non-noise addresses" in Verdict's
            # parser.  Restrict the adapter result back to the target company
            # domain so external counsel addresses are not silently promoted.
            extracted = await asyncio.to_thread(extract_contacts, html, ("",))
            visible_text = strip_tags(html)
            target = _normalise_domain(domain)
            output: list[BusinessSignal] = []
            for email in sorted(extracted):
                if _email_domain(email) != target:
                    continue
                provenance = self._provenance(
                    source="verdict:extract_contacts",
                    status="ok",
                    source_url=url,
                )
                output.append(
                    self._signal(
                        signal=f"Published email observed: {email}",
                        signal_type="published_email",
                        source_url=url,
                        provenance=provenance,
                        raw_text=email,
                        confidence=0.8,
                        metadata={"email": email, "domain": target},
                    )
                )
            # Keep the parser's visible-text operation explicit without storing
            # a whole page in the evidence record.
            _ = visible_text[:1]
            return output
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:extract_contacts",
                status="error",
                source_url=url,
                error=str(exc),
            )
            return [
                self._signal(
                    signal=f"Contact extraction failed: {exc}",
                    signal_type="published_email_error",
                    source_url=url,
                    provenance=provenance,
                    confidence=0.0,
                )
            ]

    async def _soft_signals(self, email: str) -> list[BusinessSignal]:
        """Emit positive-only Gravatar/M365 HTTPS signals; no negative inference."""
        try:
            from engine.soft_signals import gather
            from engine.verify import resolve_mx

            mx, _ = await asyncio.to_thread(resolve_mx, _email_domain(email))
            result = await asyncio.to_thread(gather, email, mx)
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:soft_signals",
                status="error",
                error=str(exc),
            )
            return [
                self._signal(
                    signal=f"Soft signal lookup failed: {exc}",
                    signal_type="soft_email_signal",
                    source_url="verdict://soft-signals",
                    provenance=provenance,
                    confidence=0.0,
                )
            ]

        attempted = result.get("sources") or []
        if not attempted:
            provenance = self._provenance(
                source="verdict:soft_signals",
                status="unavailable",
                error="No soft-signal provider returned an observation",
            )
            return [
                self._signal(
                    signal="No positive soft email signal available",
                    signal_type="soft_email_signal",
                    source_url="verdict://soft-signals",
                    provenance=provenance,
                    confidence=0.0,
                    metadata={"positive_only": True},
                )
            ]

        output: list[BusinessSignal] = []
        for item in attempted:
            source = str(item.get("source") or "unknown")
            observed = str(item.get("signal") or "none")
            positive = observed == "real"
            status = "ok" if positive else "unavailable" if source == "microsoft365" else "no_signal"
            source_url = (
                f"https://www.gravatar.com/avatar/{hashlib.md5(email.strip().lower().encode('utf-8')).hexdigest()}?d=404&s=1"
                if source == "gravatar"
                else "https://login.microsoftonline.com/common/GetCredentialType"
                if source == "microsoft365"
                else "verdict://soft-signals"
            )
            provenance = self._provenance(
                source=f"verdict:soft_signals:{source}",
                status=status,
                source_url=source_url,
                error=None if positive else "No positive signal; this is not mailbox invalidity",
            )
            output.append(
                self._signal(
                    signal=(
                        f"{source} positive signal for {email}"
                        if positive
                        else f"{source} returned no positive signal for {email}"
                    ),
                    signal_type="soft_email_signal",
                    source_url=source_url,
                    provenance=provenance,
                    raw_text=str(item.get("detail") or "") or None,
                    confidence=0.8 if positive else 0.2,
                    metadata={
                        "provider": source,
                        "signal": observed,
                        "positive_only": True,
                        "result": item,
                    },
                )
            )
        return output

    async def _confirm_founder(self, domain: str) -> BusinessSignal | None:
        """Confirm a named M365 founder contact and add missing provenance."""
        try:
            from research.find_founders import confirm_founder

            result = await asyncio.to_thread(confirm_founder, _normalise_domain(domain))
        except Exception as exc:
            self.record_source_failure()
            provenance = self._provenance(
                source="verdict:find_founders",
                status="error",
                source_url="https://login.microsoftonline.com/common/GetCredentialType",
                error=str(exc),
            )
            return self._signal(
                signal=f"Founder confirmation failed: {exc}",
                signal_type="founder_confirmation_error",
                source_url="https://login.microsoftonline.com/common/GetCredentialType",
                provenance=provenance,
                confidence=0.0,
            )

        if not result:
            return None
        source_url = "https://login.microsoftonline.com/common/GetCredentialType"
        provenance = self._provenance(
            source="verdict:find_founders",
            status="confirmed",
            source_url=source_url,
        )
        return self._signal(
            signal=f"Confirmed decision maker: {result.get('name', 'unknown')} <{result.get('email', '')}>",
            signal_type="founder_confirmation",
            source_url=source_url,
            provenance=provenance,
            raw_text=str(result.get("name") or ""),
            confidence=0.9,
            metadata={
                "domain": result.get("domain"),
                "email": result.get("email"),
                "name": result.get("name"),
                "mx": result.get("mx"),
                "verification": "M365 HTTPS; not SMTP",
            },
        )

    def _disabled(self, flag: str) -> None:
        # Even if a flag is manually enabled, these methods are intentionally
        # placeholders until a separately approved slice implements the path.
        if FREE_ONLY_LOCKDOWN or not self._flag_enabled(flag):
            raise CapabilityDisabled(flag)
        raise CapabilityDisabled(f"{flag} (implementation deferred)")

    async def _verify_smtp(self, email: str) -> None:
        """SMTP mailbox verification — RISKY and disabled."""
        self._disabled("ENABLE_SMTP_PROBE")

    async def verify(self, email: str) -> None:
        """Verdict's full verifier — RISKY and disabled."""
        self._disabled("ENABLE_SMTP_PROBE")

    async def verify_email(self, email: str) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def _bing_search(self, query: str) -> None:
        """Bing HTML search — RISKY and disabled."""
        self._disabled("ENABLE_BING_SEARCH")

    async def find_for_domain(self, domain: str) -> None:
        self._disabled("ENABLE_BING_SEARCH")

    async def find_people(self, domain: str) -> None:
        self._disabled("ENABLE_BING_SEARCH")

    async def _rcpt(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def _probe_multi(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def _probe_port(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def _test_egress(self) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def egress_smtp_open(self) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def resolve_unknown(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def probe(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def reprobe(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")

    async def assess(self, *args, **kwargs) -> None:
        self._disabled("ENABLE_SMTP_PROBE")
