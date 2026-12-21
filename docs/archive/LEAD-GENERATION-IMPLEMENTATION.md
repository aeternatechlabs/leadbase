# Lead generation implementation record

**Date: 17 December 2026 · Branch: `feature/b2b-sourcing` (working tree preserved)**
Reference: [the blueprint](LEAD-GENERATION-BLUEPRINT.md). This file reports only work that was
written and tested in this workspace. Sections 1–7 describe the first delivery. The [qualification update](#8-qualification-update) supersedes earlier open items, retention defaults and rollback guidance.

## 1. What was implemented

### Phase 1 (§5) — provider diagnostics, paging and run outcomes · **done and tested**

| Change                                                                                                 | File                                                                                            |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Typed provider row decoder `decodeRow` plus `providerText`, `isPlanDenied`, `reportedCount`            | `backend/src/modules/sourcing/strict.ts`                                                        |
| `normalizeRow` kept as a legacy wrapper; Actor errors still throw                                      | `backend/src/modules/sourcing/strict.ts`                                                        |
| `finish()` rewritten: physical paging, separate physical / data / diagnostic counts, typed outcomes    | `backend/src/modules/sourcing/campaigns.ts`                                                     |
| Lead Finder plan gate (`providerAllowed`) on preview, start, rerun, background jobs and child dispatch | `backend/src/modules/sourcing/campaigns.ts`                                                     |
| Run DTO adds `outcome`, `outcomeNote`, `diagnosticRows`, `deliveredRows`; friendly outcome wording     | `backend/src/modules/sourcing/service.ts`                                                       |
| Additive migration and Prisma schema fields                                                            | `packages/db/prisma/migrations/20261217120000_lead_gen_v2/`, `packages/db/prisma/schema.prisma` |
| Test fakes report a paid plan (STARTER), so strict tests exercise a paid account                       | `backend/test/fake-integrations.ts`, `backend/test/sourcing.test.ts`                            |

#### Root causes resolved

1. **Underscored diagnostics were dropped as contract errors.** `_status: "input_problem"` and
   `_status: "skipped_no_contact"` rows used to reach `normalizeRow`, raise “Provider contract
   changed”, fail the import, and leave the local run `running` with the lease held.
   The decoder now classifies them before normalisation:
   - `input_problem` → terminal `failed`, outcome `input_rejected`, no import retry, actual charge
     settled, user copy “The source rejected the country format. Review the location.”
   - `skipped_no_contact` → terminal `succeeded`, outcome `no_contacts`, lease released, actual
     charge settled, user copy “113 people matched. None met the source’s phone and email
     requirements.” (provider-reported count, never a CRM count).
2. **Notes tripped the `requested + 1` row guard.** `finish()` now pages with a fixed 50-row page
   to dataset exhaustion, bounded by 40 pages and a physical allowance of `max(4 × requested,
requested + 100)`. Notes advance the cursor and never count as delivered records. Good rows are
   committed with the cursor in one transaction; malformed rows are quarantined without dropping
   good ones; unknown rows or an excess breach produce `contract_error`, not silent success.
3. **Every empty or failed result looked the same.** Runs now store a typed `outcome` and a
   redacted `outcomeNote`. Remote execution, import and charge state stay separate:
   `completed | empty | no_contacts | input_rejected | access_denied | actor_error |
contract_error | partial | over_cap`. Charge is still settled once by compare-and-set; the
   replay test asserts the ledger does not change twice.
4. **Lead Finder could start on a free plan.** `providerAllowed` reads `me().plan` once per 10
   minutes and blocks the `crafter` provider before any paid call. Maps and B2BSearch are not
   affected.
5. **A zero-contact child paused its segment.** A child run no longer pauses the parent segment;
   only the parent’s discovery lease is paused on zero yield.
6. **Provider text was not sanitised.** `providerText` strips tokens, bearer values, URLs and
   control characters, and limits length to 300. `_input` is never stored or echoed.

### Phase 2 foundation (§6) — contract, schema, migration · **partly done**

- `packages/shared/src/company-search.ts` (exported from the package index): validated draft,
  one total `companyLimit` (1–100), locations with ISO country code, optional filters, phone
  attribution labels, rollout switches (all off by default), preview and result DTO types.
- Additive migration `20261217120000_lead_gen_v2` adds:
  - `SavedSearch.kind` (backfilled: versioned searches → `strict_v1`, others → `maps_v1`);
  - `SourcingRun`: `kind`, `outcome`, `outcomeNote`, `diagnosticRows`, `deliveredRows`, `stage`,
    `ordinal`, `parentRunId`, `jobKey`, `rootRunId`;
  - `SourcingBatch`: nullable `segmentId`, `rootRunId`, unique `requestKey`, `requestHash`,
    `quote`, `state`, `summary`, `createdById`, `updatedAt`;
  - `SourcingCandidate`: `resultId`, `phoneId`;
  - new tables `sourcing_company_results`, `sourcing_people`, `sourcing_phones`,
    `sourcing_observations`, `sourcing_evidence_corrections`.
- Verified on the isolated test database: reset + all 20 migrations deploy cleanly; `prisma
generate` and `@leadbase/db` build pass.

### Phase 2–3 core (§6–§8 steps 2–3) — company search v2 · **done and tested (Maps only)**

| Change                                                                                                                                                                                                                                                                            | File                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Rollout switch reader, planning arithmetic (split, caps, estimates), Maps place judge, company result upsert, row shaping, counts                                                                                                                                                 | `backend/src/modules/sourcing/company.ts`                     |
| `v2Preview`, `v2Create`, `v2Finish`, `v2BatchOf`, `companyPreview`, `createCompanySearch`, `companyRun`, `releaseCompanies`, `setCompanyRollout`; `syncRun` dispatches `company_v2` runs to `v2Finish`                                                                            | `backend/src/modules/sourcing/service.ts`                     |
| Routes: `POST /sourcing/company-searches/preview`, `POST /sourcing/company-searches`, `GET /sourcing/runs/:id/companies`, `POST /sourcing/runs/:id/release-companies`, `PUT /sourcing/v2/rollout` (admin, fresh session); `GET /sourcing/runs/:id` serves the v2 view for v2 runs | `backend/src/modules/sourcing/routes.ts`                      |
| Find companies form (one phrase, one location, one limit, More filters, live preview, maximum charge, one button) and company results view (counts, expandable phones/people, Needs confirmation, Add eligible to Prospects)                                                      | `frontend/src/app/(app)/sourcing/searches/company-search.tsx` |
| Searches page puts Find companies above **Existing campaigns**; legacy editor stays for old campaigns                                                                                                                                                                             | `frontend/src/app/(app)/sourcing/searches/searches-view.tsx`  |
| Run page routes v2 results to the company view                                                                                                                                                                                                                                    | `frontend/src/app/(app)/sourcing/searches/run/run-view.tsx`   |
| API types and calls                                                                                                                                                                                                                                                               | `frontend/src/lib/sourcing-api.ts`                            |

How it works:

- Preview validates the draft, resolves the line (default line unless given), applies the line's
  website rule, caps the limit by the per-run ceiling, splits the allowance across term × location
  jobs (10 over 3 → 4, 3, 3), prices each Maps job in whole cents, and returns a quote fingerprint.
- Start revalidates under the budget lock, rejects a stale quote with 409, is idempotent on the
  client key, reserves the full plan once, creates the `company_v2` search, version, batch and one
  Maps run per job, then starts each run. A definite refusal releases its hold; an uncertain start
  keeps it.
- Import pages the dataset, decodes diagnostics, stores one result per company key (duplicate
  listings merge), stores the business number with company attribution and a null person, counts
  excluded listings, and finishes the batch when all jobs are terminal.
- Results show Companies, With phone, With named phone contact, Needs review and Added to
  Prospects separately. Release is off until the rollout switch and the policy allow it; it holds
  rows with no permitted number, a website rule conflict, suppression, or an existing active
  prospect, and creates the candidate snapshot and Prospect atomically.

### Phase 5 slice (§7) — downstream and corrections · **done and tested**

- `coverage.eligible` and `guard` now check a v2 candidate by its release snapshot: released
  state, result match, expiry, line and batch, website rule against the result's evidence, phone
  suppression/conflict, team membership, line access and agent room. Calling uses the same
  checks. V1 strict rules are unchanged for v1 prospects.
- Conversion creates an organisation contact when the prospect has no person:
  `Contact.isOrganization = true`, name `Company · Main office`, no invented role. A switchboard
  contact that belongs to an unrelated contact is never reused. Additive column
  `contacts.isOrganization` in the same migration.
- `POST /api/sourcing/runs/:id/companies/:companyId/evidence` records a dated correction with
  reviewer and revision check. A website correction re-evaluates the match against the effective
  website filter; a phone correction can suppress, confirm or flag a number. A stale revision
  returns 409.

The v2 test now also covers: correction to review and back, stale correction 409, assign to a
team agent, Interested outcome, conversion to `Cafe 1 · Main office` with the company linked.

### Phase 6 slice (§4, §6) — optional contact lookup, settings read model, UI controls · **done and tested**

- Optional B2BSearch contact lookup for matched companies with a unique website domain and no
  named phone yet. `POST /api/sourcing/runs/:id/enrichment/preview` returns eligible domains,
  max rows, estimate, maximum charge, blockers and a quote fingerprint. `POST /runs/:id/enrichment`
  starts a child enrichment run with the same budget, ledger and audit guards as discovery. The
  actor input is `companyDomains`, `phoneRequired: false`, `includeSocialLinks: false`,
  `maxPerCompany: 2`, `maxResults`. A second lookup for the same search returns 409.
- Enrichment finish adds a person phone under the matching company instead of replacing the
  company phone. Numbers with `_employerUnconfirmed` are marked conflict. Rows outside the search
  are counted and not used. Enrichment errors never change the company rows.
- `GET /api/settings/sourcing` now returns `capabilities`: per-source status (`maps`, `crafter`,
  `b2bsearch`, `companyDirectory`), rollout flags, monthly budget, run cap, spent and available
  spend, and whether the caller can manage settings.
- Results UI: "Look up contact details (optional)" shows the quote and blockers before starting.
  Expanded rows have a website correction field with "Website listed" and "No website listed".

The third v2 test covers lookup off by default, preview, start once, duplicate refusal, person
phone import and the capabilities read model.

**Not built by design:** the company directory capability (size and HQ filters). The blueprint
makes it conditional on a separately approved actor and a passing pilot. The preview keeps those
filters blocked, and the read model shows `companyDirectory: "unavailable"`.

### Phase 7 slice (§3, §9) — settings UI, legacy split and browser test · **done and checked**

- Settings → Lead sourcing now shows a "Sources and spending" panel from the capability read
  model: per-source status, rollout switches, budget, run cap, spent and available spend.
- Strict B2B controls (`PolicyEditor`) moved off the everyday settings screen to a separate
  page: `/settings/sourcing/legacy/` ("Legacy automation administration"), linked from settings.
- `tests/e2e/company-search.spec.ts` runs company search v2 in a browser against the fake
  Apify server: enable discovery, fill the compact form, start, finish via webhook, see the
  three company rows, correct evidence (moves to Needs confirmation), correct again (restores,
  survives reload), see the settings capability panel and open the legacy page. Accessibility
  checks (axe) run on those screens. The existing legacy sourcing spec now clicks
  "New legacy search".

**Note on the legacy e2e spec:** when `sourcing-lines.spec.ts` and `sourcing.spec.ts` run in the
same server session, the lines spec leaves released Tech Labs prospects in the pool and the
sourcing spec sees extra rows for its new agent. Each spec passes on a fresh server. This is a
test data coupling outside this work.

**Not built by design:** the company directory capability (size and HQ filters), as above.

## 2. Final user workflow (as delivered today)

1. Open **Lead sourcing → Searches**. The **Find companies** form sits above **Existing
   campaigns**.
2. Enter a business type (for example “Machinery manufacturers”), a location (for example
   “Bengaluru, Karnataka, India”) and the limit. Open **More filters** only if needed (website,
   excluded words).
3. The preview shows the effective filters, the line and its website rule, the estimate and the
   maximum charge. **Find companies** is disabled while a blocker is shown.
4. Click **Find companies** once. The page opens the results. Counts and company rows appear as
   the run finishes.
5. Expand a row to see every listed number with its label (Company phone, Person phone,
   Ownership unknown, Shared number), person, role, source and date.
6. Select companies and click **Add eligible to Prospects**. Held rows show the reason.

**Rollout:** discovery, enrichment and release are off by default. An admin turns discovery on
with `PUT /api/sourcing/v2/rollout` (`{ "discovery": true, "enrichment": false, "release": false }`).
Release also needs the existing sourcing policy `release` switch. Until then the form shows
“Company search is not enabled yet.” and results stay saved without entering Prospects.

## 3. Provider capabilities and limitations (verified by code and blueprint)

- Maps (`compass/crawler-google-places`): local listings; company number is a business number;
  website presence is evidence of an own site listed.
- B2BSearch (`b2bsearch/b2b-leads-with-phones`): people lookup, US-centric mobile coverage,
  requires live email when a mobile is optional. India country code emits `in` (existing test).
- Code Crafter Lead Finder: blocked for the current free account by the plan gate; history kept.

## 4. Migration and deployment

1. `pnpm --filter @leadbase/shared build && pnpm --filter @leadbase/db build`.
2. Back up the database. Run `pnpm --filter @leadbase/db exec prisma migrate deploy`.
3. Deploy the backend, then the frontend. No data reset, no down migration.
4. Rollback of Phase 1 code only: stop new runs, keep the new columns (they are nullable or
   defaulted) and keep consuming callbacks. Do not deploy an older binary that ignores `outcome`.

## 5. Test results and verification evidence

Run against the isolated `leadbase_test` database:

- `pnpm --filter @leadbase/shared build` — pass.
- `pnpm --filter @leadbase/shared lint` — pass.
- `pnpm --filter @leadbase/backend lint` — pass.
- `pnpm --filter @leadbase/backend typecheck` — pass.
- `pnpm exec prettier --check` on all changed files — pass.
- `packages/shared/src/company-search.test.ts` — 4 tests pass (normalisation, deduplication,
  validation errors, rollout default off, attribution labels).
- `backend/src/modules/sourcing/strict.test.ts` — 34 tests pass, including the two observed
  envelopes, legacy note shapes, data-with-note kept, free-plan error, unknown status, malformed
  row, `_input` never echoed and URL redaction.
- `backend/test/sourcing.test.ts` — 112 tests pass (107 existing + 5 new):
  - zero-contact envelope → `succeeded`, `outcome: "no_contacts"`, charge 200 micro-USD settled
    once, lease released, segment paused, no candidates;
  - rejected-input envelope → `failed`, `outcome: "input_rejected"`, charge settled, zero import
    retries, `failures: 0`, lease released;
  - company search v2: preview with no purchase, idempotent start, one Maps job with the right
    input and $0.50 cap, duplicate merge, excluded closed/website rows, counts 3/2/0/0, release
    disabled then enabled (added once, held without phone, existing on repeat), candidate snapshot
    and prospect created;
  - company search v2 blockers: rollout off, employee size unsupported, line website rule
    conflict, stale quote 409.
- Migration reset + deploy of all 20 migrations on `leadbase_test` — pass.
- `pnpm --filter @leadbase/frontend typecheck` — pass.
- `pnpm --filter @leadbase/frontend lint` — pass.
- `NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @leadbase/frontend build` — pass (35
  routes).

Not run: full Playwright suite, axe, live Apify calls, and the new screens were not viewed in a
browser (rollout is off in the local database).

## 6. Remaining live verification or approvals

- No live actor was started, no dataset was changed, no charge was corrected, no approval flag
  was touched. Recovering the two linked Apify runs (§5 item 4–5) still needs explicit approval
  and production credentials.
- Enabling v2 discovery, enrichment or release needs their rollout switches and independent
  provider, rate and data-use approval.
- A capped live Bengaluru sample and the directory pilot (§9) remain pending approval.

## 7. Rollback

- Keep the additive columns; old code ignores them. To roll back behaviour, disable new runs via
  the existing `sourcing.b2b` policy and stop worker ticks; callbacks and charge settlement can
  continue safely.
- No destructive down migration is provided. `sourcing_company_results`, `sourcing_people`,
  `sourcing_phones`, `sourcing_observations` and `sourcing_evidence_corrections` are empty and
  unused by v1 code.

## 8. Qualification update

17 December 2026 • Offline workspace only. Follow the [operations procedure](../LEAD-GENERATION-OPERATIONS.md) for any deployment or recovery. The [handoff](../LEAD-GENERATION-FINAL-HANDOFF.md) governs approval and pilot limits.

| Phase | Implementation and boundaries                                                                                                                                                                                                                                                                                                                               |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Explicit maps_v1, strict_v1 and company_v2 dispatch isolates legacy refill and strict parsing. The existing sync path accepts optional independently verified recovery values. A terminal claim protects settlement from competing callbacks.                                                                                                               |
| 2     | The evaluator checks positive business type, geography, website and optional size. Source IDs, corroborated legal, domain and address evidence drive grouping. A shared number causes a hold.                                                                                                                                                               |
| 3     | Phone-first staging drops unusable rows. A permitted domain recovery is bounded to 24 hours. Unresolved review has a seven-day ceiling. Shorter source limits apply. Expiry filters reads and the cleanup tick removes research and requests provider dataset deletion. Accounting, suppression and CRM history remain separate.                            |
| 4     | NetworkAdapter is injected. Only offline tests supply it. A fresh supported mobile status and an independently confirmed business association are separate conditions. Office lines use association evidence. Temporary failure permits one delayed recheck. An ambiguous purchase retains its hold.                                                        |
| 5     | A scoped JSON directory file goes through preview, fingerprint verification and sourcing staging. Replaying the file returns the original batch. No generic CRM import is involved.                                                                                                                                                                         |
| 6     | Structured evidence uses the separately gated file adapter. It distinguishes local operations from HQ and reported from confirmed headcount. The Maps path still blocks unsupported filters. No live structured-directory client is connected.                                                                                                              |
| 7     | Selected company revisions, caps and purchase claims bind contact requests. Employer corroboration and current employment protect named attribution. An office line can remain usable after an optional miss. Primary choice, release, assignment and later contact checks are separate.                                                                    |
| 8     | One manual plan separates the qualified target and raw ceiling, at most 100 raw rows. Prior release yield is advisory. Quotes include provider, account and overall controls. The release limit cannot be bypassed by a high score. Unsent jobs can be stopped on refusal or revoked approval. No automated refill or remote cancel control was introduced. |
| 9     | Batch reports show stage, provider, territory, diagnostic and physical rows, reasons, phone evidence, outcomes, conversions and costs. Null ratios indicate no denominator. Allocations use current policy and monthly usage, so they are estimates and can change. Compare batches separately.                                                             |

### Synthetic evidence

- Deployed 21 migrations to disposable localhost databases. The rollback-only rehearsal in `backend/test/rehearse-upgrade.mjs` inserted v1 rows before 20261217120000_lead_gen_v2 and checked saved search kinds, the original run ID, version snapshot, assignment and ledger after 20261217140000_company_qualification. The new migration adds qualification, verification, retention and purchase fields without activating any provider or rollout.
- The skipped-contact fixture had 113 people considered, one diagnostic row, zero delivered contacts and zero new starts during recovery. The segment lease cleared. Concurrent sync and replay left the ledger at 200 micro-USD. The rejected-input fixture failed once. These fixtures do not establish actual billing for any live incident.
- Six synthetic café rows yielded one duplicate, two exclusions and three distinct firms with phones. Initially none were releasable. A fake mobile check reserved 7,000 micro-USD and charged 6,000. Independent confirmation allowed one release. The fixture reached assignment, interest and conversion.
- Six synthetic directory rows included two duplicate listings or branches and one excluded dealer. Three firms remained, one needing review. Two shared an office number. None qualified for release. Reimport produced no additional batch. Expiry removed research. In a separate recovery test a miss removed the phone-less firm and preserved an office number without attaching an unrelated person.
- Two competing plans with only USD 0.50 available admitted one purchase. The browser journey included screen widths of 390, 768 and 1280 pixels, keyboard interaction, accessibility checks, refresh and a simulated human call. Legacy saved-search and assignment fixtures were isolated after an initial regression exposed cross-test interference.

### File inventory

- Database and shared contract in `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261217140000_company_qualification/migration.sql` and `packages/shared/src/company-search{,.test}.ts`. Retain the earlier v2 migration.
- Backend in `backend/src/modules/sourcing/{service,company,company.test,campaigns,comparison,coverage,directory,network,pricing,quality,research,routes,strict}.ts`, `backend/src/integrations/{apify,index}.ts`, `backend/src/services.ts` and `backend/test/{sourcing.test.ts,fake-integrations.ts,e2e-server.ts,rehearse-upgrade.mjs}`.
- Frontend in `frontend/src/lib/sourcing-api.ts` and `frontend/src/app/(app)/{sourcing/searches/company-search,sourcing/b2b,settings/sourcing/sourcing-settings-view,inbox/inbox-view}.tsx`.
- Browser fixtures in `tests/e2e/{company-search,sourcing-lines,a11y,auth,call-modes,crm,dialer,whatsapp}.spec.ts` and `tests/e2e/support.ts`. Operations and evidence are in `docs/LEAD-GENERATION-{OPERATIONS,IMPLEMENTATION}.md`.

### Approval boundary

Keep discovery, enrichment and release disabled. No source is approved by default. The server-side sourcing.v2.rights setting requires a documented approval, retention limit, rate date and explicit capabilities. Actual spendable credit must be independently verified before activation. An account limit alone cannot prove a balance. Network and directory contracts, India coverage, export and storage rights, credentials, billing, line policy and telecom arrangements still require review. No real sample, contact, deployment, live reconciliation or payment was performed.

### Offline verification

The shared suite passed 17 tests. The frontend static build completed. Typecheck and lint each passed all seven workspace tasks. All 46 Chromium cases passed across runs. The full run passed 45, then the callback task test was corrected to look across assignees and all eight related cases passed on rerun. The test server processes needed manual shutdown after Playwright reported their results on Windows.

The full backend run reported 467 passes and a recovery mismatch assertion failure while changes were in progress. One overlapping rerun could not bind the mock identity port. A separate sourcing and Apify run passed all 203 cases, including the mismatch checks. After tightening expiry on merged branches and geography attribution, the nine targeted integration tests passed again. The original recovery fixture verified rejection of changed fingerprint, dataset, charge or status before the concurrent import. No test used real providers.

The 21 backend files outside test/sourcing.test.ts passed 351 of 351 tests on rerun. Together with the 117 sourcing integration cases this covers 468 distinct backend tests. The 203-case selection overlaps that total. Test runs emitted Node and pg deprecation warnings.

## Phone-first search update · 17 December 2026

See the [staff guide and offline verification steps](../UNIFIED-SEARCH-HANDOVER.md). New phone-first requests use policy version 3 within company_v2. Earlier versions retain their original rules. Migration 20261217190000_phone_first adds nullable geography, indexes and assignment receipts. New assignment, verification, refill and outreach permissions must be reviewed separately. Do not enable legacy release to allow manual assignment.
