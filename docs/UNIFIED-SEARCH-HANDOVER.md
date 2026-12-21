# Unified search | Staff guide

## Managers

1. Open **Lead sourcing → Searches**. Under **Find leads**, enter the business type, state, city or area and number of leads. Check the business line, receiving team and website rule.
2. Use **More filters** only when necessary. Leave **Automation** off for a one-off search. Read **Cost details**, the maximum charge and any warnings. Research-only searches cannot be assigned. A listing limit is a ceiling. Some listings have no usable phone or already exist.
3. Only the owner starts the first authorized live run. Click **Search leads** once. To check progress, use **Recent searches → View results**. Never submit again to refresh.
4. Open **Needs review** to see missing evidence. Record only facts you can substantiate. A mobile status check costs extra and cannot prove who owns a number. Open **Ready**, choose a primary number if needed, select businesses and click **Assign**. Choose the team or an eligible agent and **Confirm assignment**. Read any blocked reasons before retrying.
5. Use **Prospects** to check the result. **Edit and search again** opens a new draft. **Stop refill** stops future refill purchases. **Delete** shows what can be removed. Wait for pending charges to settle and retry deletion if requested. Assigned records and billing history stay.

## Agents

1. Open **Lead sourcing → Prospects**. Filter by state or city if needed. **Unknown state** means the business location has not been established.
2. Open a business to see its primary number, other available numbers and previous activity. Report incorrect details to a manager. Assignment alone never authorizes outreach.
3. Only when calling is separately authorized and **Call** is available, record the actual outcome. For **Interested**, choose **Call back** and the agreed time, then **Save & next**. Respect objections and do-not-call instructions immediately.
4. Reopen a qualified prospect and use **Convert to lead** once. Check the existing CRM record before creating anything manually.

## Operator notes

The release adds migration `20261217190000_phone_first`. Only synthetic databases have been migrated during this implementation. Before any separately authorized cutover, use the [operations runbook](LEAD-GENERATION-OPERATIONS.md), verify backup restoration, inventory active schedules and reconcile the ledger. Start the compatible API, worker and frontend together. Keep old callbacks and reconciliation working during rollback. Never roll back by dropping prospect or ledger data.

Before enabling a provider, verify account entitlement, actor input, rate, spending cap, storage rights and geographic coverage. Structured sources need separate approvals. Optional Twilio checks require server-side account credentials, supported numbers, approved rates, rights and budget. Leave them disabled until separately approved. Keep outreach and automatic purchasing disabled. Review the existing legacy refill schedule before enabling workers.

For the first owner-initiated pilot, compare the accepted scope, actual source charge, elapsed time, skipped reasons, usable phones, duplicate count and assignment outcome with the preview. Stop if charge or scope is unclear.

## Offline verification

Use the repository root and Node with pnpm. Set DATABASE_URL to postgresql://localhost:1/blocked in the test shell. Set NEXT_PUBLIC_API_URL to http://localhost:4308 for the isolated frontend build. Build shared and DB first, then the frontend. Use `node scripts/verify-company-search.mjs backend` for the migration rehearsal and backend suite, `rules` for focused regressions, `all` for Playwright and `focus` for the company journey. The launcher checks the local admin endpoint and creates new disposable databases. Do not point it at a populated database. Rebuild the frontend with the normal API origin when finished.

Local visual evidence lives in `.outbox/visual/`. Seven views cover empty form, search, blocked plan, results, review, assignment and settings at 390, 768 and 1280 CSS pixels. These are synthetic examples.

## Verification record · 17 December 2026

| Check                              | Result                               | Local evidence                            |
| ---------------------------------- | ------------------------------------ | ----------------------------------------- |
| Backend and upgrade rehearsal      | 478 passed, 0 failed in 24 files     | unified-backend6.log                      |
| Playwright Chromium                | 46 passed, 0 failed, one worker      | unified-browser5.log                      |
| Final targeted search tests        | 15 passed, 108 outside the filter    | unified-rules9.log                        |
| Targeted browser rerun             | 5 passed after mobile layout changes | unified-focus8.log                        |
| Frontend and shared unit tests     | 12 and 17 passed respectively        | unified-unit8.log and unified-shared6.log |
| Workspace lint and type checks     | 7 tasks passed in each               | unified-lint9.log and unified-types9.log  |
| API build and normal static export | Passed                               | unified-build9.log and unified-normal.log |

Targeted runs overlap the full suites. The full runs preceded the final source-rights visibility change and expanded automation assertions. The final targeted backend run covers both. The browser tests used fake identity, provider, telephony and messaging services. The Windows test servers required manual shutdown after the browser assertions completed. The resulting server exit messages are visible in the logs. Node warned about shell argument handling and concurrent PostgreSQL queries. The standalone paid pilot is excluded from backend lint and was never run.

The synthetic import retained 85 of 100, 6 of 50 and 1 of 5 listings. Elapsed import-to-results API times were 1.687 s and 0.114 s for the 100 and 5 cases. The 50 case took 0.181 s plus a simulated 6 s polling interval. These exclude provider time and browser rendering. The read-only geography assessment identified 15 deterministic matches and 6 unknowns. No backfill was applied.

Earlier failures included test disk pressure, stale navigation expectations, an early navigation assertion before hydration, lint issues and mobile text wrapping. See the reruns above. The browser suite includes axe, keyboard checks and screenshot width assertions. Separate physical touch-device and browser zoom validation, every worker interruption and provider billing edge case, real provider delivery and a populated restore rehearsal remain unverified. The local results do not establish production readiness.
