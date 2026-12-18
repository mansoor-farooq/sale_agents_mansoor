# S1 root-cause and measurement notes — 2026-12-18

Owner delegated the ten-site choice and public-page ground-truth review. The set has Cherish Foods plus nine Pakistani food/B2B sites, including smaller firms. `apps/agent/bench/golden_sites.json` records 11 fetched HTML pages (all HTTP 200/OK), each URL, UTC observation time and SHA-256 of the exact saved fixture bytes. Its 83 expected values were checked against the captured HTML. Seven uncertain field groups remain unreviewed; an empty reviewed group means the page was checked and the field was absent.

## Baseline

| Metric | Offline (11 saved pages) | Live website enrichment (42 pages) |
|---|---:|---:|
| Company count | 10 | 10 |
| p50 / p95 per company | 105 / 277 ms | 5,242 / 29,016 ms |
| Email exact TP / FP / FN | 25 / 0 / 0 | 25 / 0 / 0 |
| Phone exact TP / FP / FN | 20 / 2 / 3 | 20 / 2 / 3 |
| WhatsApp exact TP / FP / FN | 0 / 0 / 8 | 0 / 0 / 8 |
| Address exact TP / FP / FN | 2 / 9 / 15 | 2 / 9 / 15 |
| Named person exact TP / FP / FN | 2 / 0 / 8 | 2 / 0 / 8 |
| Output without verbatim provenance | 9 | 9 |
| Banned value emitted | 0 | 0 |

Reports: `apps/agent/bench/s1-offline-baseline.json` and `apps/agent/bench/s1-live-baseline.json`. Scores compare exact normalized values on the reviewed saved pages; address formatting can differ without meaning a different physical location. Live precision is provisional because the crawler read 42 pages but expected labels cover 11 saved pages. Nine output values lack the required verbatim excerpt/source proof; `invented_count` is therefore **unknown**, not certified zero. The runner exits 1 on this gate.

## Bug checks

`apps/agent/bench/baseline_repros.py` ran explicitly: **6 failed, 1 passed**. Failures are preserved for S2/S6; default `pytest` discovers only `tests/`.

| ID | S1 finding |
|---|---|
| B1 | Confirmed: `ScrapedPage.text` cuts at 15,000 chars, so a late plain-text footer phone is absent from contact extraction. |
| B2 | Confirmed: `wa.me` link is seen as a link, but no WhatsApp contact observation or `company.whatsapp_number` is produced. |
| B3 | Confirmed: JSON-LD node parses, but its claim's verbatim passage is empty after script removal. |
| B4 | Confirmed: `(021) 3512 3456` is missed by the current phone pattern. |
| B5 | Confirmed: contact-mode marker filter drops a linked `/locations` page. |
| B6 | Original “second phone is nowhere retained” claim rejected: `website_contacts` retains both numbers. Only `main_phone` is singular; API/UI visibility is a later S4 question. |
| B23 | `www.cherishfoods.pk` returned 200/OK; `cherishfood.pk` returned `NETWORK_ERROR` in the policy-aware probe. Captured Cherish contact HTML has email, both phones and a `wa.me` link. The source keeps both phones but leaves `whatsapp_number=None`; full DB/API/UI cause remains unverified. |

The ten-site batch exercised `WebsiteAnalyzerSource.enrich` with `allow_llm=False` and the existing robots/policy crawler. It was **not** a persisted product campaign: `CampaignsService.CLIENT_CONFIG_KEYS` excludes seed companies, and agent dispatch removes `seed_companies`; local API and agent health endpoints were unavailable. No paid-provider call was made by this benchmark. S1's zero-ungrounded/invented certification and exact campaign gate remain open; S2 was directly requested by the owner with these gaps visible.
