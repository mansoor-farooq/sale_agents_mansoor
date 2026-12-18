from __future__ import annotations

from datetime import datetime, timezone
import asyncio
import random
import re
import smtplib
import string
from typing import Any

import dns.resolver
import httpx
import structlog

from config import settings
from models.enums import EmailStatus
from tools.cache_manager import CacheManager
from tools.rate_limiter import RateLimiter
from tools.run_context import ProviderStatus, describe_exception, record_call, status_from_exception
from tools.provider_policy import guard, is_allowed

logger = structlog.get_logger()

EMAIL_SYNTAX_RE = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


def _check_mx_sync(domain: str) -> tuple[bool, str]:
    try:
        answers = dns.resolver.resolve(domain, "MX", lifetime=3.0)
        return (len(answers) > 0, "mx_found" if answers else "no_mx")
    except dns.resolver.NXDOMAIN:
        return (False, "nxdomain")
    except dns.resolver.NoAnswer:
        return (False, "no_mx_record")
    except Exception as exc:
        logger.debug("dns_mx_lookup_inconclusive", domain=domain, error=str(exc))
        return (False, "dns_inconclusive")


def _mx_host_sync(domain: str) -> str | None:
    try:
        answers = dns.resolver.resolve(domain, "MX", lifetime=3.0)
        return str(sorted(answers, key=lambda r: r.preference)[0].exchange).rstrip(".")
    except Exception:
        return None


def _rcpt_code_sync(mx_host: str, address: str, helo: str, mail_from: str) -> int | None:
    """Return the SMTP reply code for RCPT TO, or None when the probe could not run (no mail is sent)."""
    try:
        server = smtplib.SMTP(timeout=7)
        try:
            server.connect(mx_host, 25)
            server.helo(helo)
            server.mail(mail_from)
            code, _ = server.rcpt(address)
            return int(code)
        finally:
            try:
                server.quit()
            except Exception:
                pass
    except Exception:
        return None


def smtp_probe_sync(email: str, domain: str) -> dict[str, Any] | None:
    """Free RCPT probe with catch-all detection. None = inconclusive (port blocked, timeout, greylisting)."""
    mx_host = _mx_host_sync(domain)
    if not mx_host:
        return None
    helo = settings.EMAIL_SMTP_PROBE_HELO or "localhost"
    mail_from = settings.EMAIL_SMTP_PROBE_FROM or f"postmaster@{helo}"
    bogus = "".join(random.choices(string.ascii_lowercase + string.digits, k=16)) + "@" + domain
    bogus_code = _rcpt_code_sync(mx_host, bogus, helo, mail_from)
    if bogus_code is None:
        return None
    if 200 <= bogus_code < 300:
        return {"status": EmailStatus.CATCH_ALL.value, "sub_status": "catch_all_accepts_random_recipient"}
    if not 500 <= bogus_code < 600:
        return None  # 4xx / greylisting: the server did not give a definite answer
    real_code = _rcpt_code_sync(mx_host, email, helo, mail_from)
    if real_code is None:
        return None
    if 200 <= real_code < 300:
        return {"status": EmailStatus.VERIFIED.value, "sub_status": "smtp_rcpt_accepted_random_rejected"}
    if 500 <= real_code < 600:
        return {"status": EmailStatus.INVALID.value, "sub_status": f"smtp_rcpt_rejected_{real_code}"}
    return None


async def verify_email(
    email: str,
    cache: CacheManager | None = None,
    rate_limiter: RateLimiter | None = None,
    allow_paid: bool = True,
) -> dict[str, Any]:
    """Verify business email via ZeroBounce or honest DNS/MX fallback (never fabricates VERIFIED)."""
    normalized = (email or "").strip().lower()
    now_iso = datetime.now(timezone.utc).isoformat()

    if not normalized or not EMAIL_SYNTAX_RE.match(normalized):
        return {
            "email": normalized,
            "status": EmailStatus.INVALID.value,
            "sub_status": "invalid_syntax",
            "mx_found": False,
            "provider": "syntax_check",
            "checked_at": now_iso,
        }

    cache_mgr = cache or CacheManager()
    cached = cache_mgr.get("email_verification", normalized) if allow_paid and is_allowed("zerobounce") else None
    if cached is not None:
        return cached

    zb_keys = [
        k.strip()
        for k in (
            settings.ZEROBOUNCE_API_KEY,
            settings.ZEROBOUNCE_API_KEY_FALLBACK,
        )
        if k and k.strip()
    ]
    if not allow_paid and zb_keys:
        record_call(
            "zerobounce",
            "email_verification",
            ProviderStatus.BLOCKED,
            "disabled_by_free_only_callsite",
        )
    if allow_paid and zb_keys:
        rl = rate_limiter or RateLimiter()
        for idx, api_key in enumerate(zb_keys):
            if not guard("zerobounce", "email_verification"):
                break
            await rl.acquire("zerobounce", settings.ZEROBOUNCE_REQUESTS_PER_MINUTE)
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    if not guard("zerobounce", "email_verification"):
                        break
                    resp = await client.get(
                        "https://api.zerobounce.net/v2/validate",
                        params={"api_key": api_key, "email": normalized},
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    if data.get("error"):
                        raise RuntimeError(str(data["error"]))
                    zb_status = str(data.get("status", "")).lower()
                    mapped = {
                        "valid": EmailStatus.VERIFIED.value,
                        "catch-all": EmailStatus.CATCH_ALL.value,
                        "invalid": EmailStatus.INVALID.value,
                        "spamtrap": EmailStatus.INVALID.value,
                        "abuse": EmailStatus.INVALID.value,
                        "do_not_mail": EmailStatus.INVALID.value,
                        "unknown": EmailStatus.UNVERIFIED.value,
                    }.get(zb_status, EmailStatus.UNVERIFIED.value)

                    result = {
                        "email": normalized,
                        "status": mapped,
                        "sub_status": data.get("sub_status") or zb_status,
                        "mx_found": bool(data.get("mx_found", True)),
                        "provider": "zerobounce",
                        "checked_at": now_iso,
                    }
                    cache_mgr.set("email_verification", normalized, result)
                    record_call("zerobounce", "email_verification", ProviderStatus.OK)
                    return result
            except Exception as exc:
                record_call("zerobounce", "email_verification", status_from_exception(exc))
                logger.warning(
                    "zerobounce_verification_failed",
                    email=normalized,
                    key_index=idx,
                    error=describe_exception(exc),
                )

    domain = normalized.split("@", 1)[1]
    mx_found, reason = _check_mx_sync(domain)
    if mx_found and settings.EMAIL_SMTP_PROBE_ENABLED:
        probe = await asyncio.to_thread(smtp_probe_sync, normalized, domain)
        if probe is not None:
            return {
                "email": normalized,
                "status": probe["status"],
                "sub_status": probe["sub_status"],
                "mx_found": True,
                "provider": "smtp_rcpt_probe",
                "checked_at": now_iso,
            }
    if reason == "nxdomain":
        status = EmailStatus.INVALID.value
    elif mx_found:
        status = EmailStatus.LIKELY_VALID.value
    else:
        status = EmailStatus.UNVERIFIED.value

    result = {
        "email": normalized,
        "status": status,
        "sub_status": reason,
        "mx_found": mx_found,
        "provider": "dns_mx_fallback",
        "checked_at": now_iso,
    }
    return result
