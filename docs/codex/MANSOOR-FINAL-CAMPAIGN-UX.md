# Mansoor Final — Smart Campaign UX

**Status:** FROZEN PRODUCT DECISION  
**Decision owner:** Mansoor  
**Change authority:** Claude approval is required before changing this decision.

## Final decision

The sales user should not manually select technical discovery approaches. The
campaign builder will expose a small, guided form and the backend will select
the appropriate discovery strategy automatically.

## User-facing campaign form

Show these fields:

1. Campaign name (optional; generate a name when empty)
2. Services / products (required)
3. Country (required)
4. Province / city (optional)
5. Industry (optional)
6. Maximum companies (default: 25)
7. Primary action: **Find Qualified Companies**

The technical discovery-mode multi-select is not part of the normal sales-user
flow.

## Automatic discovery mapping

The backend derives the strategy from the supplied campaign inputs:

| Input or context | Automatic mode |
|---|---|
| A service or product is selected | `SERVICE_OPPORTUNITY` |
| Country, province, city, or area is selected | `GEOGRAPHIC` |
| An industry is selected | `INDUSTRY_DISCOVERY` |
| An imported company list is supplied | `SOURCE_IMPORT` |
| Existing customer records are selected | `CROSS_SELL` |
| Example companies are selected | `SIMILAR_COMPANY` |

The first three modes may be combined automatically. Import, cross-sell, and
lookalike workflows are contextual advanced flows, not default checkboxes.

## Default quality policy

The default campaign uses the **Best Quality** profile:

- `salesOnly = true`
- job-search signals disabled
- service-specific keywords and buying signals enabled
- official website/source evidence required where available
- duplicate domains removed
- weak records sent to review instead of silently accepted
- maximum initial result size of 25 companies
- free/public sources enabled
- paid providers, Bing search, and SMTP port-25 probing remain disabled

## Presets

The normal user sees only two quality choices:

- **Best Quality** — default; narrower, stronger, evidence-backed results
- **More Results** — broader search with a lower confidence threshold

Technical source and discovery controls remain under collapsed **Advanced
settings** for administrators and future specialist workflows.

## Freeze rule

This document is the source of truth for the Smart Campaign UX. No agent,
developer, or future task may alter this decision without explicit Claude
approval. Implementation work must preserve the user-facing simplicity and the
automatic discovery mapping defined above.

## Implementation status

Implemented in the campaign builder and campaign service: the user-facing
discovery selector is now Smart discovery, the backend derives the modes from
campaign inputs, and the Best Quality / More Results profile is normalized
server-side. Existing contextual modes remain available when their contextual
inputs are supplied.
