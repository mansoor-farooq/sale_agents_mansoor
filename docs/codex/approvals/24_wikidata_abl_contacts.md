# Operational probe 24 — Wikidata → ABL official contacts

Status: `PENDING_REVIEW`

## Real end-to-end evidence

- Source candidate: Allied Bank Limited from Wikidata Q4732553.
- Explicit website: `https://www.abl.com`.
- Official-domain resolver: `PASS`, score `65`; title, `og:site_name`, JSON-LD
  organization, stable redirect, and Wikidata first-party identity signals were
  observed.
- Bounded crawl read four official pages. Contact-directory JSON-LD exposed four
  public ContactPoint phones: `+92-42-35880043`, `+971-4-3582223`,
  `+973-17003480`, and `+8615711417861`.
- Every exported contact retained the contact-directory source URL, a verbatim
  JSON-LD excerpt, and an observed timestamp. No person was inferred from a
  company-level phone.
- Crawl was partial because three PDF links were unsupported and the page budget
  was reached; this limitation stayed visible.
- Paid API calls: `0`; Gemini calls: `0`; database writes: `0`.

## Next

- Apply the confirmed ICP/company-fit gate before treating this broad-source
  candidate as a sales lead; Wikidata industry here is financial services, not
  an FMCG assertion.
- Continue requiring human gold labels for benchmark KPIs.
