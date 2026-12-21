# Leadbase | Implement Plivo for human team calls

Execution brief for a fresh coding chat • 19 December 2026 • reviewed working tree based on commit `09006f7` in `D:\leadbase-copy`. The handoff prompt is at the end. The project files on disk are authoritative for implementation details. This document describes work to do, not work already shipped.

## 1. Decision and definition of done

Implement the entire local integration in this run. Work through stages 0–8 without waiting for credentials. Deliver working code, migration, offline tests, templates, local placeholders, operator instructions and an evidence report. The owner will fill secrets privately after implementation. Stages 9–10 are the separately authorized live rollout. Never claim a live pass from fake tests.

- Select one provider for new automatic human calls. Keep Vobiz as the default during development and rollback. Plivo becomes the intended primary after acceptance. No automatic failover, duplicate dial, load balancing or second permanent user-facing dialer.
- Preserve mobile-first click-to-call, inbound routing, call types, notices, recording controls, history, outcomes, permissions, audit, manual/offline calling and sourcing. Keep Sarvam AI calls, Sarvam notice clips, Meta WhatsApp, R2 and existing database history. No WebRTC redesign, AI migration, new paid plan, mass campaign or UI overhaul.
- Separate the provider selected for new outbound calls from the provider owning each existing call, webhook, inbound number and recording. Never route historical work through today's default.
- No live calls, messages, credential disclosure, number purchases, console changes, production changes, deployments, pushes or Vobiz removal during local implementation. No need to ask for keys to code or test. If a dependency is unavailable, finish independent work and identify the exact unverified step.
- The screenshots showed ₹1,000 trial credit expiring 30 Dec 2026 and 50 **local PSTN legs**, zero peak. These are historical observations. Two mobile legs per bridge imply at most 25 simultaneous connected conversations before other traffic. Ringing counts. A 140 allocation, KYC, trial privileges and future prices cannot be inferred. No quota or savings promises in the UI.

## 2. Stage 0 — orient and protect the working tree

1. Read applicable `AGENTS.md`, `frontend/AGENTS.md` and the relevant installed Next guides before frontend edits. Read `docs/MASTER-PLAN.md` sections for team calling and sourcing, `docs/runbooks/local-development.md`, package scripts and test setup. Older plan statements about switching after KYC alone, time estimates and prospect permission are historical. Use the gates below.
2. Run `git status --short`, `git diff --stat`, `git diff --cached --stat`. Inspect relevant source diffs locally. Many backend and frontend files already contain user changes, including dialer, provisioning, workers and offline sourcing. Never restore, clean, stash, broadly reformat or overwrite unrelated work. Never print env values or inspect history for secrets.
3. Re-run this inventory from the root. Follow imports and callers beyond these matches. Check for partial Plivo work first.

```powershell
rg -n -i 'vobiz|plivo|automaticAvailable|providerCallId|providerRecordingId|bridgedLegId|callerId140' backend/src backend/test frontend/src packages/shared/src packages/db/prisma/schema.prisma tests/e2e infra
rg -n 'placeProspect|automaticFailed|manualFacts|startSegment|dialAction|onDialEvent|onHangup|onRecording|configureInbound|sweep' backend/src/modules/dialer
node --version
pnpm --version
git check-ignore backend/.env
```

4. Record baseline failures and progress by stage. Use Node 24 and repository pnpm version (currently 12.23.0). Inspect `backend/test/helpers.ts`, `global-setup.ts`, `e2e-server.ts` and Playwright config. Test runs migrate and wipe data. Without displaying URLs, verify `DATABASE_URL_TEST` targets a dedicated disposable local `leadbase_test` distinct from dev/production, including host, port and database. Never use the app database as a fallback. If unsafe, run isolated checks and report blocked DB tests.
5. Before writing provider code verify the current upstream contracts linked in §12 and installed SDK typings. Record the installed version, relevant field names, supported methods, validation examples and documentation links in `docs/runbooks/plivo.md`. Use the official Node `plivo` package pinned with pnpm in backend. Use its V3 verifier. For a documented endpoint missing from the SDK, use a small typed HTTPS client with the official endpoint and bounded timeouts. Do not guess SDK signatures, copy Vobiz headers or use an invented India hostname. Disable automatic retries of call creation. If an essential capability cannot be verified, fail that capability closed and report it.

## 3. Stage 1 — configuration first

Edit `backend/.env.example`, `backend/src/config/env.ts`, `infra/scripts/init-env.sh` and the **ignored** `backend/.env`. Check other deployment allowlists for API and worker. Add only missing keys to the local file with an idempotent append, preserving bytes, comments, newline style, existing values and permissions. If absent, create an ignored file with only safe defaults. Do not print its content, add it to git or change a configured selector. If tracked or not ignored, resolve protection before writing. Never copy any screenshot credential. Keep the existing VOBIZ_* keys.

```dotenv
TEAM_CALL_PROVIDER=vobiz
PLIVO_AUTH_ID=
PLIVO_AUTH_TOKEN=
PLIVO_CALLER_ID=
PLIVO_CALLER_ID_140=
PLIVO_LIVE_MODE=test
PLIVO_LOCAL_MAX_LEGS=2
PLIVO_OUTBOUND_CPS=1
```

These are project settings. The two numeric defaults are conservative **application** limits for one bridge during pilot, unrelated to the actual account entitlement. Do not create duplicate `WEBHOOK_BASE_URL` or `DATABASE_URL_TEST` lines. Reuse existing R2, Sarvam TTS and dialer settings. No frontend secrets. No separate app ID for outbound. Persist the inbound application binding via the existing settings mechanism if needed.

| Field                                        | Exact behavior                                                                                                                                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TEAM_CALL_PROVIDER`                         | enum `vobiz` or `plivo`, absent/blank defaults to Vobiz for existing installations. Reject unknown selections. No credential-driven switching.                                                                                                                 |
| `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN`          | Plivo India account credentials, backend only. Treat blank as absent. Redact from logs, errors, test output, health responses and telemetry.                                                                                                                   |
| `PLIVO_CALLER_ID`                            | Account-owned ordinary Indian voice DID in canonical +91 E.164. Validate format and verify ownership/capability before live use. Convert to provider wire format only inside adapter.                                                                          |
| `PLIVO_CALLER_ID_140`                        | Optional approved promotional number. Keep blank for pilot. Reuse canonical format validation, verify ownership separately. Never inherit Vobiz's number from persisted sourcing settings.                                                                     |
| `PLIVO_LIVE_MODE`                            | enum `test` (default) or `service`. Test restricts both outbound endpoints and inbound participants to authorized test numbers. Service additionally allows eligible service calls under existing switches and policy. Neither enables real promotional calls. |
| `PLIVO_LOCAL_MAX_LEGS`, `PLIVO_OUTBOUND_CPS` | Positive integer application caps. Minimum 2 local legs for a bridge. Set only within documented account allowance. Keep a separate series disabled until verified.                                                                                            |
| `WEBHOOK_BASE_URL`                           | Existing shared public API origin, HTTPS for real Plivo, no credentials, fragment, query or arbitrary path. Keep correct existing value. Do not point dev at production.                                                                                       |

Use existing optional env parsing. Missing Plivo values leave the app and manual mode available. When Plivo is explicitly selected but incomplete, report the missing **names** and block automatic Plivo actions without dialing Vobiz. Separate configured, verified, selected, test mode and permitted-to-call states. A missing optional 140 must not block ordinary tests. Check that API and worker resolve identical settings.

## 4. Stage 2 — provider ownership and data migration

Current `packages/db/prisma/schema.prisma` has globally unique `Call.providerCallId`, optional `bridgedLegId`, `Call.manual`, `Call.channel`, globally unique `CallRecording.providerRecordingId`, `WebhookEvent.eventKey` and `WebhookNonce.key`. There is no durable human provider selector per call. Inspect current names before editing.

1. Add nullable `Call.telephonyProvider` and nullable `Call.providerRequestId` with a provider-scoped lookup/unique constraint for non-null request IDs. Use `plivo` or `vobiz` for automatic human calls. Manual and Sarvam calls stay null. Backfill only verified legacy `channel = human` and `manual = false` Vobiz rows after checking all creation paths. During mixed-version deployment read those legacy nulls as Vobiz only. No blanket default for all calls.
2. Keep global unique constraints and existing IDs untouched. Namespace new Plivo external identifiers in existing globally unique fields, e.g. `plivo:<uuid>` for call and recording IDs. Provide one tested encode/decode boundary, never send prefixes to Plivo. Store raw request ID separately and define one convention for bridged IDs. Include provider in event keys, nonces and all human lookups. Inherit recording ownership from its call. Scope all updates so equal raw IDs from two providers cannot cross.
3. Create a reviewed additive Prisma migration in `packages/db/prisma/migrations/` using the actual mapped table/column names. Generate client and build DB package. Do not reset a database, use db push, edit prior migrations or run production migration commands. Rehearse on disposable fixtures, including historical human, manual, AI, pending and recorded calls. Keep rollback schema-compatible.
4. Precreate the CRM attempt with provider, immutable destination, selected caller ID, purpose, agent, recording policy and unique `pending:` ID. Use a random opaque correlation ID bound to that attempt in signed outbound callback URLs. Never put phone numbers or secrets in query strings. Enforce one active attempt per agent and request idempotency atomically, including simultaneous clicks across processes.
5. Outbound create acceptance, request UUID, live A-leg UUID and B-leg UUID are different things. Persist the request ID without overwriting a live UUID if answer wins the race. Bind the verified answer to the pending row using the correlation, direction, account and agent number. Compare request IDs when supplied. Store the real call UUID before live controls. Never guess ownership from phone or timestamp. Resolve no-answer hangups by request/correlation too. Never send a request ID to a live-call control endpoint. Handle cancellation while pending with documented cancel semantics or a persisted cancel intent that prevents the customer dial.
6. An ambiguous create timeout may mean the provider accepted the call. Mark it unresolved, keep capacity, reconcile via signed callbacks and documented reads, surface the state, and expire safely. Do not redial, route to Vobiz or offer a manual retry while uncertain. Distinguish definite rejection from unknown outcome.

## 5. Stage 3 — integration boundary and wiring

| Current location                                                                           | Required work                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/integrations/vobiz.ts`                                                        | Keep existing Vobiz behavior and signature checks. Extract a small shared interface into `integrations/telephony.ts`. Implement `integrations/plivo.ts` with typed provider-specific conversion.                                                            |
| `backend/src/integrations/index.ts`                                                        | Construct both configured clients independently. Expose a provider registry and explicit active selection, including null/fake configurations. No provider requests during startup.                                                                         |
| `backend/src/services.ts`                                                                  | Generalize `vobizUrls`, inject registry, selected provider, policy and per-provider URL sets. Replace the Vobiz-only `automaticAvailable` calculation shared by sourcing and dialer. Keep old exports if referenced.                                        |
| `backend/src/modules/dialer/service.ts`                                                    | Replace `requireVobiz` for new calls with active resolution and for existing work with owner resolution. Audit `place`, `placeProspect`, `answer`, `dialAction`, `setRecording`, `hangup`, `assertOwns140`, `configureInbound`, event processors and sweep. |
| `backend/src/modules/dialer/rules.ts`, `notice.ts`, `call-types.ts`                        | Keep eligibility, XML escaping, notice languages and recording decisions. Separate provider-specific XML/status handling from CRM rules.                                                                                                                    |
| `backend/src/http/app.ts`, `webhooks/vobiz.ts`, `lib/queue.ts`, `services.ts`, `worker.ts` | Add distinct Plivo routes and durable jobs. Keep old callback paths and queued `vobiz.webhook` jobs consumable during migration. This project uses pg-boss.                                                                                                 |
| `backend/src/integrations/r2.ts` and recording services                                    | Preserve private access, retention, deletion and authorized playback for old and new recordings.                                                                                                                                                            |

The interface must cover caller IDs, makeCall returning a discriminated accepted request/live ID, ownsNumber, hangup, start/stop recording, play/speak on the intended leg, safe recording fetch/delete, read-only account/balance check and explicit inbound configuration. Use normalized typed events for answer, dial, hangup and recording. Keep XML generation, callback parsing, signatures and error maps provider-specific. Add sanitized error categories for invalid credentials, insufficient balance, unverified trial destination, number mismatch, throttling, concurrency, media anchoring, DND, timeout and transient failure. No raw SDK response or stack in API output.

## 6. Stage 4 — webhooks, XML and background processing

Create `backend/src/webhooks/plivo.ts`. Mount with bounded raw/form parsing before global body transformations, matching current app ordering. Set documented request methods explicitly in API/application/XML configuration. Prefer POST for these routes. Where Plivo mandates another method, implement and test the exact signed method. Keep the URL origin from trusted config plus exact original path and query behind the proxy.

| Public path under WEBHOOK_BASE_URL | Required response and side effects                                                                                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/webhooks/plivo/answer`           | Verified outbound agent answer returns XML dialing only the stored permitted customer. Verified inbound on a bound DID creates or retrieves the inbound record, plays notice if needed and routes to eligible agents. Unknown, canceled, expired or mismatched calls get safe Hangup XML. |
| `/webhooks/plivo/notice`           | Signed, language-validated XML for customer-only notice. Verify confirmSound behavior against current docs. Never accept arbitrary audio URL or text from query.                                                                                                                          |
| `/webhooks/plivo/status`           | Distinguish Dial callback events from the action with a validated step. Persist result. Apply the action once inline before selecting the next agent and returning XML. Background processing cannot repeat its effects.                                                                  |
| `/webhooks/plivo/hangup`           | Persist normalized terminal data before acknowledgement. Resolve early failure, missed call, duration and final outcome through the worker.                                                                                                                                               |
| `/webhooks/plivo/recording`        | Persist signed recording metadata and match the correct segment. Queue secure archival. Handle callback-before-segment and callback-after-hangup.                                                                                                                                         |

- Validate Plivo V3 with the official verifier, exact HTTP method, configured external URL including query, decoded POST fields, correct account token, `X-Plivo-Signature-V3` and `X-Plivo-Signature-V3-Nonce`. Follow documented multiple-signature handling. Never reuse Vobiz V1/V3 logic, strip query, trust Host/forwarded headers or accept unsigned fallback. Test against an independent official vector. Reject invalid signatures before state mutation. Enforce account, DID, direction, call and route binding.
- Use provider-prefixed DB nonce keys across processes and existing expiry cleanup. Detect replay without reapplying effects. Distinguish a valid retry with a fresh nonce from a new business event. Compute stable event keys from provider, event kind, call/leg, step, status and recording/event identity as appropriate. Never key only by call ID. Persist the minimal required payload, omit credentials and signed media links from logs.
- Store synchronous answer/action decisions idempotently. A valid retry must not create a second inbound call, advance twice or redial a canceled customer. Do not allow duplicate dial-answer events to trigger multiple recordings. Process late facts without regressing terminal states. Use transactional claims and unique constraints for concurrent workers. Ensure queue-send failure is recoverable by sweep or outbox. Never acknowledge lost work.
- Preserve caller-first inbound matching, prospect owner priority, on-duty order, simultaneous ringing, fallback and missed-call tasks. Only allow approved inbound bindings. Keep the old provider's legitimate callbacks working through rollback, without treating an unsolicited outbound callback as inbound. Configure Plivo inbound via the existing authorized `POST /settings/dialer/inbound` flow only after explicit live approval. Verify number ownership and inspect existing app binding. Reuse or create one dedicated application, save previous binding for rollback, never overwrite another app silently. Repeated configuration must be safe.
- Keep CRM status semantics. Agent answered is still `dialing_customer`. Mark connected only on successful customer bridge. Normalize busy, declined, no-answer, DND, canceled, failed and completed from documented provider fields. Preserve attempt windows, suppression, tasks, follow-ups, budget units, notes, outcome choices and audit events. Do not classify all failures as customer refusal. Display a safe actionable error for capacity rejection, including code 5030 where returned.

## 7. Stage 5 — safety, capacity and recordings

### Eligibility before every provider action

Trace `check`, `place`, `checkProspect`, `placeProspect`, converted leads, inbound routing, sourcing and manual fallback. Use one server-side eligibility decision for UI preview and execution. Recheck mutable permissions and suppression immediately before issuing customer Dial XML. Never trust a client-provided test flag, provider, caller ID or destination.

| Case                                               | Decision                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plivo test                                         | Require both agent and destination on the existing authorized test list, including inbound caller and routed agent. Also require any provider sandbox verification. No production override from CRM settings. Reject unknown or international endpoints.                                      |
| Ordinary real call                                 | Require service mode, ownership and business verification, correct permitted series/use case, CRM team switch, role/line access, eligible service basis, suppression, working hours and attempt checks. Fail closed when purpose is ambiguous.                                                |
| Promotional prospect or unqualified converted lead | Block real Plivo prospect dialing server-side even when the existing prospect switch or 140 field is set. The current prospect branch skips ordinary consent checks. Never use local DID as a real promotional fallback. Exercise 140 routing with fakes and approved test destinations only. |
| Other modes                                        | Preserve existing manual/offline and Vobiz behavior. No automatic downgrade to manual to evade a denial, or manual retry during an unresolved automatic attempt. Keep AI and WhatsApp unchanged.                                                                                              |

Document a **later** promotional release prerequisite in the runbook. Obtain written series capacity, allowed agent and customer caller IDs, India media routing, business KYC, applicable Tata DLT, telemarketer eligibility, header/template approvals and auditable digital consent, DND and revocation enforcement. Plivo presently lists Mumbai or Karnataka TM registration. Validate current terms. A number or switch alone is insufficient. Never enable this track in this task.

### Capacity

Use a durable PostgreSQL transaction with a provider-scoped lock and expiring reservation records or equivalently atomic existing storage. Reserve both outbound legs before contacting Plivo. For inbound count the caller plus each outstanding agent leg, limit simultaneous fan-out and release losers. Coordinate capacity across API replicas and workers. Rate-limit outbound starts separately using the configured CPS, including Dial starts as applicable. Never sleep inside a transaction. Bound waits, preserve webhook deadlines, return a clear retryable busy state before dialing when capacity is unavailable. Release once on confirmed failure, hangup or reconciled expiry. Reconcile stale reservations without releasing live calls. Provider limits remain authoritative because other traffic can consume capacity. Handle quota rejections even after successful local reservation. Add race and recovery tests.

### Recording

Retain `recordingPlan`, do-not-record, call-type rules and agent control permissions. Use existing Sarvam EN/HI/KN notice clips and supported provider fallback. Verify the correct recipient and sequence for initial notice and manual restart. Do not equate asynchronous play acceptance with notice completion. Where delivery or timing cannot be established, prevent recording and decline calls requiring mandatory recording. Never record silently. Test inbound and outbound separately.

Persist each segment independently with the owner and recording ID. Resolve the authenticated media resource from trusted provider metadata. Restrict HTTPS host and redirects, never send authorization across origins, reject untrusted URLs and oversized or invalid content. Upload to private R2 with idempotent keys, confirm object durability and DB commit before deleting the provider copy. Retry provider deletion independently. Preserve user deletion, retention and audit. Sweep must choose provider per record, including failed deletes. If old credentials are unavailable, surface pending work and never switch providers to finish it.

## 8. Stage 6 — CRM surfaces and operator docs

- Update `packages/shared/src/calls.ts`, `packages/shared/src/sourcing.ts`, dialer rules/routes, `backend/src/modules/settings/schema.ts`, sourcing service/routes and `backend/src/modules/whatsapp/routes.ts`. The latter currently contains the integrations test discriminator and Vobiz balance branch. Add Plivo's read-only account check here without changing Meta behavior. Use actual returned currency or clearly state unavailable. Never initiate a call, provision resources or mutate settings from Test.
- Preserve API compatibility. Add typed `provider`, `configured`, `mode`, `callerId`, `has140`, `missingKeys` and eligibility reasons where appropriate, restricted to authorized admins for configuration. Keep legacy Vobiz response fields truthful during transition. Determine 140 ownership from the selected provider and matching persisted configuration. Invalidate old verification after selector or number changes.
- Inspect `frontend/src/lib/calls-api.ts`, `lib/whatsapp-api.ts`, `components/calls.tsx`, `app/(app)/settings/{calls,compliance,sourcing,integrations}/`, dialer, lead and prospect views. Keep existing UI patterns and accessibility. Show active provider, test-only banner, readiness, missing key names, safe failure reasons, inbound action and historical provider labels. Make the current provider clear without exposing two active dialers or a secret-entry form. No stale Vobiz-only copy on Plivo paths. Do not hide disabled reasons or expose admin data to agents.
- Update `docs/runbooks/local-development.md`, rotation and incident instructions, `docs/runbooks/plivo.md` and the relevant current status in `docs/MASTER-PLAN.md`. Preserve dated history. Record local implementation separately from go-live. Include how to restart API/worker, configure the tunnel and callbacks, inspect redacted logs, reconcile calls and roll back.

## 9. Stage 7 — offline acceptance matrix

Extend `backend/test/fake-integrations.ts`, `backend/test/e2e-server.ts`, `backend/test/dialer.test.ts`, dialer and sourcing rules tests, `backend/test/sourcing.test.ts`, `backend/test/whatsapp.test.ts`, `backend/test/worker.test.ts` and `tests/e2e/dialer.spec.ts` as relevant. Add `backend/test/plivo.test.ts` and provider fixtures. Use real route parsing with synthetic credentials, signed fixtures, mocked SDK/transport and fake storage. Tests must never use local Plivo/Vobiz credentials or real network telephony. Keep both providers' tests, including a shared lifecycle suite.

| Prove                  | Required cases                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup and isolation  | Legacy env, both configured, selected incomplete, invalid enum/cap, test default, 140 absent, wrong owner, no implicit switch.                                                                                 |
| Outbound               | Both legs, unanswered agent never rings customer, customer busy/declined/DND, double-click, timeout, cancellation, early callback, callback before API error, mismatched IDs, missing request ID, late hangup. |
| Inbound                | Correct DID, owner first, ordered and parallel agents, no agents, unknown number, simultaneous winner, retry of same step, missed task once.                                                                   |
| Security               | Valid signed POST with query and encoded plus, changed body/query, wrong token/account, missing signature, replay, duplicate fresh nonce, arbitrary media host, oversized payload and redacted errors.         |
| Policy                 | Agent permissions, test allowlist on both legs, revoked consent between click and answer, suppressed contact, 140 denial via direct API and converted lead, no bypass through manual fallback.                 |
| Recording              | Initial notice, manual restart, do-not-record, notice failure, two segments, out-of-order events, R2 failure, provider deletion retry, retention and authorized playback.                                      |
| Capacity and recovery  | Two parallel requests at cap 2 admit one bridge, throttled starts, inbound fan-out, stale reservation, 5030, duplicate queue delivery, send failure, worker restart.                                           |
| Migration and rollback | Legacy rows, manual/AI untouched, same external raw ID on both providers, change selector mid-call, old recording cleanup and delayed callbacks after switch.                                                  |
| Browser                | Admin health check, missing configuration, agent test banner, disabled reason, live call panel, record toggle, outcome and history, keyboard/axe. Preserve offline and manual paths.                           |

## 10. Stage 8 — execute and report

From repo root, use existing scripts. Install dependencies only as needed. Build shared and DB before backend tests. Run DB-backed suites sequentially against the verified disposable database. Check paths against installed workspace names. Capture pass counts and actual failures, avoid broad formatting.

```powershell
pnpm --filter @leadbase/shared build
pnpm --filter @leadbase/db build
pnpm --filter @leadbase/backend exec vitest run test/plivo.test.ts test/dialer.test.ts test/sourcing.test.ts test/whatsapp.test.ts
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm exec playwright test tests/e2e/dialer.spec.ts
pnpm test:e2e
git diff --check
git status --short
```

Run Prettier check on changed supported files individually. Inspect new untracked files and staged changes separately. Check for accidental secrets without printing matches. Fix regressions and repeat affected checks. Never reset existing user changes or weaken tests. If blocked by local infrastructure, report the exact command, sanitized error and safe retry, then complete everything else.

End the implementation response with these five items.

1. Changed files and completed behavior, including selected default and what remains disabled.
2. Checks passed, failed or skipped with evidence. Separate offline, provider-verified and live results.
3. Exact missing key **names** in `backend/.env`, where to obtain them and the next owner action from §11. Never ask for token values in chat.
4. Unverified account restrictions, blocked features and release gates. State whether any live action occurred.
5. How to run the next authorized test and how to roll back. Do not mark migration complete while production is unchanged.

## 11. Stages 9–10 — owner handoff and controlled release

### Stage 9 — only after local work and owner authorization

Give the owner these instructions in plain language.

1. In the Plivo India console confirm Business KYC status, trial expiration and remaining permitted usage, eligible ordinary DID, trial destinations, account limits, call routing and approved use. Confirm the public dev API origin and India media requirements. Do not purchase a number or change a live binding without authorization.
2. Edit `backend/.env` locally. Fill `PLIVO_AUTH_ID` and `PLIVO_AUTH_TOKEN` from the India console account panel and `PLIVO_CALLER_ID` from the assigned voice-enabled ordinary number, including +91. Leave `PLIVO_CALLER_ID_140` blank. Check existing `WEBHOOK_BASE_URL` points to the reachable HTTPS **dev API** origin. Configure the agent mobile and both owned endpoints in Leadbase's existing test-number settings and complete any Plivo verification. Keep credentials out of chat and screenshots.
3. Only for the isolated local pilot set `TEAM_CALL_PROVIDER=plivo`, `PLIVO_LIVE_MODE=test`, `PLIVO_LOCAL_MAX_LEGS=2`, `PLIVO_OUTBOUND_CPS=1`. Leave real-customer and prospect switches off. Confirm the additive migration has been applied to the intended dev DB before using it. Restart API and worker with `pnpm dev` and `pnpm --filter @leadbase/backend dev:worker` in separate terminals. Follow the local runbook for the existing tunnel. Verify R2, notice clips and private playback readiness.
4. With owner approval perform the read-only integration test and DID ownership check. Confirm the selected provider, verified destinations, callback origin and explicit permission for a single billable test. The owner may say “Credentials filled locally. Run read-only checks only.” That does not authorize dialing.
5. After separate call authorization use the actual Leadbase UI for one approved agent/customer pair. Check agent-first order, correct caller ID, two-way audio, notice before recording, hangup, one history row, outcome, both leg IDs, signed callbacks, worker, R2 playback, provider cleanup and billing against both CDRs. Verify credit usage privately. For additional approved calls test negative outcomes and incoming calls using a dedicated binding. Do not run a live load test. Log redacted evidence only.

### Stage 10 — release and rollback

Go live only with verified Business KYC, account ownership, service use approval, quota and pricing, compliant calling and recording policy, successful real tests and explicit deployment approval. Obtain separate 100/125-leg Enterprise quotes if 50 simultaneous mobile bridges are required. Keep the 140 path disabled pending its own technical and compliance release. Run an isolated pilot before any organization-wide selector change. The global selector does not implement per-user canaries.

Deploy additive schema before compatible API and worker. Drain calls before a planned switch, preserve both webhook routes, monitor failed calls, delayed callbacks, recording backlog, credit and concurrency. Roll back by stopping new attempts, restoring the previous selector and approved DID application bindings, restarting API/worker and reconciling both providers. Do not revert additive schema, delete history or replay outbound calls. If Vobiz is unavailable, disable automatic calls until safe. Keep old credentials protected until all callbacks, retries, recordings, deletions and billing reconcile. Review after 7–14 stable days. Retiring Vobiz requires a separate approved change.

## 12. Primary references to recheck before implementation

- [India limits and what counts](https://www.plivo.com/docs/voice/concepts/account-limits), [India pricing](https://www.plivo.com/voice/pricing/in/) and [plans](https://www.plivo.com/docs/faq/account/plans)
- [India KYC](https://www.plivo.com/docs/numbers/rent-india-numbers), [calling rules](https://www.plivo.com/docs/voice/concepts/india-calling) and [140 provisioning](https://www.plivo.com/docs/voice/concepts/140-series-provisioning)
- [Calls API and controls](https://www.plivo.com/docs/voice/api/calls), [Dial XML](https://www.plivo.com/docs/voice/xml/routing), [V3 signatures](https://www.plivo.com/docs/voice/concepts/signature-validation), [hangup causes](https://www.plivo.com/docs/voice/troubleshooting/hangup-causes) and [official Node SDK](https://github.com/plivo/plivo-node)

## 13. Copy this prompt into a fresh coding chat

```text
Work in D:\leadbase-copy. Read docs/PLIVO-IMPLEMENTATION.md completely, including the test matrix, and follow applicable AGENTS.md instructions. Implement stages 0–8 now in the actual repository. Do not stop at analysis or a plan. Preserve existing uncommitted work. Verify current source and official Plivo contracts. Work stage by stage, track progress, run checks, fix regressions and finish all independent work even if credentials are missing.

Add missing safe defaults and empty Plivo placeholders to the ignored backend/.env and update templates. Never print or request secrets in chat. Keep Vobiz as the existing default and rollback path. Use fakes for all tests. Do not make live calls, spend credits, change provider accounts, deploy, push, enable real calling or remove Vobiz. Stages 9–10 are operator instructions only.

Finish with changed files, tests and evidence, gaps, exact fields I must fill privately, where to find them, and the next safe test and rollback steps. Distinguish local completion from live verification. If context is compacted, reread the blueprint and continue from the first unfinished stage.
```
