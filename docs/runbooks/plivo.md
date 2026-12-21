# Plivo integration status and operator notes

## Local implementation status

The dialer now selects Vobiz or Plivo in **Settings → Calls**. The local `backend/.env` selects Plivo in service mode by default; restart the API and worker after changing environment values. Admin selection is saved in the existing dialer setting and applies to new calls immediately. Vobiz stays available as a selectable provider. Call rows retain their own provider, request/correlation IDs and Plivo leg reservations; historical automatic human calls are backfilled as Vobiz. Manual and AI records remain provider-null. Do not reset the database or remove either provider's callback routes.

Implemented locally: Plivo adapter, V3 signed webhook verification and replay protection, separate inbound/outbound routing, test-number gates, provider-scoped history and recording ownership, fixed-recording notices, private recording archival with provider-specific cleanup, capacity/CPS reservation, pending-call cancellation, integration health check, admin provider selection and offline tests. In Plivo test mode, both agent and customer numbers must be allowlisted. In service mode, regular customer calls use the ordinary Plivo DID and still require the existing consent, compliance, suppression, hours and attempt checks. Prospect calls require their switch and a configured 140 caller ID. Settings → Lead sourcing has separate Vobiz and Plivo 140 fields that verify ownership against each provider. Manual Record/Stop is unavailable for Plivo; fixed call-type recording choices work. No live call or inbound application change was made here.

Still unverified: live account and number ownership checks, an actual call and recording delivery, inbound application/DID binding, and the browser regression suite. The read-only Plivo health check does not place a call. Inbound setup changes the selected DID's application binding and should be done only with the intended DID. Pending ambiguous calls keep their local capacity reservation and must not be retried.

## Verified provider contract references

- The pinned official Node SDK version resolved during implementation is `plivo@4.80.0`. Its installed declaration exports `validateV3Signature(method, uri, nonce, auth_token, v3_signature, params?)`; `Client` accepts auth ID/token and timeout options. Call creation returns `requestUuid`, which is distinct from the call UUID. The SDK retries voice requests after 5xx responses; to avoid a duplicate outbound call, the adapter uses one bounded request to the documented `POST /v1/Account/{auth_id}/Call/` endpoint for call creation. Other operations still use the SDK. Verify the declarations and retry behavior again when changing the SDK.
- Plivo V3 webhook validation signs the full externally configured URL, including query string, plus sorted POST parameters and nonce, using HMAC-SHA256 and the account auth token. The V3 signature header can contain comma-separated signatures when multiple active tokens exist. See [Plivo V3 signature validation](https://www.plivo.com/docs/voice/concepts/signature-validation).
- Call API fields and controls are described in [Plivo Calls API](https://www.plivo.com/docs/voice/api/calls). The upstream SDK is [plivo-node](https://github.com/plivo/plivo-node).

## Required environment names

`TEAM_CALL_PROVIDER`, `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN`, `PLIVO_CALLER_ID`, `PLIVO_CALLER_ID_140`, `PLIVO_LIVE_MODE`, `PLIVO_LOCAL_MAX_LEGS`, and `PLIVO_OUTBOUND_CPS`.

Keep credentials in the ignored backend environment and never paste them into chat or logs. `PLIVO_CALLER_ID` is the ordinary DID used for regular live calls. Once a 140 DID is available, enter it in the matching provider's 140 field in **Settings → Lead sourcing → Calling**. `PLIVO_LIVE_MODE=test` restricts calls to allowlisted test numbers; `service` enables ordinary live calls subject to the app's compliance checks. Preserve the configured capacity and CPS limits.

## Rollback principles

Keep Vobiz configuration and callbacks available. To roll back new calls, switch the provider in **Settings → Calls**; existing calls and recordings continue under their recorded provider. Reconcile in-flight calls before removing provider credentials. Do not erase history or replay an outbound attempt.

## First controlled call (after local acceptance and explicit call authorization)

This procedure is for the owner after the provider and compliance checks are complete. Credentials
being present, a successful balance test, or this local implementation do not authorize a call.

1. In the Plivo India Console, confirm account/KYC status, trial expiry and destination verification,
   and confirm the assigned ordinary DID is voice-enabled and belongs to this account. Obtain the
   Auth ID and Auth Token from **Account → Account Settings**; obtain the ordinary DID from
   **Phone Numbers → Active Numbers**. Do not enable a 140 number for this pilot.
2. Fill `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN` and `PLIVO_CALLER_ID` privately in the ignored
   `backend/.env`. Keep `PLIVO_CALLER_ID_140` empty, `PLIVO_LIVE_MODE=test`,
   `PLIVO_LOCAL_MAX_LEGS=2`, `PLIVO_OUTBOUND_CPS=1`, and leave
   Vobiz selected in Settings → Calls during preparation. Verify
   `WEBHOOK_BASE_URL` is the reachable HTTPS dev API origin, not production.
3. Add both the agent mobile and the designated test destination under Leadbase **Settings →
   Compliance → Test numbers**. Complete any Plivo destination verification in the console. Run
   **Settings → Integrations → Test → Plivo** for the read-only account check and ownership check.
   Confirm the status shows the expected provider and test mode. This check makes no call.
4. For inbound testing, create a Plivo Application whose answer/hangup URLs are the documented
   `/webhooks/plivo/answer` and `/webhooks/plivo/hangup` endpoints on the HTTPS dev origin, using
   POST, then attach only the approved test DID. Save the previous number application binding so
   it can be restored. This account change is separate from this implementation and must be
   explicitly authorized. Do not attach a customer-facing or production DID.
5. Restart the API and worker. Check redacted logs, signed webhook reachability and R2 notice/media
   readiness. Confirm the additive migrations have been applied to the intended dev database.
   Keep real-customer and prospect calling switches off.
6. Select Plivo in Settings → Calls, leave test mode and caps as above, and make
   one call from the Leadbase UI between the approved test agent and test destination. Confirm
   agent-first ringing, the selected DID, two-way audio, notice before recording, hangup, a single
   call-history row, outcome, signed callbacks, R2 playback and provider-copy cleanup. Stop if any
   destination, caller ID, notice, recording or callback differs from the approved test.
7. Select Vobiz in Settings → Calls to roll back new calls. Restore the
   saved Plivo number application binding if inbound testing changed it. Let in-flight calls and
   recordings finish under Plivo ownership; reconcile them before removing Plivo credentials.
   Never delete the additive columns or replay an outbound attempt.
