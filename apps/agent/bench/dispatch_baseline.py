"""Baseline for the dispatch HTTP handler: latency and error rate under concurrency.

Scope, stated honestly: this measures ONLY the FastAPI dispatch endpoint with the
pipeline stubbed out. It does not run a campaign, hit Postgres, Redis, Celery or
any provider. Its job is to give a "before" number, so that later changes to
dispatch (idempotency key, queue contract, Redis calls) can be compared.

Run from apps/agent:
    .venv/Scripts/python.exe bench/dispatch_baseline.py --requests 500 --concurrency 50
"""

from __future__ import annotations

import argparse
import asyncio
import statistics
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import main  # noqa: E402
from models.enums import DiscoveryMode  # noqa: E402


async def run(total: int, concurrency: int) -> dict[str, float]:
    main._schedule_in_process = lambda state: "bench-task"  # pipeline stubbed on purpose
    transport = httpx.ASGITransport(app=main.app, client=("127.0.0.1", 50000))
    latencies: list[float] = []
    errors = 0
    gate = asyncio.Semaphore(concurrency)

    async with httpx.AsyncClient(transport=transport, base_url="http://agent.test") as client:

        async def one(index: int) -> None:
            nonlocal errors
            body = {
                "campaignId": f"bench_{index}",
                "orgId": "org_bench",
                "mode": DiscoveryMode.INDUSTRY_DISCOVERY.value,
                "config": {"city": "Karachi"},
            }
            async with gate:
                started = time.perf_counter()
                try:
                    response = await client.post("/internal/campaigns/dispatch", json=body)
                    if response.status_code != 200:
                        errors += 1
                except Exception:
                    errors += 1
                latencies.append((time.perf_counter() - started) * 1000)

        wall = time.perf_counter()
        await asyncio.gather(*(one(i) for i in range(total)))
        wall = time.perf_counter() - wall

    latencies.sort()
    pick = lambda q: latencies[min(len(latencies) - 1, int(q * len(latencies)))]  # noqa: E731
    return {
        "requests": total,
        "concurrency": concurrency,
        "errors": errors,
        "error_rate_pct": 100 * errors / total,
        "p50_ms": pick(0.50),
        "p95_ms": pick(0.95),
        "p99_ms": pick(0.99),
        "mean_ms": statistics.fmean(latencies),
        "throughput_rps": total / wall,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--requests", type=int, default=500)
    parser.add_argument("--concurrency", type=int, default=50)
    args = parser.parse_args()
    result = asyncio.run(run(args.requests, args.concurrency))
    for key, value in result.items():
        print(f"{key}: {value:.2f}" if isinstance(value, float) else f"{key}: {value}")
