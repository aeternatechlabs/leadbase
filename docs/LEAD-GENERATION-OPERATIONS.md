# Company search operations

Prepared offline on 17 December 2026. No environment change or provider access is approved by this procedure. Record approvals separately for migration, reconciliation, processing each source, spending, release and calling.

## Before a deployment

1. Obtain the reviewed working tree including new modules and both migration directories. Build the shared, database, backend and frontend packages together. Keep a compatible rollback build with explicit run-kind dispatch.
2. Freeze new purchases, refills, enrichment and release. Drain in-flight writes. Preserve authenticated callbacks and ledger processing. Record outstanding run IDs, leases, reservations, provider totals and migration checksums privately. Never paste contact rows, credentials or raw actor inputs into tickets.
3. Have the database owner confirm the project, environment, host, port, database, schema and role against the approved change. Set DATABASE_URL explicitly through the deployment secret store. The repository can otherwise fall back to backend/.env. Verify current_database(), current_schema(), current_user, inet_server_addr() and inet_server_port() over that connection. Stop on a discrepancy.
4. Take an encrypted, access-controlled consistent backup and record its checksum and recovery point. Restore it to a separate restricted target. Verify migration history, saved searches, snapshots, assignments, suppression and ledger totals. Never run test setup against this restore or a populated database.
5. From the root run `pnpm --filter @leadbase/db exec prisma migrate status`. Investigate drift or failed migrations. For a baseline through 20261216193000, expect only 20261217120000_lead_gen_v2 and 20261217140000_company_qualification pending. Rehearse on the restore before deploying on the separately approved target with `pnpm --filter @leadbase/db migrate:deploy`. Repeat status and the baseline checks. Verify retained IDs, URLs and explicit legacy/strict/v2 kinds. Do not seed or reset.
6. Deploy compatible readers, workers and UI with sourcing.v2.rollout off and no new sourcing.v2.rights grants. Confirm old searches open and no v2 job is scheduled. Keep expiry and accounting active.

## Reconcile one existing run only after separate authorization

Use a restricted operator session with read access to the original provider account and the approved application service. Do not restart an actor. Locate the local run by providerRunId and independently check the saved version, actor, account, start time, batch, segment lease and input fingerprint. For strict runs reproduce the original input using the original field order and compare SHA-256 of JSON.stringify(input) with the saved fingerprint. Do not hash a reordered JSONB dump.

Read the existing remote run and compare its ID, terminal status, default dataset ID, redacted envelope and actual usage against billing. Stop on any ambiguity, missing usage, unexpected dataset, mismatched fingerprint or prior partial import. Preserve holds and escalate to the owner. Never edit a lease or ledger manually.

For a verified running/starting record invoke the existing service in the approved runtime with independently verified values. This is an internal call, not a public recovery endpoint.

```ts
await services.sourcing.syncRun(providerRunId, new Date(), {
  runId,
  fingerprint,
  datasetId,
  chargedMicroUsd,
  status,
});
```

Check the terminal state and that the lease cleared, the net ledger equals the one actual charge in integer micro-USD and the provider start count is unchanged. A skipped_no_contact row represents one diagnostic and zero delivered contacts. An input_problem is rejected input. Do not reconcile the earlier settled rejection a second time. Do not assume a fixture charge for a live run. Investigate stranded importing states and ambiguous network holds separately before approving another attempt.

## Rollback and monitoring

Disable new starts, verification, enrichment, release and automated outreach. Revoke affected source grants. Leave additive tables in place. Keep compatible callbacks, charge reconciliation, suppression, expiry and dataset cleanup running. Monitor unresolved holds and cleanup failures. Never install a build that treats every versioned search as strict. If data repair is required, isolate writes and compare a point-in-time restore in a separate environment. Obtain a separate restoration decision and reconcile post-backup charges, objections and CRM history before any cutover.

Before a pilot, verify the source licence and storage period, current rate card, account balance and caps, exact geography, allowed data fields, network provider support, agent eligibility and telecom clearance. Follow the sample limits and screening gates in the [handoff](LEAD-GENERATION-FINAL-HANDOFF.md). Stop on unexpected charges, policy leaks, quality regression or changed contracts.

## Phone-first search update · 17 December 2026

See the [staff guide and offline verification steps](UNIFIED-SEARCH-HANDOVER.md). New phone-first requests use policy version 3 within company_v2. Earlier versions retain their original rules. Migration 20261217190000_phone_first adds nullable geography, indexes and assignment receipts. New assignment, verification, refill and outreach permissions must be reviewed separately. Do not enable legacy release to allow manual assignment.
