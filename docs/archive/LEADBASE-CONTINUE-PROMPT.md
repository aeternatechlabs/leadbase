# Continue prompt for a new chat

Copy the text below into a new chat opened at `D:\leadbase-copy`.

---

Continue the Leadbase unified lead generation implementation in `D:\leadbase-copy`.

Read these files in full before changing anything: 0. `CLAUDE.md` and `docs/MASTER-PLAN.md` — project rules and master plan. The unified redesign is an owner-directed task across phases on the existing branch; it overrides the normal one-phase-per-branch and commit rules. Do not switch branches, create a branch, commit or push.

1. `docs/LEADBASE-UNIFIED-WORKFLOW.md` — authoritative specification.
2. `docs/LEADBASE-IMPLEMENTATION-PROMPT.md` — direct owner instruction.
3. `docs/LEADBASE-IMPLEMENTATION-RECORD.md` — current status, evidence, changed paths and exact remaining work.
4. `docs/LEADBASE-UNIFIED-RUNBOOK.md` — backfill, cutover and rollback runbook.
5. `frontend/AGENTS.md` and the installed Next.js guidance it requires before any frontend edit.

Rules that must not change:

- The full blueprint is in `docs/LEADBASE-UNIFIED-WORKFLOW.md` and `docs/LEADBASE-IMPLEMENTATION-PROMPT.md`. This prompt is only the handoff index; follow those documents in full where this prompt is shorter.
- Work in the existing branch `phase-uiux-foundation`, uncommitted working tree. Do not commit, push, reset or rewrite history.
- Preserve all existing tracked and untracked work, historical data, IDs, links and snapshots.
- No live spending, external contact, deployment, real campaign activation, populated-database migration or live data changes. Use fake integrations and disposable or test databases only.
- Use the design defaults in the spec when the owner has not chosen otherwise.
- Keep `docs/LEADBASE-IMPLEMENTATION-RECORD.md` up to date with real results only. Do not claim a check passed unless you ran it.
- Report honestly what was checked, what failed and what was not checked.

State at handoff (verify again from git and the record):

- Two new migrations exist: `20261220120000_unified_lead_generation` and `20261220130000_campaign_automation`. Prisma client is regenerated and built.
- Shared build passes; shared tests: 47 passed.
- Backend typecheck passes; frontend typecheck passes.
- Backend `test/unified.test.ts`: 23 passed.
- Backend `test/sourcing.test.ts`: 124 passed (full file, about 3.5 minutes).
- Frontend production build passed in an earlier session. It was not rerun after the latest backend and doc changes, so verify it before claiming it passes now.
- Full lint, full backend suite rerun after all changes, Playwright, axe and live authenticated browser journey were NOT run.
- Legacy assignment routes use the real clock, so clock-sensitive tests should run during 10:00–17:00 IST or set explicit times.

Already completed (in tested scope):

- Data models and migrations for movements, ownership periods, day plans, work obligations, line targets, recognition adjustments, campaign plans/segments/leases.
- Unified transition service for assign/transfer/remove/recycle with idempotency receipts, one open period, obligation/task carry and cancellation.
- Legacy ownership writers mirror ownership periods and movement rows, including line transfer out/in.
- Unified `/api/unified/*` endpoints: inventory, overview, day plan, daily trend, workload, activity, reconciliation, leaderboard with frozen snapshots and versioned corrections, recognition settings/adjustments, review flags, clock, transitions.
- Clock enforcement: unified transition route, legacy assign/getMore/changeLine/rebalance, and dialer prospect call window 09:00–17:00 IST.
- Backfill dry-run and idempotent apply plus CLI and runbook.
- Reporting fixes: line attribution, first-call delay, callbacks, conversion task continuity, IST run-history dates; regression in run-history ISO timestamps fixed.
- UI: chart primitives, Team Performance leaderboard and manager review flags, Lead Generation Overview page, Home daily plan/progress and seven-day trend, Home recognition summary, Settings work clock panel.
- Shared pure policy for supply forecast, yield estimate, hold rules, rotation order and provider order key.

Remaining work, in order:

1. Route remaining legacy writes (`assign`, `recycle`, `handOver`, `refer`, dialer) through `backend/src/modules/sourcing/unified/transitions.ts` instead of mirroring the movement log.
2. Finish §2 discrepancies: employee-link counts and Home recomputation, campaign history single-day boundary test and Added/Ever assigned/Currently owned mismatch (T05 end-to-end, T06), cross-line/suppression/wrong-number checks (T13).
3. Build Phase 5 campaign service, routes, wizard, scheduler/lease execution, safe provider purchase with idempotency/reconciliation and cutover overlap checks (T14, T15).
4. Complete remaining UI: Campaigns and Prospects regrouping, Settings tab regrouping (Business lines / Team & capacity / Automation / Sources & spending / Calling), Team Performance work/activity charts, and off-shift UI handling.
5. Run the full upgrade rehearsal with the new migration chain and shadow comparison on synthetic data; update T19/T02 evidence.
6. Run lint, full unit/integration suites, Playwright, axe, chart parity and responsive checks at 390/768/1280, and the live authenticated check. Update all statuses honestly.

Commands already used:

- `pnpm --filter @leadbase/shared build`
- `pnpm --filter @leadbase/shared test`
- `pnpm --filter @leadbase/db generate`
- `pnpm --filter @leadbase/db build`
- `cd backend && pnpm exec tsc --noEmit -p tsconfig.json`
- `cd backend && pnpm exec vitest run test/unified.test.ts`
- `cd backend && pnpm exec vitest run test/sourcing.test.ts`
- `cd frontend && pnpm exec tsc --noEmit`
- `cd frontend && pnpm build`
- `cd backend && pnpm exec eslint src/modules/sourcing/unified/backfill.ts src/cli.ts`

Start by inspecting `git status`, `git diff --stat`, the record, and the latest migration list. Then continue from item 1 without stopping for already-decided choices.
