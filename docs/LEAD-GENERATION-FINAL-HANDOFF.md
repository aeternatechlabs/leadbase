# Leadbase implementation plan for 50–100 qualified companies

**17 December 2026 · Engineering handoff · Proposed work, no deployment or purchases authorized**

## Start here in the next chat

Implement the nine steps below in the existing Leadbase workspace. Start with the working tree, including untracked files. Preserve unrelated changes. Complete the code, migrations, simulated integrations and offline tests that can be done without credentials. Report live-only tasks separately. Do not repeat the provider survey unless a contract, price or capability needs checking before use.

The [original blueprint](archive/LEAD-GENERATION-BLUEPRINT.md) defines the company-first experience. The [implementation record](archive/LEAD-GENERATION-IMPLEMENTATION.md) describes the first v2 delivery. This handoff updates the phone-retention policy, distinguishes the qualified target from the discovery ceiling and adds qualification and provider evaluation. Preserve the [strict B2B controls](B2B-SOURCING-BLUEPRINT.md) and [legacy operating procedures](B2B-SOURCING-IMPLEMENTATION.md). Do not rebuild the CRM or replace existing campaigns.

**Scope boundary.** Work locally with synthetic fixtures and an isolated test database. A coding request alone does not authorize changing a populated database, settling live runs, using real contact data, enabling rollout flags, purchasing services, contacting businesses or turning on automation. Keep those actions separate and document the approvals and credentials needed for each. Never put secrets or personal phone numbers in this document, logs or test fixtures.

## What the manager should experience

1. Choose the business line, industry or business type, location, optional size and website criteria, and desired number of qualified companies. Show locked line rules. Default to business phones allowed. Offer a stricter named-person requirement only when supported.
2. Preview the approved sources, location meaning, raw discovery ceiling, enrichment limits, available budget and maximum all-in charge. Show unsupported combinations before spending. One deliberate start accepts the plan.
3. Watch the funnel from raw rows through distinct companies, fit, phone checks, review, eligible prospects and release. Show why results fell short. No hidden purchases, wider filters or automatic retries of an uncertain purchase.
4. Review the company, evidence, phone type, number owner, current role where known, verification date and any hold. Select a permitted primary number. Approve eligible companies for Prospects.
5. Route to eligible agents. Recheck permissions before human calls. Record wrong number, correct business, decision-maker reached, interest, appointment and conversion. Feed outcomes back into source reporting.

**Success means unique, new, in-scope companies with an acceptable phone and sufficient evidence for the selected campaign.** A second number or person never creates another company. Existing CRM matches, unconfirmed records and suppressed entries do not fill the new-prospect target. Keep evidence eligibility, permission to release, assignment and actual calls as separate states. Never promise 100 results from 100 raw records.

## Baseline verified in this workspace

The branch was `feature/b2b-sourcing` at `09006f7`, with substantial uncommitted and untracked work. A checkout of that commit alone is incomplete. Recheck status, applicable AGENTS files, migration state and environment before execution.

| Finding                                                                                                                                                                                                                            | Consequence                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V2 Maps search, diagnostics, preview, result storage, corrections, optional domain lookup and guarded release exist in the working tree.                                                                                           | Extend these paths. Prior simulated tests do not establish live quality.                                                                                                    |
| The inspected local database stopped at `20261216193000_sourcing_coverage`. V2 tables and rollout setting were absent.                                                                                                             | Verify the target again. Test [the pending migration](../packages/db/prisma/migrations/20261217120000_lead_gen_v2/migration.sql) before a separately authorized deployment. |
| A December 16 B2BSearch request for 10 was still locally running with a $0.50 hold. The prior investigation recorded 113 people considered and zero contacts delivered. An earlier rejected-input run was already charged $0.0002. | Reconcile by stored run ID and fingerprint. Never buy a replacement or charge twice. The 113 were people considered, not companies lost by Leadbase.                        |
| Two café searches returned 20 rows each. The repeat had 19 duplicates. The 15 resulting prospects included 12 mobiles and 3 landlines, with no recorded first calls.                                                               | No measured Indian manufacturing yield or reachability baseline exists.                                                                                                     |
| Local settings showed Apify Free, $1 per run, $15 monthly, ₹5,000 overall, ₹92/USD, 18% tax allowance, 10% buffer, 30-day retention. Release, outreach, automation and auto-release were off.                                      | These are local observations, not production settings or authorization. Enforce the tightest applicable limit, including actual account credit.                             |
| Tech Labs services requires no website listed. Aeterna Overseas permits either website state.                                                                                                                                      | Do not loosen a line to obtain enrichment. A domain-only strategy misses much of the Tech Labs audience.                                                                    |

## Nine implementation steps

### 1. Stabilize the existing v2 delivery

- Inspect [service.ts](../backend/src/modules/sourcing/service.ts), [company.ts](../backend/src/modules/sourcing/company.ts), [campaigns.ts](../backend/src/modules/sourcing/campaigns.ts), [coverage.ts](../backend/src/modules/sourcing/coverage.ts) and the [Apify client](../backend/src/integrations/apify.ts). Check the installed Next.js guidance before frontend changes.
- Deploy migrations to a disposable test database and rehearse the upgrade from a synthetic v1 snapshot. Preserve v1 saved searches, snapshots, assignments, ledger and URLs. Dispatch by explicit kind. Exclude v2 searches from legacy strict parsing and refill jobs.
- Test the two redacted provider envelopes. `input_problem` terminates as rejected input. `skipped_no_contact` completes with zero contacts, releases the lease and settles actual cost once. Replays and poll/webhook races must not duplicate starts, rows or charges.
- Prepare a separate operational procedure for backup, target verification, migration deployment, run reconciliation and rollback. For authorized recovery, fetch the existing remote run, verify status, dataset and actual charge, then use idempotent import and settlement. Preserve uncertain holds until reconciled. Never clear leases by hand.

**Exit check:** Existing campaigns and v2 can coexist. A simulated recovery has zero new actor starts and one correct ledger adjustment.

### 2. Qualify businesses and deduplicate before enrichment

- Extend [the shared search contract](../packages/shared/src/company-search.ts) and the v2 company evaluator. Require positive business-type evidence, exact authorized geography and the effective website rule. Distinguish local operating address, employer HQ and employee residence. Check city aliases, state and PIN when requested.
- For a Bengaluru machinery-manufacturer search, include supported production, OEM and machining activity. Exclude unrelated retail, repair-only shops, closed businesses and dealers when manufacturing is required. Do not reject a factory solely because it has few reviews. Make review count optional for appropriate service categories.
- Store each required fact as supported, contradicted or unknown with source and observation date. A definite mismatch excludes. A missing or disputed required fact goes to review. Missing optional facts leave the company eligible for other checks.
- Match source IDs first, then corroborated legal identifiers, company domain, name and address. Group branches only with reliable employer evidence. Preserve branch locations. Never merge solely by a shared phone, similar name or generic domain. Check existing CRM history, prior purchases and suppression across batches before buying enrichment.
- Replace the constant zero duplicate count in `countResults` with measured counts. Do not use a name alone to decide an existing CRM match or attach an employee.

**Exit check:** A factory, its repeated listings, two branches, a similarly named retailer and an unrelated shared switchboard produce correct distinct counts and no false merge.

### 3. Make results phone-first and minimize storage

- Reject irrelevant rows before paid recovery. Normalize all authorized numbers with [the existing phone helpers](../backend/src/lib/phone.ts). Keep mobile, office landline, toll-free, shared, forwarding and unknown ownership distinct. Preserve genuine office lines when allowed.
- A high-fit company without a usable number may receive one explicitly budgeted recovery attempt if sufficient identity evidence exists. Deduplicate that attempt across retries. Skip recovery when no valid lookup key or permission exists.
- Never release a phone-less company. After a miss, remove it from active results. Keep aggregate reasons and only the minimal permitted deduplication evidence. Do not create CRM Company, Contact, Lead or Prospect records for rejected research.
- Proposed upper bounds are 24–72 hours for recovery, seven days for unresolved review and the configured research retention for qualified rows. Enforce shorter source or policy limits. Hide expired data immediately and implement actual cleanup of results, phones, people, corrections, observations and provider datasets. Protect CRM history, suppression obligations and accounting.

**Exit check:** A failed recovery survives retries without another purchase, disappears from active results and leaves no expired personal data visible through APIs, exports or logs.

### 4. Verify phones independently of company identity

- Add a provider-neutral lookup adapter, fake implementation and disabled-by-default live configuration. Validate locally, deduplicate, check suppression and confirm permitted processing before sending any number externally. Use network checks only for supported mobiles.
- Record provider, status, checked time and validity window. Reachable and active may continue, with different labels. Inactive or invalid numbers are ineligible. Temporarily unreachable numbers may receive a bounded later recheck. Unknown, timeout and unsupported results stay unconfirmed. Use separate evidence for office lines.
- Network status never establishes ownership, current employment, permission or willingness to answer. Require dated business association evidence. Quarantine conflicting or forwarding numbers from direct-person release. Never switch to another number after an objection.

**Exit check:** Simulate every status, partial outages, stale evidence, shared phones and duplicate requests. A failed provider must never upgrade a number to verified.

### 5. Introduce authorized Indian company discovery

- Add a directory import path into scoped sourcing staging. Do not reuse the generic CSV path that creates CRM leads directly. Preview columns, provenance, permission, retention, source IDs and deduplication before applying an import. Reject unsupported or malformed fields safely.
- Pilot an authorized Indian directory for local businesses. For manufacturing, prefer business-type evidence and registration identifiers. For Tech Labs, distinguish no own site listed on a checked source from an unknown website field. A contradictory verified own site blocks the no-website line.
- Keep provider selection out of the normal manager form. Use capability and approval settings. Retain the current Maps adapter behind an appropriate use-rights check. Do not integrate a second Maps scraper by default.

**Exit check:** Importing the same file twice adds no duplicate candidates or CRM leads. An unauthorized source is blocked before processing.

### 6. Support company size and industry properly

- Implement a separately gated company-directory adapter. Current v2 preview deliberately blocks employee ranges and structured industries. Keep those blockers until capability, pricing, geographic semantics and sample output are verified.
- Use HQ discovery for an explicit HQ request. For local businesses, enrich only matched identities. A unique domain may support lookup. For no-domain companies, use authorized legal identifiers or manual evidence. Never silently change local geography to HQ.
- Preserve inclusive ranges and disjoint selections. For 51–200, a reported 85 or contained band passes reported mode, 100–500 requires review and 1–10 fails. A band cannot prove exactly 85. Keep reported and independently confirmed evidence separate. GST registration, turnover and review count do not prove headcount.

**Exit check:** Exact values, partial overlaps, unknowns, aliases, wrong state, branch versus HQ and no-domain cases have deterministic outcomes.

### 7. Enrich only the companies that need a person

- Support selected-result preview and start in [the company search UI](<../frontend/src/app/(app)/sourcing/searches/company-search.tsx>) and backend. Bind the quote to selected company IDs, revisions, required fields and caps. Never repeat discovery for a contact lookup.
- Keep office-first campaigns usable without a name. When the sole purchase goal is a mobile, request phone-required results instead of the current unconditional `phoneRequired: false`. Do not buy email-only rows for a phone-only campaign. Preserve email-optional policies where separately supported.
- Require a corroborated employer match. Remove the name-only fallback. Keep `company_phone` on the company, never automatically on a person. Keep person, current role and number linkage independent. Flag stale employment, conflicting owners and shared numbers. Do not infer a director owns the switchboard.
- Let managers select a permitted primary number. Recheck the exact choice, freshness, conflicts, current line, team, source rights, suppression and CRM history under lock. Recheck on assignment, handover, dialing and conversion.

**Exit check:** An office number and an unrelated director remain separate. A failed optional lookup preserves the base company. Concurrent release creates at most one active prospect.

### 8. Plan qualified targets, scoring and spend

- Keep one main target, typically 50 or 100 new qualified companies. Preserve the meaning of existing saved searches. Separately show the maximum raw rows, jobs and recovery attempts. Start with manual bounded batches. Do not silently exceed the current 100-row search contract or automatically refill. Future multi-batch execution needs a separately accepted aggregate plan.
- Use observed yield to plan volume. At an illustrative 25% yield, 50 qualified companies require 200 raw rows and 100 require 400. Stop on the target, a budget or source limit, exhausted territory, unexpected contract change or cancellation. Show the shortfall.
- Apply hard gates before ranking. Proposed weights are business fit 25, company evidence 20, size 15, phone evidence 20, business association 15 and preferred person 5. Redistribute inapplicable weights. Use 85+ for priority review, 70–84 for normal review and lower scores for evidence or exclusion. Calibrate with outcomes. A score can never override a hold or authorize a call.
- Fix v2 Maps quotes to include every enabled filter, current start fee and paid event. Distinguish actual estimated usage from minimum reservation. Use integer micro-USD, dated rate cards, applicable tax, FX, buffer, subscription and included credits once. Include non-Apify providers in the overall budget. Do not treat the configured $15 ceiling as available Free credit.
- Reserve maximum authorized spend atomically across stages. Require a fresh quote after price or scope changes. Release unused holds and settle once. If a cost cannot be bounded, block submission. Use deterministic rules by default. No per-row LLM calls are required.

**Exit check:** Duplicate submissions, retries, concurrent budgets, stale quotes, zero yield, service failure and short delivery stay within approved limits.

### 9. Prove the full workflow and measure quality

- Test search → preview → discovery → deduplication → verification → optional enrichment → review → release → assignment → permitted human call outcome → conversion. Include disabled states, invalid selections, cross-team access, expired records, DNC after release and no eligible agent.
- Extend [backend sourcing tests](../backend/test/sourcing.test.ts), [shared tests](../packages/shared/src/company-search.test.ts) and [browser coverage](../tests/e2e/company-search.spec.ts). Exercise 390, 768 and 1280 px, keyboard navigation, accessibility, refresh, partial results and safe retries. Isolate legacy test data between specs.
- Report physical rows, diagnostic rows, unique firms, reasons for rejection, phones by type, network status, independently confirmed business association, named-phone coverage, eligible new firms, releases, connections, appointments, conversions and total cost by source and territory. Count each firm once per stage. Report no yield for a zero denominator.
- Compare cost per confirmed eligible firm and cost per correct-business conversation, including failed purchases, review time and subscriptions. Keep separate attribution for discovery and enrichment.

**Exit check:** No duplicate purchases, incorrect ownership assignments, unauthorized releases, suppression leaks or budget overruns in acceptance fixtures. Document what was tested, what failed and what still requires live evidence.

## Provider decisions and pilot economics

Public rates reviewed on 17 December 2026 are planning references. Recheck the actual account, current terms, rate card, actor build, export rights and India coverage before activation. An actor listing does not grant permission to build a prospect database.

| Source                                                                                                                                                                                | Decision and reason                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Apify Free](https://apify.com/pricing) and [Compass](https://apify.com/compass/crawler-google-places/pricing)                                                                        | Keep the existing client. Free includes $5 monthly usage. Published Maps rates were $4/1,000 places, $1/1,000 per filter and $0.00005/start. No separate Outscraper client was found.                                                                         |
| [Google Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) and [terms](https://cloud.google.com/maps-platform/terms)                      | Avoid raw Places as the permanent CRM data feed. Check storage and reuse rights for any Maps-derived source.                                                                                                                                                  |
| [LeadSetu pricing](https://leadsetu.io/pricing) and [terms](https://leadsetu.io/terms)                                                                                                | Evaluate ten free samples. ₹699/month for two sections and one user. CSV is by request. Confirm external CRM rights, fees and phone coverage. No bulk copying or scraping.                                                                                    |
| [Company Database](https://apify.com/b2bsearch/company-database-search/pricing)                                                                                                       | Pilot structured discovery at $2/1,000 Free-plan rows plus $0.0002/start. Reported headcount only. No guaranteed phone coverage.                                                                                                                              |
| [B2BSearch people](https://apify.com/b2bsearch/b2b-leads-with-phones/pricing)                                                                                                         | Optional. $3/1,000 email leads plus $5/1,000 mobiles and $0.0002/start on Free. Limited non-US mobile coverage. Misses can still incur the start charge.                                                                                                      |
| [Twilio Line Status](https://www.twilio.com/docs/lookup/v2-api/line-status) and [pricing](https://www.twilio.com/en-us/user-authentication-identity/pricing/lookup)                   | Test at $0.007/lookup. Public beta with variable network coverage. Validate Indian operators and account funding before selection.                                                                                                                            |
| [IndiaMART actor](https://apify.com/rel8ble/indiamart-scraper) and [terms](https://www.indiamart.com/terms-of-use.html)                                                               | $1.80/1,000 results. Product duplicates and forwarding numbers are material risks. Require written permission for systematic database extraction. The [seller CRM API](https://help.indiamart.com/knowledge-base/im-lms-leads-api/) handles seller enquiries. |
| [Justdial actor](https://apify.com/parseforge/justdial-scraper) and [terms](https://www.justdial.com/Terms-of-Use)                                                                    | From $10/1,000. Exact Free price and native size filters unconfirmed. Forwarding and direct numbers differ. Do not activate without rights.                                                                                                                   |
| [Code Crafter](https://apify.com/code_crafter/leads-finder), [SignalHire](https://www.signalhire.com/pricing), [EasyLeadz](https://www.easyleadz.com/pricing/)                        | Defer paid upgrades. Keep Crafter blocked on this Free account. Evaluate 5–10 SignalHire credits and five EasyLeadz credits manually if authorized. No assumed free API entitlement.                                                                          |
| [GST taxpayer search](https://tutorial.gst.gov.in/userguide/taxpayersdashboard/Search_Taxpayer_manual.htm) and [company master data](https://data.gov.in/catalog/company-master-data) | Use permitted identity evidence. Confirm availability, freshness and reuse terms. Never infer phone ownership or payroll from registration.                                                                                                                   |

**Recommended pilot budget.** Start on Apify Free. If approved, evaluate one ₹699 monthly directory subscription, 100 company rows, 25 person rows each with one mobile and 200 network checks. The two Apify runs meter $0.4004 and network checks cost $1.40. At the observed planning conversion of ₹92 × 1.18 × 1.10 per USD, allow approximately ₹866 with available Apify credit or ₹914 gross usage equivalent. This excludes unquoted CSV or licensing fees, account funding, review labour, calls and engineering. It is a processing example, not a guarantee of 100 prospects. Keep the ₹5,000 overall control unless explicitly changed.

## Verification and rollout

Check repository scripts and the isolated database target first. Test setup can wipe data. Never point the test server at the populated local or production database. Run from the repository root using mocked providers and no live spend.

```powershell
pnpm --filter @leadbase/shared build
pnpm --filter @leadbase/db build
pnpm --filter @leadbase/shared test
pnpm --filter @leadbase/backend test -- src/integrations/apify.test.ts src/modules/sourcing test/sourcing.test.ts
pnpm typecheck
pnpm lint
pnpm --filter @leadbase/frontend build
pnpm exec playwright test tests/e2e/company-search.spec.ts tests/e2e/sourcing.spec.ts tests/e2e/sourcing-lines.spec.ts
```

Run the full offline regression suite before release. Report any unavailable scripts or isolation blockers accurately. Add sanitized evidence to the implementation record. Keep rollback additive by disabling new starts, enrichment and release while preserving safe callbacks, accounting, expiry and history. Do not revert to a binary that interprets all versioned searches as strict.

**Live pilot after authorization.** Confirm business-line criteria, data rights, credentials, caller arrangements and spend ceiling. Check [TRAI commercial communication guidance](https://trai.gov.in/what-spam-or-ucc) with the telecom provider. Public listing and network status do not establish permission to call. No calls solely for test metrics.

1. Start with up to ten records per approved discovery source using the same Bengaluru segment. Compare no-website and size-driven campaigns separately. Check 10–20 permitted mobiles across Indian carriers. Record unknowns, false exclusions and actual charges.
2. Expand passing sources to at most 100 rows each including the initial sample, with explicit approval. Independently check finalists against dated evidence. Record all unresolved cases against the confirmation rate.
3. Before automated buying, require at least 30 checked filter-passing candidates per source and territory, at least 90% jointly confirmed on mandatory facts, at least 95% correct category and geography, at most 5% wrong numbers and zero known policy leaks, duplicate releases or overruns. Strict personal campaigns also require correct employment, role, size and ownership. These are proposed screening gates, not performance guarantees.
4. Roll out to one reviewed team first. Keep automatic purchasing, release and outreach separately disabled until approved. Stop a source on quality regression, unexpected billing, ambiguous rights or contract changes.

**Completion report for the next chat:** List changed files, migrations and rollout defaults, test results, demonstrated funnel counts from fixtures, outstanding live approvals and the exact next safe action. Distinguish implemented, tested, deployed and live-validated capabilities.
