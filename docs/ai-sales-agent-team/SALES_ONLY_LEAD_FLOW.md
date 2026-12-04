# Sales-only Lead Flow

Sales Agent Team is a product-selling system. Campaigns should return company prospects and sales evidence, not job-board records.

## Default contract

- `salesOnly: true` is the default campaign behavior.
- Job/hiring signals and Layer H are opt-in for diagnostics only; the customer campaign UI does not expose them.
- The API normalizes every customer campaign to `salesOnly: true`, `includeJobSignals: false`, and removes Layer H even if a caller sends a different payload.
- Services selected by the company drive the search terms and the opportunity mapping.
- Country, province, city, and area remain additive filters. A broader location returns more records; a narrower location increases precision.
- Imported, registry, and chamber records are preserved. Web-search candidates must pass the sales-quality filter.

## Discovery quality gate

The web search adapter rejects likely non-prospects before expensive enrichment:

- listicle titles such as `Top ... companies`, `List of ...`, and `Market report`;
- directory, search, category, career, job, list, and PDF paths;
- known directory/research domains;
- records without a usable company domain.

The rejected count and sample reasons are kept in the discovery stage result for internal diagnosis. Rejection is not treated as a provider failure.

## Runtime pipeline

```text
Sales campaign config
  -> bounded parallel discovery (search + approved registries)
  -> company-domain quality gate
  -> identity/deduplication
  -> bounded enrichment (max four companies concurrently)
  -> service opportunity matching
  -> decision-maker/contact enrichment
  -> verification and score
  -> sales intelligence and lead persistence
```

Discovery and research counters are persisted after each completed stage. The web client also consumes socket progress events and refreshes the selected campaign. The progress bar represents the current agent stage, not only the number of qualified leads.

## Sales-ready definition

`QUALIFIED` means the lead has a strong service fit and sufficient observed evidence for a sales action. Weak or directory-derived records remain `NEEDS_REVIEW`; they must not be presented as confirmed prospects.

The campaign counters have separate meanings:

- `Discovered`: accepted company prospects after the quality gate;
- `Researched`: prospects that completed company research;
- `Qualified`: scored sales opportunities;
- `Failed`: records that require operational review.

## Performance controls

- Search queries run with a bounded concurrency of three and keep provider rate limits.
- Company enrichment runs with a bounded concurrency of four.
- Search and company caches remain enabled.
- Expensive deep enrichment should be used after the first lead shortlist, not as a prerequisite for showing every discovered prospect.
- `AgentJobBatch.totalJobs` is set from the accepted discovery count so progress and completion metrics remain meaningful.

## Verification checklist

1. Launch a campaign with services, geography, and sales buying signals.
2. Confirm the stored config contains `salesOnly: true`, `includeJobSignals: false`, and no Layer H by default.
3. Confirm listicle, directory, and PDF search results are rejected with a recorded reason.
4. Confirm the campaign UI shows stage, discovered, researched, qualified, failed, and live percentage updates.
5. Confirm a completed run leaves company prospects and sales evidence in Leads, not job records.
6. Confirm provider failures remain visible as source errors and never become a successful zero-result run.
