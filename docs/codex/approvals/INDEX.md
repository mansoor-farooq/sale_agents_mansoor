# Approval and audit register

Owner instruction: 2026-12-12. Continuous mode is active. Each entry remains
`PENDING_REVIEW` until an independent reviewer checks its recorded diff; prior
Antigravity PASS statements are historical evidence and are not re-issued here.

| # | Slice | Status | Record |
|---|---|---|---|
| 01 | Day 1 — provider firewall and truth baseline | PENDING_REVIEW (historical Antigravity PASS reported) | [01_day1_provider_firewall.md](01_day1_provider_firewall.md) |
| 02 | Day 2 — free sources and provenance | PENDING_REVIEW (historical Antigravity PASS reported) | [02_day2_public_sources.md](02_day2_public_sources.md) |
| 03 | Day 3 — official-domain resolver | PENDING_REVIEW (historical Antigravity PASS reported) | [03_day3_domain_resolver.md](03_day3_domain_resolver.md) |
| 04 | Day 4 — evidence-first contacts | PENDING_REVIEW (historical Antigravity PASS reported) | [04_day4_contacts.md](04_day4_contacts.md) |
| 05 | Day 5 — freshness and throughput | PENDING_REVIEW (historical Antigravity PASS reported) | [05_day5_freshness.md](05_day5_freshness.md) |
| 06 | Day 6 — Gemini final evidence validator | PENDING_REVIEW (historical Antigravity PASS reported) | [06_day6_validator.md](06_day6_validator.md) |
| 07 | Day 7 — frozen benchmark and KPI gate | PENDING_REVIEW (historical Antigravity PASS reported) | [07_day7_benchmark.md](07_day7_benchmark.md) |
| 08 | Follow-on — invoke validator in A8 | PENDING_REVIEW (historical Antigravity PASS reported) | [08_a8_validator_wiring.md](08_a8_validator_wiring.md) |
| 09 | Follow-on — wire OSM/Wikidata into campaigns | PENDING_REVIEW (historical approval reported) | [09_campaign_public_sources.md](09_campaign_public_sources.md) |
| 10 | Global free-only provider lockdown | PENDING_REVIEW (post-code audit not re-run in this continuous turn) | [10_global_provider_lock.md](10_global_provider_lock.md) |
| 11 | Transient in-memory A3 → A8 source forwarding | PENDING_REVIEW (implemented; halt cleanup and full suites verified) | [11_transient_a3_a8_sources.md](11_transient_a3_a8_sources.md) |
| 12 | Free-only end-to-end campaign graph fixture | PENDING_REVIEW (implemented; offline fixture and full suites verified) | [12_campaign_graph_fixture.md](12_campaign_graph_fixture.md) |
| 13 | Frozen cohort benchmark input | PENDING_REVIEW (implemented; CSV/JSON offline input and full suites verified) | [13_frozen_cohort_benchmark.md](13_frozen_cohort_benchmark.md) |
| 14 | Domain Review Queue state and controlled free-source pilot | PENDING_REVIEW (implemented; live OSM/Wikidata evidence recorded) | [14_domain_review_queue_and_live_pilot.md](14_domain_review_queue_and_live_pilot.md) |
| 15 | Structured domain reviews in the Review Queue | PENDING_REVIEW (implemented; API/UI and full gates verified) | [15_domain_review_queue_ui.md](15_domain_review_queue_ui.md) |
| 16 | Human domain approval with structured cross-reference evidence | PENDING_REVIEW (implemented; API/UI and full gates verified) | [16_domain_approval.md](16_domain_approval.md) |
| 17 | Live free-source probe (Wikidata + OSM) | PENDING_REVIEW (operational evidence; no code change) | [17_live_free_source_probe.md](17_live_free_source_probe.md) |
| 18 | Free OSM Overpass endpoint failover | PENDING_REVIEW (implemented; focused and full gates verified) | [18_osm_overpass_failover.md](18_osm_overpass_failover.md) |
| 19 | Website preview contact excerpt hard gate | PENDING_REVIEW (implemented; focused and full gates pending) | [19_preview_contact_evidence.md](19_preview_contact_evidence.md) |
| 20 | Bounded OSM live connectivity probe | PENDING_REVIEW (operational evidence; no code change) | [20_osm_live_probe.md](20_osm_live_probe.md) |
| 21 | Bounded Wikidata live connectivity probe | PENDING_REVIEW (operational evidence; no code change) | [21_wikidata_live_probe.md](21_wikidata_live_probe.md) |
| 22 | Wikidata elevated real-candidate probe | PENDING_REVIEW (operational evidence; no code change) | [22_wikidata_elevated_probe.md](22_wikidata_elevated_probe.md) |
| 23 | Wikidata candidate → official-domain resolver → crawl | PENDING_REVIEW (operational evidence; no code change) | [23_wikidata_domain_crawl.md](23_wikidata_domain_crawl.md) |
| 24 | Wikidata → ABL official contacts | PENDING_REVIEW (operational evidence; no code change) | [24_wikidata_abl_contacts.md](24_wikidata_abl_contacts.md) |
| 25 | Millac Foods FMCG Website Preview | PENDING_REVIEW (operational evidence; no code change) | [25_millac_fmcg_preview.md](25_millac_fmcg_preview.md) |
| 26 | FrieslandCampina FMCG domain abstention | PENDING_REVIEW (operational evidence; no code change) | [26_frieslandcampina_domain_abstention.md](26_frieslandcampina_domain_abstention.md) |
| 27 | Millac company-fit evidence gap | PENDING_REVIEW (operational evidence; no code change) | [27_millac_company_fit_gap.md](27_millac_company_fit_gap.md) |
| 28 | Grounded direct corporate-status extraction | PENDING_REVIEW (implemented; full suites verified) | [28_direct_company_status_extraction.md](28_direct_company_status_extraction.md) |
| 29 | HQ versus operating-city attribution | PENDING_REVIEW (implemented; full suites verified) | [29_hq_operating_city.md](29_hq_operating_city.md) |
| 30 | Millac HQ/operating-city live validation | PENDING_REVIEW (operational evidence; no code change) | [30_millac_hq_fix_live_validation.md](30_millac_hq_fix_live_validation.md) |
| 31 | Continuous backlog verification and human-input gate | PENDING_REVIEW (code backlog complete; owner data required) | [31_continuous_backlog_closeout.md](31_continuous_backlog_closeout.md) |
| 32 | Source-backed human-review cohort exporter | PENDING_REVIEW (implemented; 12 focused tests + full suites green) | [32_review_cohort_exporter.md](32_review_cohort_exporter.md) |
| 33 | Karachi OSM free-source connectivity probe | PENDING_REVIEW (operational evidence; no code change) | [33_osm_karachi_probe.md](33_osm_karachi_probe.md) |
| 34 | ICP-aware Wikidata industry filtering | PENDING_REVIEW (implemented; offline tests green) | [34_wikidata_icp_filter.md](34_wikidata_icp_filter.md) |
| 35 | Org-scoped OSM Asia endpoint failover | PENDING_REVIEW (implemented; offline tests green) | [35_osm_asia_failover.md](35_osm_asia_failover.md) |
| 36 | Human-review packet round-trip | PENDING_REVIEW (implemented; 15 focused tests + full suites green) | [36_human_review_packet_roundtrip.md](36_human_review_packet_roundtrip.md) |
| 37 | Reviewed-packet benchmark adapter | PENDING_REVIEW (implemented; 3 focused tests + full suites green) | [37_reviewed_packet_benchmark_adapter.md](37_reviewed_packet_benchmark_adapter.md) |
| 38 | Real free-only four-site FMCG pilot | PENDING_REVIEW (19 pages; 7 contacts; 0 unsourced; KPI gate UNVERIFIED) | [38_real_free_fmcg_pilot.md](38_real_free_fmcg_pilot.md) |
| 39 | Generic event-heading contact guard | PENDING_REVIEW (implemented; 2 focused tests + full suites green) | [39_generic_contact_name_guard.md](39_generic_contact_name_guard.md) |
| 40 | Website claim excerpt hard gate | PENDING_REVIEW (implemented; 2 focused tests + full suites green) | [40_website_claim_excerpt_gate.md](40_website_claim_excerpt_gate.md) |
| 41 | Real contact-independent company-fit pilot | PENDING_REVIEW (4 sites; all fail-closed NEEDS_EVIDENCE; 0 paid/Gemini calls) | [41_real_company_fit_pilot.md](41_real_company_fit_pilot.md) |
| 42 | Confirmed ICP policy evidence gap | PENDING_REVIEW (owner policy decision required; no code/data mutation) | [42_icp_policy_evidence_gap.md](42_icp_policy_evidence_gap.md) |
| 43 | Owner-confirmed Karachi FMCG ICP v2 rerun | PENDING_REVIEW (4-site fit/contact rerun; benchmark UNVERIFIED; 0 paid/Gemini calls) | [43_karachi_fmcg_icp_v2_rerun.md](43_karachi_fmcg_icp_v2_rerun.md) |
| 44 | Explicit FMCG company statements and v2 rerun | PENDING_REVIEW (extractor improvement; 0 fit-passed sites; 0 paid/Gemini calls) | [44_explicit_fmcg_statements.md](44_explicit_fmcg_statements.md) |
| 45 | OSM FMCG buyer-focused filters | PENDING_REVIEW (implemented; live probe had 0 rows and 4 visible free-source errors) | [45_osm_fmcg_buyer_filters.md](45_osm_fmcg_buyer_filters.md) |
| 46 | Karachi FMCG ICP v3 and noun-form matching | PENDING_REVIEW (implemented; 5-site rerun, 1 fit PASS, 0 paid/Gemini calls) | [46_karachi_fmcg_icp_v3_rerun.md](46_karachi_fmcg_icp_v3_rerun.md) |
| 47 | FMCG address city extraction hardening | PENDING_REVIEW (implemented; Fusion Karachi evidence verified; 0 paid/Gemini calls) | [47_fmcg_address_city_extraction.md](47_fmcg_address_city_extraction.md) |
| 48 | Navigation operation-claim guard | PENDING_REVIEW (implemented; false-positive guard and v3 rerun verified) | [48_navigation_operation_claim_guard.md](48_navigation_operation_claim_guard.md) |
| 49 | Wikidata FMCG filter-before-limit query | PENDING_REVIEW (implemented; 5 real free-source candidates, 0 paid/Gemini calls) | [49_wikidata_fmcg_filter_probe.md](49_wikidata_fmcg_filter_probe.md) |
| 50 | Wikidata FMCG candidate domain-review evidence | PENDING_REVIEW (operational; 4 resolver PASS scores, 1 robots abstention, no auto-approval) | [50_wikidata_fmcg_domain_review.md](50_wikidata_fmcg_domain_review.md) |
| 51 | Wikidata FMCG candidate first-party enrichment | PENDING_REVIEW (5 explicit sites; 0 fit PASS; 0 post-gate contacts; 0 paid/Gemini calls) | [51_wikidata_fmcg_candidate_enrichment.md](51_wikidata_fmcg_candidate_enrichment.md) |
| 52 | Transient A3 to A8 source-document forwarding | PENDING_REVIEW (multi-page and >2000-char evidence; serialized text absent; full suites green) | [52_transient_a3_a8_source_forwarding.md](52_transient_a3_a8_source_forwarding.md) |
| 53 | Free-only campaign graph integration fixture | PENDING_REVIEW (OSM/Wikidata through A8; mocked boundaries; 0 paid/Gemini calls) | [53_free_only_campaign_graph_fixture.md](53_free_only_campaign_graph_fixture.md) |
| 54 | Offline frozen-cohort benchmark input | PENDING_REVIEW (CSV/JSON input; empty gold remains UNVERIFIED; offline tests green) | [54_offline_frozen_cohort_benchmark.md](54_offline_frozen_cohort_benchmark.md) |
| 55 | First-party address-block city extraction | PENDING_REVIEW (Shan city evidence and regional-city separation; v3 rerun; 0 paid/Gemini calls) | [55_first_party_address_city_extraction.md](55_first_party_address_city_extraction.md) |
| 56 | Source-backed company-email MX verification | PENDING_REVIEW (free-only A7 company-route wiring; offline proof and v3 rerun; 0 paid/Gemini calls) | [56_company_email_mx_verification.md](56_company_email_mx_verification.md) |
| 57 | Current Day 7 benchmark gate rerun | PENDING_REVIEW (empty gold/seed inputs kept honest; release gate remains UNVERIFIED) | [57_day7_benchmark_gate_rerun.md](57_day7_benchmark_gate_rerun.md) |
| 58 | v3 pilot crawl-coverage reporting key fix | PENDING_REVIEW (actual pages_read reporting; same free-only pilot; 0 paid/Gemini calls) | [58_v3_pilot_reporting_key_fix.md](58_v3_pilot_reporting_key_fix.md) |
| 59 | Consolidated release-readiness verification | PENDING_REVIEW (agent/API/web gates green; benchmark remains UNVERIFIED without human labels) | [59_consolidated_release_readiness.md](59_consolidated_release_readiness.md) |
| 60 | Real free-only Karachi FMCG campaign run | FAILED_ACCEPTANCE (10 saved OSM rows; all domains UNKNOWN; 0 persisted DMs; paid/Gemini outbound calls 0; UI blocked by authentication) | [60_real_free_campaign_run.md](60_real_free_campaign_run.md) |
| 61 | Offline B2B FMCG discovery-quality repair | PENDING_REVIEW (422 agent tests, 116 API tests; no live rerun; Slice 60 rows preserved) | [61_b2b_fmcg_discovery_quality.md](61_b2b_fmcg_discovery_quality.md) |
| 62 | Authenticated live UI audit of the single campaign | PENDING_REVIEW (all web routes/API reads 200; 0 auth errors; UI data-quality gaps remain visible) | [62_authenticated_live_ui_audit.md](62_authenticated_live_ui_audit.md) |
| 63 | Verified free-source mix and official-domain prioritization | PENDING_REVIEW (424 agent tests, 116 API tests; no live rerun; OSM cannot starve Wikidata in verified-only flow) | [63_verified_free_source_mix.md](63_verified_free_source_mix.md) |
| 64 | Read-only verified free-source mix probe | PENDING_REVIEW (5 explicit Wikidata websites; OSM errors visible; 0 paid/Gemini calls; no DB writes) | [64_verified_free_source_mix_probe.md](64_verified_free_source_mix_probe.md) |
| 65 | Read-only official-domain crawl and company-fit evidence | PENDING_REVIEW (4 resolver PASS, 1 robots UNKNOWN; 0 fit PASS; source-backed contacts/DM diagnostic only; 0 paid/Gemini calls) | [65_verified_domain_crawl_fit.md](65_verified_domain_crawl_fit.md) |
| 66 | Canonical Pakistani phone contact deduplication | PENDING_REVIEW (1 focused, 425 agent, 116 API tests; no live writes; existing tests untouched) | [66_contact_phone_canonicalization.md](66_contact_phone_canonicalization.md) |
| 67 | Frozen real probe cohort for KPI measurement | PENDING_REVIEW (5 real rows; contact yield 80%, unsourced 0%, paid/Gemini 0; precision/recall gate honestly UNVERIFIED) | [67_frozen_real_probe_cohort.md](67_frozen_real_probe_cohort.md) |
| 68 | Real-page attribution audit for remaining NEEDS_EVIDENCE rows | PENDING_REVIEW (Millac historical/Lahore evidence and Cherish third-party city claims correctly excluded; no code/DB changes) | [68_real_page_attribution_audit.md](68_real_page_attribution_audit.md) |
| 69 | Bounded verified-only OSM query payload | PENDING_REVIEW (compact query; read-only probe 0 rows with visible 502/invalid/empty outcomes; 427 agent, 116 API tests) | [69_osm_verified_query_budget.md](69_osm_verified_query_budget.md) |
| 70 | Owner-confirmed FMCG Wikidata term expansion | PENDING_REVIEW (FMCG shorthand expands to explicit labels; read-only probe returned 5 candidates; 429 agent, 116 API tests) | [70_wikidata_fmcg_term_expansion.md](70_wikidata_fmcg_term_expansion.md) |
| 71 | Owner-approved bounded free-only Karachi FMCG campaign | PENDING_REVIEW (1 API campaign; 5 Wikidata companies/5 review leads; 4 domain candidates PASS-but-review-pending, 1 robots UNKNOWN; 0 contacts/DMs; 0 paid/Gemini calls; only two approved SourceConfigs upserted) | [71_second_campaign_preflight.md](71_second_campaign_preflight.md) |
| 72 | Owner-confirmed campaign ICP policy wiring | PENDING_REVIEW (SUPER_ADMIN-only validated policy passthrough; campaign 8dc6ff49 saved 5 real Wikidata companies; initial run exposed dropped policy; post-fix same-id rerun hit visible OSM/Wikidata connection errors; 0 paid/Gemini calls) | [72_campaign_icp_policy_wiring.md](72_campaign_icp_policy_wiring.md) |
| 73 | Campaign ICP policy propagation through LangGraph state | PENDING_REVIEW (state schema fix + 2 offline regressions; 431 agent tests, 20 API suites/119 tests; post-fix live PASS pending free-source connectivity) | [73_campaign_icp_policy_propagation.md](73_campaign_icp_policy_propagation.md) |
| 74 | Direct transport for free public sources | PENDING_REVIEW (proxy-independent OSM/Wikidata/website HTTP; 434 agent tests, 20 API suites/119 tests; no paid/Gemini calls) | [74_direct_free_transport.md](74_direct_free_transport.md) |
| 75 | Confirmed-ICP first-party website evidence stage | PENDING_REVIEW (LAYER_G required in-memory for confirmed policy; grounded claims reached lead metadata; 435 agent tests) | [75_confirmed_icp_website_stage.md](75_confirmed_icp_website_stage.md) |
| 76 | Legacy-schema evidence persistence fallback | PENDING_REVIEW (SourceDocument/Claim 42P01 isolated; 5 real companies/5 leads persisted with visible warning; 436 agent tests, 0 paid/Gemini) | [76_legacy_schema_evidence_fallback.md](76_legacy_schema_evidence_fallback.md) |
| 77 | Wikidata organization/company buyer recall | PENDING_REVIEW (explicit company/organization classes; service/food-delivery labels filtered; live query returned Shan and excluded Eatara; offline/full gates pending) | [77_wikidata_buyer_query.md](77_wikidata_buyer_query.md) |
| 78 | First-party inline decision-maker evidence | PENDING_REVIEW (same-DOM inline name/title extraction; 442 agent tests, 119 API tests, web gates green; live Shan Chairman evidence verified; no paid/Gemini calls) | [78_first_party_decision_makers.md](78_first_party_decision_makers.md) |
| 79 | Invalidate website cache after evidence extractor change | PENDING_REVIEW (Layer G cache namespace v8; 443 agent tests, 119 API tests, web gates green; live source failure visible; no paid/Gemini calls) | [79_website_cache_version.md](79_website_cache_version.md) |
| 80 | Bounded official-domain transient retry | PENDING_REVIEW (resolver retries one visible transient failure; 445 agent tests, 119 API tests, web gates green; no paid/Gemini calls) | [80_domain_resolver_retry.md](80_domain_resolver_retry.md) |
| 81 | Final bounded campaign and persistence evidence | PENDING_REVIEW (same campaign completed: 5 discovered, 2 qualified, Shan phone + Chairman persisted; 0 paid/Gemini; UI browser tool unavailable) | [81_final_campaign_verification.md](81_final_campaign_verification.md) |
| 82 | Human-gold benchmark input contract | PENDING_REVIEW (contract enforced; existing 150-row pending packet rejected honestly: 148 unique names, blank city evidence, 4 FMCG-term matches, no labels) | [82_human_gold_input_contract.md](82_human_gold_input_contract.md) |
| 83 | Correct stale pre-contract benchmark artifacts | PENDING_REVIEW (four historical run/report pairs now explicitly mark 150 pending rows and zero validated gold rows; recall/coverage no longer reported as measured) | [83_stale_benchmark_artifact_correction.md](83_stale_benchmark_artifact_correction.md) |
| 84 | Keep pending-review leads out of the sales list | PENDING_REVIEW (default leads read path excludes NEEDS_REVIEW; explicit Review Queue status remains available; offline API tests added) | [84_review_queue_visibility.md](84_review_queue_visibility.md) |
| 85 | Identity-deduplicate human-review cohort | PENDING_REVIEW (same company/name or explicit domain cannot consume multiple review rows; offline tests added) | [85_review_cohort_identity_dedup.md](85_review_cohort_identity_dedup.md) |
| 86 | Promote leads after official-domain approval | PENDING_REVIEW (tenant/company-scoped NEEDS_REVIEW leads move to DISCOVERED; UI message and offline API proof added) | [86_domain_approval_sales_visibility.md](86_domain_approval_sales_visibility.md) |
| 87 | Deduplicate already-exported review packets | PENDING_REVIEW (loader now applies identity dedupe before re-export; offline regression added) | [87_review_packet_loader_dedup.md](87_review_packet_loader_dedup.md) |
| 88 | Preserve bounded review-export validation | PENDING_REVIEW (limit stops before later malformed rows; offline regression added) | [88_bounded_review_export.md](88_bounded_review_export.md) |
| 89 | Campaign output evidence audit | PENDING_REVIEW (read-only fresh-source cross-check helper; 458 agent tests, 122 API tests; no provider calls) | [89_campaign_output_evidence_audit.md](89_campaign_output_evidence_audit.md) |
| 90 | Wire campaign output audit into persisted runs | PENDING_REVIEW (pre-save bounded re-fetch/audit stage; 464 agent tests, 122 API tests; no paid/Gemini calls) | [90_campaign_output_audit_integration.md](90_campaign_output_audit_integration.md) |
| 91 | Make persisted campaign audit fetch outcomes honest | PENDING_REVIEW (OK fetches separated from failures; 465 agent tests, 122 API tests; live campaign evidence logged; no paid/Gemini calls) | [91_campaign_audit_fetch_outcomes.md](91_campaign_audit_fetch_outcomes.md) |
| 92 | Manager fallback for hidden leadership | PENDING_REVIEW (same-block manager channels, executive precedence, manager fallback; 469 agent tests, 122 API tests; no paid/Gemini calls) | [92_manager_fallback_decision_makers.md](92_manager_fallback_decision_makers.md) |
| 93 | Persist and show named manager fallback status | PENDING_REVIEW (website fallback marker + UI badge; 469 agent tests, 122 API tests, web build 25/25; no paid/Gemini calls) | [93_manager_fallback_visibility.md](93_manager_fallback_visibility.md) |
| 94 | Record evidence-schema deployment readiness | PENDING_REVIEW (read-only DB status: migration 0012 pending; Evidence present, Claim/SourceDocument absent; no DB mutation) | [94_evidence_schema_readiness.md](94_evidence_schema_readiness.md) |
| 95 | Make legacy evidence fallback actionable | PENDING_REVIEW (migration identifier now visible in persistence warning; 469 agent tests, 122 API tests; no DB mutation) | [95_legacy_evidence_warning.md](95_legacy_evidence_warning.md) |
| 96 | Expose evidence persistence readiness in API health | PENDING_REVIEW (health now distinguishes ready/legacy_fallback/unknown; 469 agent tests, 125 API tests; no migration) | [96_health_evidence_readiness.md](96_health_evidence_readiness.md) |
| 97 | Correct audit finding classifications | PENDING_REVIEW (C-1 to C-4 confirmed, C-5 partial; C-3 cache masking wording corrected; docs-only) | [97_audit_finding_classifications.md](97_audit_finding_classifications.md) |

## Open dependencies and owner inputs

- The human-labeled 150-company Karachi FMCG gold set and frozen result rows are
  still required before Day 7 precision/coverage/regression claims can become
  measured. Do not generate labels or edit the schema-only seed/gold files.
- Live source behavior, real campaign yield, and any Gemini free-tier quota are
  not verified by offline fixtures. No live paid-provider or Gemini calls are
  permitted in this continuous run.
- The benchmark runner is ready for owner-supplied frozen CSV/JSON rows, but no
  rows or human labels were added. Precision, recall, and the 2pp release gate
  remain `UNVERIFIED` until the 150-company Karachi FMCG gold set is supplied.
- Owner operating goal (active): each real campaign must be followed by a
  bounded, source-backed cross-check of the app output. The Slice 89 helper
  takes caller-supplied fresh page evidence and reports supported, conflict,
  missing, stale, and unsourced values without mutating leads or auto-approving
  domains. This audit path is independent of the human-gold benchmark gate.
- Historical per-slice line-level diffs were not retained separately before this
  register was created. The historical logs cite their exact TASK sections and
  recorded test outputs, and call out unavailable hunk detail rather than
  reconstructing it from the accumulated dirty working tree.
- Slices 1-3 of the owner-approved continuous backlog are implemented and
  recorded in approval logs 52-54. The Wikidata filter-order fix, candidate
  domain review, and structured first-party enrichment evidence are recorded in
  logs 49-51. Further benchmark progress still requires
  owner-supplied human labels/frozen result rows; no synthetic labels or
  unapproved production changes are being invented.
