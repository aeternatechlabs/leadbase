# Unified lead generation — migration and rollback runbook

This runbook covers Phase 8 in `docs/LEADBASE-UNIFIED-WORKFLOW.md` §9. An authorized operator runs these steps manually.

## What the backfill does

- Reads existing `prospect_events` (`assigned`, `unassigned`, `recycled`, `line_changed`, `converted`, `closed`) and current ownership.
- Writes missing `prospect_assignments` (ownership periods) and `prospect_movements` with deterministic keys `backfill:<eventId>:<action>`.
- Creates `work_obligations` for open tasks that have none, using the task's own due time and assignee.
- Reports, but does not change, active `company_v2` saved searches that still have automatic refill on (possible scheduler overlap).
- Reports ambiguous events (missing employee id, line change without from/to line ids) and never invents a line, owner, start time or credit.
- A second run creates zero new movements, periods, closed periods and obligations. The `idempotencyKey` column is unique.

## Preconditions

1. Take a verified backup and test a restore on a separate target first.
2. Apply migration `20261220120000_unified_lead_generation` (`prisma migrate deploy`) and deploy the compatible backend before any write.
3. Keep paid automation, automatic assignment, outreach changes and team-visible recognition off.
4. Run commands against an isolated staging database first. Never point `--apply` at `leadbase_dev` without the owner's explicit approval.

## Dry run

```bash
pnpm --filter @leadbase/backend cli backfill-unified --dry-run --limit 2000
```

Check the JSON report:

- `pending.*` shows what would be created.
- `ambiguous.count` and `ambiguous.examples` show facts that stay unknown.
- `orphans.openTasksWithoutObligation` shows tasks that would get an obligation.
- `incompatibleSchedules.ids` lists automatic legacy searches for the cutover checklist.
- `reconciliation.activeOwned` and `openPeriods` are the baseline for the compare step.

The dry run writes nothing.

## Apply

```bash
pnpm --filter @leadbase/backend cli backfill-unified --apply --limit 2000
```

Repeat with `--limit` windows or after fixing ambiguous rows if the report still shows pending work. Safe to rerun after a crash or restart.

## Verify

1. Run `--dry-run` again. `pending.movements`, `pending.periods`, `pending.closedPeriods` and `pending.obligations` must be `0` for records already processed.
2. Run `--apply` again. All `created.*` values must be `0`.
3. Compare `/api/unified/inventory`, `/api/unified/activity` and `/api/unified/reconciliation` against the frozen legacy reports for the same dates. Classify each difference.
4. Keep `ambiguous.examples` as the disclosed unknown-history list. Do not add credit from them.
5. Confirm no legacy scheduler and unified plan cover the same scope (see `incompatibleSchedules`).

## Cutover steps for a later authorized rollout

1. Back up, verify restore, deploy readers and workers before enabling writes.
2. Map and pause overlapping legacy schedules. Do not auto-enable a copied campaign.
3. Enable switches one at a time: paid automation, automatic assignment, outreach changes, team-visible recognition. Acceptance stays separate from assignment.
4. Run a shadow compare for one team before the wider rollout.
5. Keep personal progress available even when peer recognition is off.

## Rollback

1. Turn off new orders, automation, automatic assignment and recognition first. Do not drop tables.
2. Drain in-flight work and let charge settlement finish. Keep callbacks, suppression and cleanup running.
3. Preserve new history (`prospect_movements`, `prospect_assignments`, `work_obligations`, adjustments). Old IDs, links, snapshots and settings stay intact.
4. Restore the pre-migration backup only through the normal restore procedure on a verified target if the schema must revert.
5. Do not revert to a worker build that cannot read the new snapshots.

## Rehearsal evidence

- Synthetic integration tests in `backend/test/unified.test.ts` run dry-run, first apply, and a second apply on disposable test databases. The second apply must create zero records.
- `backend/test/rehearse-upgrade.mjs` passed on a disposable PostgreSQL 17 database.
- A populated synthetic backup from `main` (49 public tables and 17 migrations) restored with matching per-table row counts. Applying the WhatsApp migrations, then the phase migrations, and running the release seed after each stage succeeded. The resulting schema matched Prisma and contained all 29 migrations. The CRM, WhatsApp, and sourcing fixtures survived the upgrade.
- Restore verification and migration rehearsal using a current production backup remain required before merging.
