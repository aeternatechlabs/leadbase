# Leadbase outreach automation: verified analysis and final flow

Date: 25 December 2026. Scope: Sarvam AI calls, daily Apify lead sourcing, outbound WhatsApp, and the choice between email and WhatsApp for cold promotional outreach. Analysis only: no code was changed for this document.

## 0. How to use this document

- `docs/MASTER-PLAN.md` stays the single source of truth. This file does not change it. Section 9 lists the plan changes that need the owner's sign-off before anything in section 8 is built.
- A new chat should read `CLAUDE.md`, then `docs/MASTER-PLAN.md`, then this file.
  - Section 1 has the final decisions.
  - Section 7 has the complete daily flow.
  - Section 8 has the build list.
  - Section 10 has the owner's own steps.
- Evidence behind each statement:
  - **Code:** read in this repository on 25 Dec 2026, with file:line references. Some details come from a read-only code audit in the same session and are marked "(audit)". They were not re-read line by line.
  - **Web:** official sources checked on 25 Dec 2026. Most pages were read through search-engine extracts, because page-fetch tools were blocked. Where sources disagree, the disagreement is noted.
- Every decision in section 1 is final unless the owner changes it. Nothing below is left as "maybe".

---

## 1. Final decisions

| #   | Question                                                                              | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Main reason                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Can Apify prospects get Sarvam AI calls?                                              | **No.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Under TRAI's amendment of 18 Sep 2026, a call placed by software is an "A2P" call. An undeclared A2P call to someone who has not consented counts as unsolicited commercial communication (UCC). The Sarvam number is an ordinary 11/79/80 number, not a registered 140-series number. The penalty for 5 complaints in 10 days is that all company phone lines are barred for 15 days, and a second time for 1 year. The code already rejects prospects. |
| 2   | Can Apify prospects get WhatsApp messages?                                            | **No, on any number.**                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Meta's policy allows business-initiated messages only to people who gave the business their number and opted in to messages from it. A number scraped from Google Maps meets neither condition.                                                                                                                                                                                                                                                          |
| 3   | Channel for cold promotional outreach                                                 | **Email**, from separate lookalike domains through a cold-email tool.                                                                                                                                                                                                                                                                                                                                                                                                           | India has no anti-spam statute for email, TRAI rules do not cover email, and MASTER-PLAN §3.5 already says "Marketing goes by email only".                                                                                                                                                                                                                                                                                                               |
| 4   | Keep the current WhatsApp number for inbound chats and replies to opted-in enquiries? | **Yes.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Both are opted-in uses.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 5   | Get a new WhatsApp number for cold outreach?                                          | **No.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Cold outreach is not allowed on any number (decision 2). Messaging limits and enforcement apply across the whole business portfolio, so a second number would not protect the first.                                                                                                                                                                                                                                                                     |
| 6   | New Meta developer app?                                                               | **No.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | One app serves several numbers and accounts. If a second number is ever added for another opted-in purpose, it goes in the same app, the same WhatsApp Business Account and the same business portfolio.                                                                                                                                                                                                                                                 |
| 7   | Sarvam AI calls: upload a file, or automatic?                                         | **A manager launches each campaign**, by uploading a CSV or XLSX file or by picking leads, as MASTER-PLAN §11.3 says. Recipients are website enquiries that chose "Phone call" (while the 7-day enquiry basis is valid) and existing clients. There is no automatic daily AI calling.                                                                                                                                                                                           | Website Phone-call enquiries already go to a human owner within one working day (§11.1 step 7). AI calls to real customers stay off until the A2P declaration, the Vobiz written confirmation and the lawyer check are done (§3.1).                                                                                                                                                                                                                      |
| 8   | Daily automatic lead sourcing                                                         | **Yes.** At 07:00 IST on working days, Leadbase tops up each business line from Google Maps (Apify), removes duplicates and puts prospects in the pool. At 09:30 IST it hands them to on-duty agents. People call them.                                                                                                                                                                                                                                                         | Built and tested; one screen has to be exposed first (section 4.3).                                                                                                                                                                                                                                                                                                                                                                                      |
| 9   | Who chooses industries and places?                                                    | **The owner, once per business line**: a list of search terms (industries) and a list of areas. Leadbase rotates through the areas and does not repeat an area for 90 days. Leadbase does not invent industries.                                                                                                                                                                                                                                                                | This keeps spending predictable and on target. No sourcing path in the code picks its own industries.                                                                                                                                                                                                                                                                                                                                                    |
| 10  | Which sourcing engine                                                                 | **The `maps_v1` saved searches with "Automatic refill" on.** Not the "campaign plans" engine, not the company search refill, not strict B2B.                                                                                                                                                                                                                                                                                                                                    | The others are switched off, hidden, or do not import results (section 4.4).                                                                                                                                                                                                                                                                                                                                                                             |
| 11  | How prospects are called                                                              | **Now:** Manual mode (agents call from their own phones), under management's decision of 2 Dec 2026, which is flagged for the lawyer review. **Target:** Automatic mode through Plivo with a 140-series DLT number, with recording.                                                                                                                                                                                                                                             | Automatic mode with an ordinary number is not lawful for promotional calls.                                                                                                                                                                                                                                                                                                                                                                              |
| 12  | Cold-email tool                                                                       | **Smartlead Pro ($94/month).**                                                                                                                                                                                                                                                                                                                                                                                                                                                  | API to add leads, plus signed webhooks for replies, bounces and unsubscribes. Instantly needs its $107 plan for webhooks.                                                                                                                                                                                                                                                                                                                                |
| 13  | Cold-email mailboxes                                                                  | **2 lookalike domains × 3 Google Workspace mailboxes.** Never `aeternatechlabs.com`, never the Microsoft 365 tenant, never `no-reply@`.                                                                                                                                                                                                                                                                                                                                         | Microsoft's terms forbid spam, and its limit on external recipients is shared by the whole tenant. One bad campaign could block every staff email and the CRM's system mail.                                                                                                                                                                                                                                                                             |
| 14  | Where emails come from                                                                | **Apify "Company contacts enrichment" add-on** (`scrapeContacts`) on searches for lines whose website rule allows a website.                                                                                                                                                                                                                                                                                                                                                    | $2 per 1,000 places. It reads the business's own website, so places without a website give no email.                                                                                                                                                                                                                                                                                                                                                     |
| 15  | When a prospect gets emails                                                           | **Only after their first unanswered call** (No answer, Busy or Declined), and only in a line whose website rule allows a website. The sequence stops as soon as a call connects, or when Not interested, Wrong number, Do not contact or DND blocked is saved, or when the prospect is converted. Unreachable (3 unanswered calls) does not stop it: by then email is the only route left. "Send info → Email" stays a personal email from the agent, as today (§11.5 step 12). | Calls come first. Email reaches the prospects that calls could not, and never goes to someone already talking to the team.                                                                                                                                                                                                                                                                                                                               |
| 16  | What an email unsubscribe does                                                        | **Suppresses that email address for email.** A reply such as "stop contacting us" is treated by the agent as Do not contact, which suppresses every channel (§3.2).                                                                                                                                                                                                                                                                                                             | Unsubscribe is channel-specific; a stop request is not.                                                                                                                                                                                                                                                                                                                                                                                                  |

---

## 2. Current state on 25 Dec 2026

### 2.1 Repository

- **Branch:** `main`, with uncommitted work: 35 modified files, the untracked migration folder `packages/db/prisma/migrations/20261224130000_call_type_caller_series/`, and `pg-test-work-20261223/`.
  - `pg-test-work-20261223/` holds test leftovers and must not be committed.
  - CLAUDE.md forbids working on `main`, so this work must move to a `fix/…` branch before it is committed.
- **What the uncommitted "call type caller series" work does (audit).** It does not touch AI calls.
  - Each call type gets a caller-ID series (Ordinary or 140-series), and a "Sales outreach" call type on the 140 series is added.
  - A call with a 140-series call type is treated as promotional: it needs an active **promotional** consent for the `call` channel (a new consent purpose with no basis or expiry) and uses the 140 caller ID.
  - Vobiz 140-series calls are held to 09:00–21:00 IST, including at answer time, through a new "outside provider hours" block.
  - The prospect calling window becomes the overlap of the outbound hours and the staff shift, with the old 09:00–21:00 clamp removed. With the defaults (outbound Mon–Sat 10:00–19:00, shift 09:00–17:00) that gives 10:00–17:00.
  - Each lead or prospect call gets a recording choice: Default, Record or Skip.
  - The number of unanswered calls before an email task is now a setting instead of a fixed 2.
  - Callback presets move to shared code, and converted prospects keep their "Do not record" preference.
- **Branches (audit):**
  - Local `main` is 2 commits behind `origin/main` (PRs #46 and #47, both Gemini changes).
  - Branch `docs/whatsapp-go-live` (commit `144b901`, 25 Dec 2026 00:02 IST) records the WhatsApp production go-live. It is pushed but not merged.

### 2.2 Providers

| Provider           | Where it runs                                 | State                                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Meta WhatsApp      | Production, live since 24 Dec 2026            | See below.                                                                                                                                                                                                              |
| Gemini             | Production                                    | Key loaded and knowledge v2 live on 24 Dec; AI replies in about 2 seconds.                                                                                                                                              |
| Sarvam             | Development only (all keys in `backend/.env`) | Production keys are for Phase 9. No call has ever connected (section 3.8).                                                                                                                                              |
| Vobiz              | Development                                   | Free trial: 3 concurrent calls, 1 call per second, ₹25 balance on 29 Nov. Each team call uses 2 channels, so only one call runs at a time. Caller ID `+918064264631`. The written confirmation (§3.1) is still pending. |
| Plivo              | Development keys set                          | Coded and selectable in Settings → Calls. `PLIVO_LIVE_MODE` keeps it on test numbers. Plivo KYC is pending (§2).                                                                                                        |
| 140-series number  | None                                          | `VOBIZ_CALLER_ID_140` and `PLIVO_CALLER_ID_140` are empty.                                                                                                                                                              |
| Apify              | Development keys set                          | Production keys are part of the 8A.1 after-merge setup in the §21 deferred list. The production server was not checked from here.                                                                                       |
| Website quote form | Live since 21 Dec, posting to production      | The Email-choice live test passed on 24 Dec.                                                                                                                                                                            |

Meta WhatsApp details:

- **Number and account:** +91 90713 90413, in the WhatsApp Business Account "Aeterna Tech Labs" (1160533353618640), which holds the payment method.
- **Webhooks:** an override on the number sends them to `https://leadbase-api.aeternatechlabs.com/webhooks/meta`. The app's default callback still points at the development tunnel, so template status webhooks never reach production. Use "Check status" in the CRM to sync template approval.
- **Templates:** `enquiry_whatsapp_reply` and `enquiry_follow_up` (English) were submitted on 24 Dec. Meta is reviewing both as **Marketing** (₹0.8631 each instead of ₹0.115 for Utility), and a Utility re-review request is pending. The other 18 templates are drafts.
- **Business verification:** not recorded as done. An unverified portfolio can message only 250 people a day outside an open chat window.

### 2.3 Compliance switches (Settings → Compliance)

| Switch                       | Default                                                             | Unlocks                                                        |
| ---------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| AI calls to real customers   | Off                                                                 | Sarvam calls to non-test numbers                               |
| Team calls to real customers | Off                                                                 | Dialer calls to non-test leads                                 |
| Prospect calls               | Off, and can only be turned on once the 140-series caller ID is set | Automatic-mode calls to real prospects                         |
| Manual prospect calls        | Off, admin only, audited                                            | Manual-mode calls to prospects, and the daily automatic refill |

Their current values on production were not checked from here.

---

## 3. Sarvam AI calls

### 3.1 Who AI calls are for (MASTER-PLAN §3.1, §11.3)

- Contacts who chose "Phone call" on the website form, while their enquiry basis is valid (7 days from their latest written or digital enquiry).
- Existing clients, about their own project.
- Never Apify prospects, and never promotional robocalls.
- Until the A2P declaration is confirmed in writing and the lawyer check is done, only the test numbers listed in Settings → Compliance are called.

### 3.2 How a campaign runs today

1. A manager (permission `ai_calls.manage`) opens **AI calls** and either:
   - uploads a CSV or XLSX file of up to 1,000 rows, with a phone column and optional name and language columns; or
   - selects leads from a filtered view.

   Language may be English, Hindi or Kannada; any other value silently becomes English (audit).

2. Each number is normalised to E.164 (India by default) and linked to the contact with that primary phone, and to that contact's newest open lead.
3. Every row is checked (section 3.3). Rejected rows show their reason in the validation report.
4. **Launch** (a button; nothing launches on its own):
   - creates the Sarvam campaign, which ends after 3 days;
   - sends the accepted rows with these variables: member ID, lead ID, first name, service interest, language, WhatsApp consent, and transfer allowed (always "no"; the on-start hook can change it).
5. Sarvam dials inside the outbound hours. At the start of each call, the **on-start hook** returns the name, the WhatsApp consent, and whether transfer is allowed (a transfer number is set and it is within support hours).
6. After each attempt, the **on-end webhook** (HMAC-signed, 5-minute clock window, de-duplicated by attempt ID) stores the call: status, outcome, summary, service interest, timeline, preferred time, language, transcript, start, end and duration.
7. An unanswered, busy or failed call, or a voicemail, gets **one more attempt 24 hours later**. Leadbase places it itself from a sweep that runs every minute. The sweep checks the row and the budget again first.
8. The campaign ends when no row is queued or waiting for a retry, when the manager cancels it, or when it reaches its end time.

Nothing creates AI call campaigns automatically. A website "Phone call" enquiry does not start an AI call; it goes to its human owner (§11.1 step 7).

### 3.3 Checks before every call

They are checked when the campaign is prepared, again at launch, and again before the retry. The first failing check is the reason shown. The labels are in `packages/shared/src/ai-calls.ts`; the order is in `backend/src/modules/ai-calls/rules.ts`.

| Order | Check              | Rejected when                                                                                                                                                                         |
| ----- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Invalid number     | The phone cannot be read                                                                                                                                                              |
| 2     | Duplicate          | The same number appears earlier in the file                                                                                                                                           |
| 3     | Suppressed         | The number is on the suppression list for `ai_call`                                                                                                                                   |
| 4     | Prospect           | The contact or lead came from Apify ("Scraped prospects are for manual outreach only.")                                                                                               |
| 5     | No consent         | No active `ai_call` consent whose basis has not expired                                                                                                                               |
| 6     | Outside hours      | Outside the outbound hours (Mon–Sat 10:00–19:00 IST by default). Test numbers are exempt.                                                                                             |
| 7     | Attempt limit      | 2 attempts already, or less than 24 hours since the last attempt, in this campaign                                                                                                    |
| 8     | Real customers off | "AI calls to real customers" is off and the number is not a listed test number                                                                                                        |
| —     | Budget             | At launch and at each retry, every row reserves ₹19.50, the cost of a 5-minute call: 5 × ₹3.50 plus 10 pulses × ₹0.20. The default cap of ₹500 a day allows about 25 rows per launch. |

### 3.4 What Leadbase does after each call

Outcomes come from the Sarvam agent's output variable `outcome`: `booked`, `callback`, `not_interested`, `wrong_number`, `opted_out`, `transferred`, `voicemail`. If the caller asked to stop in the transcript, the outcome becomes `opted_out`.

For a connected call:

- **Every outcome:**
  - a note on the lead with the summary and the preferred time;
  - the lead moves from New to Contacted, except for a wrong number or an empty outcome.
- **Booked, callback and transferred:** a follow-up task for the lead's owner, who is also notified.
- **Opted out:** every consent is withdrawn and the number and email are suppressed on all channels (`consent.stopAll`), with an audit entry. Open leads move to Do not contact.
- **Not interested and wrong number:** only the note.

Per call, Leadbase stores the status, duration, outcome, summary and transcript. It also stores a cost (`costMicroInr`), but nothing shows it.

### 3.5 Recordings and transcripts

- Sarvam records every connected call as a stereo WAV, with the caller on the left channel and the agent on the right. Sarvam documents no way to turn this off.
- The Leadbase switch **Settings → AI → "Store AI call recordings"** controls whether Leadbase downloads, stores and shows those recordings. Transcripts and outcomes are stored either way.
- A worker sweep runs every minute. It downloads the WAV and the transcript from Sarvam's Analytics API to R2, retrying 6 times before giving up (audit).
- Playback needs `recordings.listen`, and every play or download is written to the audit log.
- The nightly job at 02:30 IST deletes recordings after the retention period (default 90 days, Settings → Calls) unless they are marked Keep. Transcripts and uploaded call lists have no retention.
- Turning the switch off hides existing recordings but keeps the files in R2. Turning it on later does not fetch older calls.
- Sarvam keeps call data indefinitely until a retention period is set in its dashboard (minimum 1 day). **Set it to 90 days** to match Leadbase.

### 3.6 What the CRM shows, and what is missing

| Where              | Shows                                                                                                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI calls page      | "Sarvam is not connected" warning, today's spend against the cap, the campaign list (accepted rows, calls, creator), and each campaign's rows with status, attempts and result. Refreshes every 10 seconds while running. |
| Calls & recordings | Every AI and team call. Filters: channel, outcome, campaign, duration, recorded, language, transcript text. Built-in views "Failed AI calls" and "Calls over 5 minutes". CSV export.                                      |
| Lead page          | AI calls with outcome, time, duration, summary, preferred time, player and transcript                                                                                                                                     |

**Missing:**

- No totals for a campaign: rows reached, connected, no answer, busy, failed, total connected minutes, average minutes, cost, or outcome counts.
- The campaign page does not show call durations.
- The CSV export has no campaign or cost column.
- The contact page has no AI calls panel.
- Minutes per speaker inside a call: Sarvam reports only the whole call's duration, and transcript turns have no timestamps.

So the question "who answered, and for how many minutes" is answered per call (the contact, connected or not, and the call duration). Campaign totals have to be built (section 8, item S7).

### 3.7 Environment and settings for AI calls

**Environment** (`backend/.env`; `/opt/leadbase/.env` in Phase 9). The integration stays off unless all ten Sarvam variables are set:

- `SARVAM_API_KEY`
- `SARVAM_ORG_ID`
- `SARVAM_WORKSPACE_ID`
- `SARVAM_APP_ID`
- `SARVAM_APP_VERSION`
- `SARVAM_CONNECTION_ID`
- `SARVAM_AGENT_NUMBER`
- `SARVAM_WEBHOOK_TOKEN`
- `SARVAM_WEBHOOK_ID`
- `SARVAM_WEBHOOK_SECRET`

MASTER-PLAN §18 lists only 5 of them. Two other dependencies:

- The R2 variables. Without R2, files go to an in-memory store that the API and the worker do not share, and everything is lost on restart.
- `SARVAM_TTS_API_KEY` is separate: it builds the recording notice audio for the team dialer.

**Settings:**

| Setting                                        | Where                                                       | Default                                                   |
| ---------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| AI calls to real customers                     | Settings → Compliance (`compliance.manage`, recent sign-in) | Off                                                       |
| Test numbers (up to 20)                        | Settings → Compliance                                       | Empty                                                     |
| Enquiry basis length, application basis length | Settings → Compliance                                       | 7 days, 3 months                                          |
| Outbound hours, support hours, holidays        | Settings → Hours                                            | Mon–Sat 10:00–19:00 outbound; Mon–Sun 09:30–22:00 support |
| Store AI call recordings                       | Settings → AI (`recording_policy.manage`, recent sign-in)   | On (`backend/src/modules/settings/schema.ts:227`)         |
| Transfer number                                | Settings → AI                                               | Empty                                                     |
| Sarvam daily cap                               | Settings → AI                                               | ₹500                                                      |
| Recording retention                            | Settings → Calls                                            | 90 days                                                   |
| Maximum attempts, hours between attempts       | Not editable in the UI                                      | 2, 24                                                     |

**In the Sarvam dashboard** (MASTER-PLAN §20 Phase 4 input 5):

- the agent prompt and script;
- the output variables;
- the on-start and on-end hooks with the token;
- the transfer destination;
- the 5-minute limit;
- the voice and language switching;
- the rented number.

### 3.8 The blocker: no call has ever connected

- Every outbound call rings 2–4 seconds and ends as `no_answer`. This happens with Leadbase campaigns and with Sarvam's own dashboard test. The attempt IDs are `01a226e4-68c8-77fc-a39c-8f4b3000b1a7` and `01a226e9-0a45-72e5-8b71-bda8d685e1b0`, raised with Sarvam support by the owner.
- Sarvam's webhook gives no reason for `no_answer`, because `failure_reason` is null on unanswered calls.
- Sarvam's Analytics "List attempts" returns `provider_identifier` (the carrier's call ID) and `ended_by`. Ask Sarvam support for the carrier's hangup cause on those IDs.
- Vobiz documents an average ring under 5 seconds as "a classic spam-flag fingerprint": the callee's network or spam filter rejects or drops the call. The relevant Vobiz hangup codes are 3020 Rejected, 3040 Forbidden and 3130 Spam block.
- Sarvam's status page recorded carrier issues on Vobiz numbers starting 79 and 80 (12 Aug 2026), and outbound failures on 8071584xxx numbers, which were replaced (24 Aug 2026).
- Likely causes, unconfirmed:
  - the number is flagged or blocked by the carrier;
  - A2P traffic is filtered because the number was not declared;
  - the number itself is faulty.

  Ask Sarvam to replace the number if the hangup cause points to it.

- Until this is fixed, no AI call can be tested end to end. The Phase 4 done check is still pending.

### 3.9 AI call bugs and gaps (found in the code)

P1 means fix before "AI calls to real customers" is turned on; P2 means fix soon after.

| ID  | Priority | Problem                                                                                                                                                                                                                                                                     | Where                                                              | Fix                                                                                                                                                                                                    |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | P1       | **A "stop calling" request can be lost.** `stopAll` runs after the transaction. If it fails, the job retries, finds the call already stored and returns early, so the stop never runs.                                                                                      | `backend/src/modules/ai-calls/service.ts:703-788`                  | Suppress inside the same transaction, or on retry re-run the stop when the stored call is `opted_out` and the contact is not suppressed. Test: make `stopAll` fail once, and the retry must suppress.  |
| S2  | P1       | **A retry outside the calling hours is marked failed.** 24 hours after a Saturday call is Sunday, so the check returns outside hours and the row fails for good. Campaigns launched on a Saturday never get a second attempt, and nor does a retry that falls on a holiday. | `service.ts:853-857`, `rules.ts:191-200`                           | Move the retry to the next allowed slot (outbound day, hours, not a holiday) at least 24 hours later, and only fail it if that is after the campaign end.                                              |
| S3  | P1       | **Queued rows cannot be stopped after a STOP.** Once a row is sent to Sarvam, a later STOP on WhatsApp or in the CRM cannot remove it. A launch late in the day leaves rows queued until the next morning.                                                                  | `service.ts` (dial)                                                | Add every suppressed number to Sarvam's org-wide DND list through its API, and remove it when a suppression is lifted.                                                                                 |
| S4  | P1       | **Existing clients cannot be called.** The code needs an `ai_call` consent, but §3.1(b) allows AI calls to existing clients about their own project.                                                                                                                        | `service.ts:178-190`                                               | Accept contacts marked Existing client with an active relationship basis.                                                                                                                              |
| S5  | P1       | **Rows Sarvam rejects stay "Queued" forever**, and so do rows still queued when the campaign ends (it is already on the §21 deferred list).                                                                                                                                 | `service.ts` (dial; `sweepRetries` end of campaign, line 871)      | Read Sarvam's stream response and its attempts, mark rejected rows with the reason, and mark rows never dialled as "Not dialled" at the campaign end.                                                  |
| S6  | P1       | **Two launches can overspend.** The ₹19.50 reservation per row is not written to the ledger, so two launches in the same minute both pass the cap.                                                                                                                          | `service.ts` (`assertBudget`)                                      | Write the reservation as a hold in `budget_ledger`, under a lock, and settle it from the webhook.                                                                                                      |
| S7  | P1       | **No campaign totals and no cost.**                                                                                                                                                                                                                                         | AI calls page, `frontend/src/app/(app)/ai-calls/ai-calls-view.tsx` | Add a campaign summary (rows, attempted, connected, no answer, busy, failed, total and average connected minutes, outcome counts, cost) and a duration column. Add campaign and cost to the Calls CSV. |
| S8  | P2       | **The campaign table shows the first attempt's result**, not the latest. Calls are sorted newest first and `new Map()` keeps the last entry, so it keeps the oldest call.                                                                                                   | `ai-calls-view.tsx:179`                                            | Keep the first call per member.                                                                                                                                                                        |
| S9  | P2       | **A campaign prepared outside the hours rejects every real row**, and launch does not check them again.                                                                                                                                                                     | `rules.ts:53`                                                      | Check hours at launch, not when preparing.                                                                                                                                                             |
| S10 | P2       | **The same number can be in two running campaigns** on the same day: the attempt check is per campaign only.                                                                                                                                                                | `service.ts:205-209`                                               | Reject a number that is queued or waiting in another running campaign, or had an AI call in the last 24 hours.                                                                                         |
| S11 | P2       | **Voicemail counts as connected.** It adds a note, moves the lead to Contacted and records a cost.                                                                                                                                                                          | `rules.ts:181-187`, `applyOutcome`                                 | Keep the retry, but do not move the lead or add a "spoke" note for voicemail.                                                                                                                          |
| S12 | P2       | **Recording downloads stop for good after 6 tries** (about 7 minutes), with no retry button and no "failed" state on the lead page (audit).                                                                                                                                 | recording sweep                                                    | Back off over hours and add a "Fetch again" action.                                                                                                                                                    |
| S13 | P2       | **The transfer number in Leadbase never reaches Sarvam.** The real destination is set in the Sarvam agent.                                                                                                                                                                  | on-start hook                                                      | Label the field "Transfer during support hours", with a note that the number is set in the Sarvam agent.                                                                                               |
| S14 | P2       | **Unsupported languages silently become English.**                                                                                                                                                                                                                          | `call-list.ts`                                                     | Show a warning on the row.                                                                                                                                                                             |
| S15 | P2       | **Non-Indian numbers are not rejected.**                                                                                                                                                                                                                                    | `rules.ts`                                                         | Reject numbers outside +91 with a reason.                                                                                                                                                              |
| S16 | P2       | **Launch runs every row check inside one HTTP request**, which can time out behind Cloudflare for 1,000 rows (audit).                                                                                                                                                       | `service.ts` (launch)                                              | Run the checks and the send in a pg-boss job and show progress.                                                                                                                                        |
| S17 | P2       | **Sarvam webhook events stuck as "received" are never processed again** if the queue send fails (audit).                                                                                                                                                                    | `backend/src/webhooks/sarvam.ts`                                   | Add a re-drive sweep for old "received" Sarvam events.                                                                                                                                                 |
| S18 | P2       | **Cancelling marks rows that were never dialled as "done".** A failed campaign cannot be cancelled from the UI.                                                                                                                                                             | `service.ts`, AI calls page                                        | Mark them "Not dialled", and allow Cancel on failed campaigns.                                                                                                                                         |
| S19 | P2       | **The contact page has no AI calls panel.** Calls with no open lead only appear in Calls & recordings.                                                                                                                                                                      | contact page                                                       | Add the panel.                                                                                                                                                                                         |
| S20 | P2       | **MASTER-PLAN §18 lists 5 of the 10 Sarvam variables.**                                                                                                                                                                                                                     | `docs/MASTER-PLAN.md`                                              | Update the list.                                                                                                                                                                                       |

### 3.10 Sarvam platform facts (docs.sarvam.ai, checked 25 Dec 2026)

- **Outbound:**
  - campaigns through `POST https://apps.sarvam.ai/api/scheduling/v1/orgs/{org}/workspaces/{ws}/campaigns`, with cohorts streamed as JSON (up to 1,000 per request) or uploaded as CSV;
  - single calls through the instant-outbound API, which never retries.
- **Campaign controls:** schedule, calling window, weekdays and time zone. Retries can be set from 0 to 20 per campaign, but Leadbase does its own retry. Campaigns can run up to 400 days.
- **Org-wide DND list** with an API: suppresses numbers across all campaigns. Used by fix S3.
- **Pay-as-you-go limits:** 4 concurrent calls and 20 call starts per minute. Ringing does not use a concurrency slot.
- **Campaign webhook fields:** `connectivity_status` (connected / busy / no_answer / failed), `failure_reason`, `duration` (seconds, null if not connected), `interaction_id`, start and end times, variables, extracted outputs, and the transcript. Failed deliveries are retried up to 200 times.
- **Pricing** (excluding GST, only connected calls charged):

  | Item            | Price                                                                                                                         |
  | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
  | Agent           | ₹3.50 a minute on pay-as-you-go, billed per started minute                                                                    |
  | Telephony       | ₹0.20 per 30 seconds                                                                                                          |
  | Call forwarding | ₹0.40 per 30 seconds                                                                                                          |
  | 11/79/80 number | ₹59 per 30 days. It is released with no grace period if credit is short on the renewal date, so keep at least ₹500 of credit. |

- **Bring your own telephony:** Exotel, Twilio, Smartflo, Pulse, Intalk, Vobiz, Plivo or custom SIP. Sarvam has no documentation on 140-series numbers, DLT or A2P declaration.
- **Responsibility:** Sarvam's terms (v2.0, 29 Jul 2026) make the customer solely responsible for TCCCPR, DND and consent.

### 3.11 Why AI calls cannot go to Apify prospects (TRAI, checked on trai.gov.in)

- **TCCCPR Third Amendment (No. 05 of 2026, 18 Sep 2026):**
  - An "A2P call" is a call started by software "without direct human dialling", including "pre-recorded/artificial voice".
  - The sender must declare A2P use and its caller-ID ranges to the operator in advance, and the operator records this on DLT. **Undeclared A2P calls are UCC.**
  - New triggers: 3 complaints plus a caller ID flagged by operator AI within 10 days, or 5 or more of a sender's caller IDs flagged within 10 days.
  - Effective dates: 30, 60 and 90 days after publication. The A2P rule is in force now, and the 3-complaint trigger is in force by 28 Dec 2026 at the latest.
- **Second Amendment (12 Feb 2025):**
  - Complaints from 5 people within 10 days bar all of the sender's telecom resources for 15 days.
  - A second violation means disconnection for 1 year at every operator, and blacklisting.
- **Promotional calls** need a 140-series number through DLT (PR 91/2026), and may go only to people who have not blocked that category on DND or who gave explicit consent. Default allowed hours are 10:00–21:00.
- **Who counts as an unregistered sender:** a business that makes sales calls from an ordinary 10-digit or landline number. This covers people dialling, not only software.
- **Business numbers are covered:** "subscriber" includes a legal entity. The A2P definition's words "individual telecom subscriber" are ambiguous for company-owned numbers.
- **1600 and 1601 series:** not available to Aeterna. 1600 is for banking, insurance and finance regulators and government. 1601 is for listed sectors with ₹500 crore turnover and existing customers only, and promotional calls are banned on it.
- **Enquiry basis:** calls are allowed for 7 days after a customer's own written or digital enquiry, with proof kept. That is what Leadbase's enquiry basis implements.
- **Consent register:** whether TRAI's Digital Consent Acquisition (DCA) and consent register are open to non-banking senders could not be confirmed. Keep it on the lawyer list.

---

## 4. Daily Apify lead sourcing and prospect calling

### 4.1 What "fully automatic" means here

- **The owner sets up once per business line:** the search terms (industries), optional Google categories, the list of areas, and the line's website rule. This is MASTER-PLAN Phase 8A input 2.
- **Leadbase then does this every working day with nobody involved:**
  - tops up each line's pool from Google Maps;
  - removes duplicates;
  - hands prospects to on-duty agents.
- **People** call the prospects and save outcomes. Managers watch Team performance.

### 4.2 How the daily run works (code)

The worker job `sourcing.tick` runs every minute (`backend/src/lib/queue.ts:42`, `backend/src/services.ts:227`) and calls `tick` (`backend/src/modules/sourcing/service.ts:7790-7827`).

**1. Morning refill** (`refill`, `service.ts:7515-7590`). It runs once a day at the scheduled-search time (default 07:00 IST), on working days only: the outbound days, excluding holidays.

- **When it runs:** only while "Prospect calls" or "Manual prospect calls" is on, and the Apify token and webhook URL are set (`7517`).
- **How many prospects each line needs:** for every active, unpaused lead-generation agent and team lead, on duty or not, add their daily limit ÷ their number of lines × the days of supply (default 2) (`7519-7538`).
- **When a line is skipped:**
  - a run is already starting, running or importing (`7544-7550`); or
  - its pool already holds enough prospects with a phone that match the line's website rule (`7552-7561`).
- **Choosing the search and area:** otherwise it takes the line's `maps_v1` saved searches with Automatic refill on, oldest first (`7562-7571`). It uses the first search that has an area available: not searched in the last 12 hours and outside the 90-day cooldown. It starts one run (`7573-7585`).
- **Run size:** places per search term = "places to search for, per run" ÷ number of terms, capped by the maximum per term. The total is trimmed so the estimate plus Apify's $0.007 start fee fits under 95% of the per-run cap (audit). Apify's `maxTotalChargeUsd` is set to the per-run cap. Apify refuses a cap below $0.50 for this actor.
- **Budget:** spending is the higher of Leadbase's ledger for the month and Apify's real usage (`GET /v2/users/me/limits`) plus the caps held by runs in progress, checked under a lock. If Apify cannot be reached, the ledger is used. No run starts if it could pass the monthly budget. Admins get alerts at 80% and 100%.
- **Nothing to run:** if a line has no area left or the budget is used up, admins and team leads get an in-app alert (`7586-7588`).
- **Further runs:** when a scheduled run finishes, the refill is checked again (audit). A short pool can therefore get more than one run on the same morning, until its areas or the budget run out.

**2. Results.** Apify calls back at `{API_URL}/webhooks/apify/{APIFY_WEBHOOK_SECRET}`. The body is never trusted: the worker fetches the run and its dataset with `APIFY_TOKEN`. A poller also checks running runs every few seconds, so a lost webhook is recovered (audit).

**3. Import** (`importPlaces`): duplicates and filters as in section 4.5. Scheduled runs skip the review page and put new prospects straight into the pool. A manual "Run now" waits for review instead.

**4. Hand-out** at the distribution time (default 09:30 IST), on working days only (`7820-7825`):

- `recycle` first: prospects with no activity for 7 days and no open task go back to the pool.
- `distribute` runs next, **but only if "Automatic assignment" is on**. Each on-duty, unpaused lead-generation agent is topped up to their daily limit (20; team lead 10):
  - prospects come from the agent's lines, with the limit split evenly across them;
  - untouched prospects the agent already holds count toward the limit;
  - recycled prospects go first and never to their previous owner, then the rest round-robin.
- Switching on duty later tops the agent up at once. "Get more" lets an agent pull up to 20 more a day.

### 4.3 The blocker: no screen creates refill searches

- The refill only uses `maps_v1` saved searches with Automatic refill on. Two things are hidden because `advancedSourcingEnabled` is hard-coded to `false` (`frontend/src/lib/sourcing-mode.ts:2`, `frontend/src/app/(app)/sourcing/searches/searches-view.tsx:769-805`):
  - the dialog that creates these searches (`SearchDialog`, with an "Automatic refill" checkbox that defaults to on);
  - the list of saved searches.
- The visible form is the company search (`CompanySearchForm`, kind `company_v2`). It runs once and never repeats:
  - Its own refill needs the Settings switches "Allow Google Maps searches" and "Automatic refill".
  - The search must also ask for a refill (`refillBelow`) or for automatic assignment, and the form never sets either (`service.ts:2035`, `7642`).
- **Result:** unless production already has saved searches with Automatic refill from before the UI change, the morning refill finds nothing to run. Production was not checked from here.
  - **To check:** in Lead sourcing → Searches → Run history, look for runs started by the schedule.
- **Fix A1** (section 8): show the saved-search list and dialog in the normal UI, as "Daily refill searches".

### 4.4 The sourcing engines in the code, and which to use

| Engine                                   | Where                                                       | Use?                      | Why                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maps_v1` saved searches with the refill | `service.ts` `refill`, `importPlaces`                       | **Yes**, the daily engine | Built, tested on development data, budget-safe. Only the screen is hidden (4.3).                                                                                                                                                                                                                                                                                                                                 |
| `company_v2` company search              | `CompanySearchForm`, `unifiedSchedules` (`service.ts:7611`) | One-off searches only     | Its refill never triggers from the UI, and it does not rotate areas.                                                                                                                                                                                                                                                                                                                                             |
| Unified campaign plans                   | `backend/src/modules/sourcing/unified/campaigns.ts`         | **No**                    | Its switch `sourcing.unified.campaigns` is off by default, and the worker never calls its tick (`backend/src/worker.ts`). Its dispatch creates no `SourcingRun`, so Apify results are never imported (audit). With no saved-search history it blocks as "insufficient history". `docs/LEADBASE-IMPLEMENTATION-RECORD.md` says it never ran on real data, and the handover says to keep automatic purchasing off. |
| Strict B2B (v1) campaigns                | `strict.ts`, `campaigns.ts`                                 | No                        | Hidden. Needs the B2B policy, automation and provider approval.                                                                                                                                                                                                                                                                                                                                                  |
| CSV/XLSX prospect upload                 | `upload.ts`                                                 | No, keep hidden           | Uploaded lists would become callable prospects, but purchased lists must stay blocked as cold leads (§3.1).                                                                                                                                                                                                                                                                                                      |

### 4.5 Duplicates and filters at import

- **Within the business line:** a place is checked against every prospect in that line at any status, including closed, converted and discarded. It matches on:
  - Google place ID;
  - E.164 phone;
  - the business's own website domain.

  Shared hosts give no domain: facebook.com, m.facebook.com, instagram.com, wa.me, api.whatsapp.com, linktr.ee, justdial.com, sites.google.com, g.page and business.site.

- **Against CRM contacts in any line:** a matching phone or company website domain means the place is skipped as "existing contact". Current customers are never sourced again.
- **Suppressed phones** are stored closed as "Do not contact", so they never come back.
- **Closed places** are dropped.
- **Places with no phone** are skipped and listed on the run's results. They are not stored, so a later run over the same area pays for them again; the 90-day cooldown limits this.
- **The line's website rule** is checked at import: Tech Labs services is "without a website", and every other line is "any".
- **Not caught:** the same business with a different phone and no website of its own. Names are not compared.
- **A business in two lines** can be a prospect in both; its page shows "Also a prospect in …". The phone-level rules then apply across lines:
  - Do not contact and the attempt limit cover every line.
  - Wrong number and DND blocked close the prospect in every line.
  - At most one connected call per phone per IST day across lines.
- **Phone type** (mobile, landline, toll-free) is stored. Landlines are imported and handed out, and the prospect list can filter by type.

### 4.6 What each prospect record holds

- Name, category and up to 10 categories.
- Phone: raw, E.164 and type.
- Website and domain.
- Address, city, state, area and pincode.
- Rating, review count, Google Maps URL and place ID.

There is **no email**: the table has no column for it, and the Apify input turns contact scraping off. Nothing checks whether a number is on WhatsApp.

### 4.7 Calling prospects: Manual and Automatic modes

**Manual mode** (the default, and what every agent uses on production today):

- The agent taps **Call**. On a phone it opens the dialler (`tel:`). On a laptop it shows the number with a Copy button.
- The tap records an attempt, which must get an outcome within 2 hours, or the agent marks it "Didn't call".
- The outcome moves the prospect on exactly as a dialer call does.
- Needs "Manual prospect calls" on.

**Automatic mode:**

- Leadbase rings the agent's mobile first, then the prospect, through Vobiz (the default) or Plivo (selectable in Settings → Calls).
- The mode is greyed out with "Automatic calling isn't set up on this server" until the provider keys and `WEBHOOK_BASE_URL` are set.
- Real prospects also need the 140-series caller ID saved in Settings → Lead sourcing and "Prospect calls" on.
- Plivo in test mode (`PLIVO_LIVE_MODE`) calls only test numbers.
- Vobiz 140-series numbers:
  - work 09:00–21:00 IST only;
  - have no DND bypass;
  - are outbound only;
  - need 30 channels at least and a 12-month lock-in.

**Checks in both modes:**

- The number is not suppressed.
- The call is inside the prospect calling hours: the overlap of the outbound hours and the staff shift, 10:00–17:00 IST with the defaults.
- The attempt limit holds: after 3 unanswered attempts the prospect closes as Unreachable.
- Only the prospect's owner can call.
- At most one connected call per phone per IST day across business lines.

**Is it lawful?**

- Manual calls from agents' own numbers run on management's decision of 2 Dec 2026, which is flagged for the Phase 9 lawyer review.
- TRAI treats a sales call from an unregistered ordinary number as UCC whether a person or software dials it (section 3.11).
- The compliant end state:
  - Plivo with a 140-series number through Tata DLT;
  - "Prospect calls" on, and Automatic mode with recording;
  - calls only to numbers not blocked on DND for that category.

### 4.8 What is recorded for each prospect call

|                  | Manual mode                                                                                        | Automatic mode                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Connected or not | From the outcome the agent saves: anything except No answer, Busy and Declined counts as connected | From the provider: answered or not                                                                                             |
| Talk time        | None (shown as "Not tracked")                                                                      | From answer to hang-up                                                                                                         |
| Recording        | None (labelled "Manual, not recorded")                                                             | Follows the call type's rule. "Do not record" on the contact always wins, and the recording notice plays when recording is on. |
| Where it shows   | Calls & recordings (with the Manual label), the prospect page, and Team performance counts         | Calls & recordings with duration and player, and the prospect page with duration                                               |

- **Team performance** shows Calls and Connected only.
- The backend also calculates talk time, average talk time, recorded calls and Manual calls, but no page shows them. `talkTime` appears only in `frontend/src/lib/sourcing-api.ts` and `unified-api.ts`. This is fix A3.

### 4.9 Settings to switch on for daily sourcing

| Where                                   | Setting                                                                                                           | Default                                            | Set to                                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Server `/opt/leadbase/.env`             | `APIFY_TOKEN`, `APIFY_WEBHOOK_SECRET` (generated with a CSPRNG), `API_URL`                                        | Not checked from here                              | Set                                                                                                                                     |
| Settings → Compliance                   | Manual prospect calls                                                                                             | Off                                                | **On**: management's decision of 2 Dec 2026, needed for the refill                                                                      |
| Settings → Compliance                   | Prospect calls                                                                                                    | Off                                                | On only when the 140-series number is live                                                                                              |
| Settings → Lead sourcing                | Automatic assignment                                                                                              | Off                                                | **On**: without it prospects stay in the pool                                                                                           |
| Settings → Lead sourcing                | Scheduled-search time; distribution time                                                                          | 07:00; 09:30 IST                                   | Keep                                                                                                                                    |
| Settings → Lead sourcing                | Days of prospects to keep ready; days before an area is searched again                                            | 2; 90                                              | Keep                                                                                                                                    |
| Settings → Lead sourcing                | Price per 1,000 places; per-run cap; monthly Apify budget                                                         | $4; $1; $5                                         | Price to match the Apify plan ($4 free, $3 Starter); cap $1; budget by the formula in section 11.1 ($6 per person, so $30 for 5 agents) |
| Settings → Lead sourcing                | Daily limit per agent; team lead limit; Get more maximum; days before recycling; unanswered attempts before close | 20; 10; 20; 7; 3                                   | Keep                                                                                                                                    |
| Settings → Lead sourcing                | Default call mode; "Allow manual calls when automatic calling is unavailable"                                     | Manual; On                                         | Keep until the 140-series number is live                                                                                                |
| Settings → Lead sourcing                | "Allow Google Maps searches" and "Automatic refill"                                                               | Off                                                | These control only the one-off company search (`company_v2`), not the daily refill. Leave "Automatic refill" off.                       |
| Settings → Business lines               | Lines, stages, website rule                                                                                       | Tech Labs services: without a website; others: any | Check                                                                                                                                   |
| Settings → Hours                        | Outbound days and hours, holidays, staff shift                                                                    | Mon–Sat 10:00–19:00; shift 09:00–17:00             | **Add the 2027 holidays**                                                                                                               |
| Settings → Users                        | Each agent's role (Lead gen agent or Lead gen team lead), team, business lines, mobile and On duty                | —                                                  | Set for every agent                                                                                                                     |
| Apify console                           | Monthly usage limit on the account                                                                                | Not set                                            | Match the Leadbase budget                                                                                                               |
| Lead sourcing → Searches (after fix A1) | One "Daily refill search" per business line, with Automatic refill on, its search terms and its list of areas     | —                                                  | Create                                                                                                                                  |

### 4.10 Sourcing bugs and gaps

| ID  | Priority | Problem                                                                                                                                                                                                                                                                                                                    | Where                                                              | Fix                                                                                                                                         |
| --- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | P1       | **No screen creates daily refill searches** (section 4.3).                                                                                                                                                                                                                                                                 | `frontend/src/lib/sourcing-mode.ts:2`, `searches-view.tsx:769-805` | Show the `maps_v1` saved-search list and dialog in the normal UI, as "Daily refill searches". Keep upload, schedules and strict B2B hidden. |
| A2  | P1       | **Stuck runs block a line for good** (audit). A run left in `starting` with no Apify run ID is never recovered. A `maps_v1` run that crashes during import stays in `importing`; the 10-minute reset covers only company search runs. Both stop that line's refill (`service.ts:7544-7550`) and keep holding their budget. | `service.ts` poller and import                                     | After 10 minutes, mark such runs failed, release the held budget and alert admins.                                                          |
| A3  | P2       | **Talk time is not shown.**                                                                                                                                                                                                                                                                                                | Team performance view                                              | Show talk time, average talk time, recorded calls and Manual calls (the backend already calculates them).                                   |
| A4  | P2       | **One failed search stops the line's refill.** `break` runs after the try/catch, so the other searches are never tried, and the alert wrongly says no area is left.                                                                                                                                                        | `service.ts:7573-7586`                                             | Try the next search on any error except budget.                                                                                             |
| A5  | P2       | **Any "conflict" error is reported as "budget used up".**                                                                                                                                                                                                                                                                  | `service.ts:7581`                                                  | Check the specific budget error.                                                                                                            |
| A6  | P2       | **The default monthly Apify budget ($5) allows about 5–15 runs a month**, too few for daily runs.                                                                                                                                                                                                                          | Settings → Lead sourcing                                           | The owner sets it by the formula in section 11.1.                                                                                           |
| A7  | P2       | **Turning on a compliance switch starts a refill at once**, even on a holiday or at night (audit).                                                                                                                                                                                                                         | refill trigger                                                     | Run it only inside a working day.                                                                                                           |
| A8  | Note     | The refill sizes each line from all agents, on duty or not, but hands prospects only to on-duty agents. If nobody is on duty, the pool fills to its target and waits.                                                                                                                                                      | —                                                                  | Expected behaviour.                                                                                                                         |
| A9  | Note     | Places without a phone are not stored, so searching the same area again pays for them again.                                                                                                                                                                                                                               | —                                                                  | The 90-day cooldown limits this.                                                                                                            |
| A10 | Note     | The 8A production done check after the merge is still pending (§21 deferred list).                                                                                                                                                                                                                                         | —                                                                  | Owner checks after the A-fixes are deployed.                                                                                                |

---

## 5. WhatsApp

### 5.1 How it works today (code)

One number, +91 90713 90413, does two jobs. Both go only to people who opted in.

1. **Inbound chats.** Anyone who messages the number gets the AI receptionist (Gemini). It replies in their language and hands over to a person when needed (§11.2). Each message opens or extends a 24-hour window.
2. **Website enquiries that chose WhatsApp** (§11.1 step 6):
   - `enquiry_whatsapp_reply` goes at once.
   - If there is no reply, one `enquiry_follow_up` goes 24 hours later.
   - Checks before each: not suppressed, an active WhatsApp consent, the template approved, the budget not used up, and no automatic reply to this number in the last 24 hours.
   - If a check fails, nothing is sent and the owner gets a task.

Other facts:

- **Manual sends:** from the Inbox, a person can send an approved template to a contact with an active WhatsApp consent or an open window. Free text is allowed only inside the window.
- **No bulk sends:** there are no bulk sends and no WhatsApp campaigns. The `whatsapp_template` campaign kind exists only as a schema comment.
- **Prospects:** they are not contacts, and no sourcing code calls the WhatsApp service.
- **STOP keywords** (STOP, UNSUBSCRIBE, बंद करो, रोको, ನಿಲ್ಲಿಸಿ):
  - withdraw every consent;
  - suppress the phone and email on all channels;
  - move open leads to Do not contact;
  - close the conversation and send a confirmation.

  There are no Tamil or Telugu keywords, although templates exist in both languages.

- **Budget:** the Meta cap of ₹100 a day blocks automatic sends only; human sends continue (§4.1). The cost is booked at ₹0.8631 for Marketing templates and ₹0.115 for others.
- **Meta signals:**
  - Handled: status (sent, delivered, read, failed), template status and template category.
  - Special handling only for error 131026 ("not on WhatsApp"), which creates an owner task.
  - Not handled: quality ratings, account restrictions and messaging-limit events. They are stored and ignored.
- **One number only:** the code supports exactly one number and one WhatsApp Business Account.
  - The environment variables are single values.
  - Conversations are keyed only by the customer's number (`Conversation.e164 @unique`).
  - Templates are unique on (name, language).
  - Inbound webhooks are not checked against `metadata.phone_number_id`. A webhook for any other number is processed as if it were for the configured one.

### 5.2 Decisions

1. **No WhatsApp to Apify prospects, on any number.**
2. **Keep the one number for both current uses.**
3. **No new Meta app.**
4. **No second "cold outreach" number.**
5. **If a second number is ever needed for another opted-in purpose,** for example a separate study-abroad line:
   - It goes in the same Meta app, the same WhatsApp Business Account and the same business portfolio.
   - Its display name must be approved.
   - Leadbase must first route webhooks and sends by phone number ID (fix W4).
6. **A prospect reaches WhatsApp only by messaging us first:** the "Chat on WhatsApp" link in the cold email, the website button, or a Click-to-WhatsApp ad. After their 24-hour window closes, a template may go to them only once they have asked in writing for WhatsApp updates. That written request is stored as their WhatsApp consent, with the message as evidence.
7. **A verbal "yes" on a call is never recorded as WhatsApp consent.** There is no proof, and §3.1 already says verbal agreement never renews a basis.

### 5.3 Meta rules (official sources, checked 25 Dec 2026)

- **Opt-in rule.** The WhatsApp Business Messaging Policy (business.whatsapp.com/policy) says: "You may only contact people on WhatsApp if: (a) they have given you their mobile phone number or username; and (b) you have received opt-in permission from the recipient confirming that they wish to receive subsequent messages or calls from you."
- **What counts as opt-in** ("Get opt-in for WhatsApp" developer page):
  - It must clearly say the person is opting in to communication from the business, and must name the business.
  - It may be general and need not mention WhatsApp, as long as local law is followed.
  - Example methods: SMS, a website, a phone IVR flow, and in person or on paper.
- **Scraped numbers.** They fail both (a) and (b). The Help Center also says not to use data "obtained from illicit sources to message users on WhatsApp".
- **Enforcement** ("Policy and spam enforcement" page), in order:
  1. a warning;
  2. a 1- or 3-day block on templates and on adding numbers;
  3. a 5-, 7- or 30-day block on all messages;
  4. an account lock, removed only on appeal;
  5. permanent removal.

  Excessive negative feedback alone can lead to limits or removal. Not every spam violation can be appealed.

- **Evasion.** Meta's Account Integrity standard (Transparency Center, 28 May 2026) allows restricting assets "created or repurposed to evade a previous account or entity removal" and "otherwise used to evade our enforcement actions". A second portfolio or number used to absorb bans is evasion.
- **Messaging limits are set per business portfolio** and shared by all its numbers, since 7 Oct 2025. One number can use the whole portfolio's limit.
  - **Tiers:** a new portfolio starts at 250 unique recipients per rolling 24 hours, outside open windows.
  - **To reach 2,000:** verify the business, or deliver 2,000 high-quality templates to unique users within 30 days.
  - **Beyond 2,000:** 10,000, 100,000 and unlimited follow automatically, based on quality and on using half the current limit in the last 7 days.
- **Phone numbers per portfolio:** 2 at first. The cap rises to 20 after business verification or after reaching the 2,000 limit.
- **One app serves many accounts and numbers.**
  - An app has one webhook endpoint.
  - A different callback can be set for a WhatsApp Business Account (`POST /<WABA_ID>/subscribed_apps` with `override_callback_uri`) or for a single number. Production uses a number-level override today.
  - Template status events belong to the account, not the number, so they still go to the app's default callback, which is the development tunnel.
  - Fix: set an account-level override to production for account 1160533353618640. Until then, use "Check status" in the CRM.
- **Account model change:**
  - From 23 Sep 2026, each number sits in its own "WhatsApp account" (WAAC), and the old WhatsApp Business Account becomes a "Messaging account" holding templates and billing. Existing IDs keep working.
  - Phase 2 (first half of 2027) adds new endpoints.
  - Phase 3 (first half of 2028): APIs that take a phone number ID must use the WAAC ID instead. This work belongs in 2027.
- **Usernames and BSUIDs.**
  - Webhooks have carried a business-scoped user ID (BSUID, field `user_id`) since April 2026, and sending to a BSUID has been possible since July 2026.
  - When a user adopts a username, `wa_id` and `from` (their phone number) are left out of webhooks. The exceptions: the business number messaged them or heard from them within 30 days, or they are in the contact book.
  - Leadbase reads only `m.from` and `wa_id` (`backend/src/modules/whatsapp/service.ts:507`, `774`). Such messages would break. Fix W1.

### 5.4 WhatsApp prices and delivery limits (India, Meta rate card from 1 Oct 2026)

| Message                                                                                                                                                            | Price per delivered message                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Marketing template                                                                                                                                                 | ₹0.8631                                      |
| Utility template                                                                                                                                                   | ₹0.1150 (free inside an open 24-hour window) |
| Authentication template                                                                                                                                            | ₹0.1150                                      |
| Free-form reply inside the 24-hour window                                                                                                                          | Free                                         |
| Any message inside a 72-hour free entry point window (opened by a reply within 24 hours to someone who came from a Click-to-WhatsApp ad or a Facebook Page button) | Free                                         |

- **Per-user marketing limit:** WhatsApp limits how many marketing templates one user receives from all businesses. Error 131049 means wait at least 24 hours; retrying sooner is punished. From March 2027, error 131066 also appears.
- **Other errors:**
  - 131050: the user stopped marketing messages from the business. Do not retry.
  - 131048: sending is restricted because too many messages were blocked or flagged as spam.
  - 131056: too many messages to the same user in a short time.
  - 131064: messaging limit reached because of template classification violations.
  - 132015 and 132016: template paused, or permanently disabled, for low quality.
- **Throughput:** 80 messages per second per number by default.
- **Meta's recommendation:** send marketing through the Marketing Messages API for WhatsApp. Not relevant while Leadbase sends no marketing on WhatsApp.

### 5.5 WhatsApp gaps

| ID  | Priority | Problem                                                                                                                                                                                                                     | Where                                                         | Fix                                                                                                                                                                                                                                                                      |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| W1  | P1       | **Users with a username would be lost.** Only the phone fields are read.                                                                                                                                                    | `whatsapp/service.ts:507`, `774`                              | Store the BSUID (`user_id`) on contacts and conversations, accept messages without `from`, and reply to the BSUID when there is no phone.                                                                                                                                |
| W2  | P1       | **A converted Apify contact can be messaged by template.** A user can record a WhatsApp consent with any 10-character evidence (`backend/src/modules/crm/routes.ts:183-215`, `contacts/schema.ts:16-23`).                   | consent recording                                             | For contacts from Apify, a WhatsApp consent can only come from the person's own written message: an inbound WhatsApp message, or an email asking for WhatsApp. Store the message as evidence.                                                                            |
| W3  | P1       | **A prospect who messages us is not matched to the prospect.** Inbound WhatsApp creates a new contact and a "whatsapp" lead with a round-robin owner (`whatsapp/service.ts:569-583`). The prospect's own agent is not told. | inbound processing                                            | Match open prospects by E.164, using the same rules as inbound calls (§11.5 step 13). Link the conversation, notify the prospect's owner, assign the conversation to them, and skip the round-robin lead. Converting stays the agent's action.                           |
| W4  | P2       | **Webhooks are not routed by number.** Any number's webhook is treated as the configured one; the production number is also listed under "Aeterna Tech Labs - Make".                                                        | `backend/src/webhooks/meta.ts`, `whatsapp/service.ts:761-811` | Ignore and log webhooks whose `phone_number_id` is not configured. Before any second number: store the business number on conversations and messages, and key conversations by (business number, customer).                                                              |
| W5  | P2       | **Quality and restriction events are ignored.**                                                                                                                                                                             | `backend/src/webhooks/meta.ts:19-23`                          | Handle `account_update` (policy violation, restriction type and duration), `phone_number_quality_update`, `business_capability_update` (limit) and template quality changes. Alert admins in the app and by email. Show the rating and limit in Settings → Integrations. |
| W6  | P2       | **Most error codes get no handling.**                                                                                                                                                                                       | `whatsapp/service.ts:997-1022`                                | 131049: no retry for 24 hours. 131050: record it and stop marketing templates. 131048 and 131064: alert admins and stop automatic sends. 131056 and 130429: retry later.                                                                                                 |
| W7  | P1       | **Security: no contact-scope check.** `POST /contacts/:id/whatsapp-template` checks `inbox.reply` but not the contact scope, so a user can name any contact. The frontend never calls it.                                   | `backend/src/modules/whatsapp/routes.ts:310-320`              | Add the contact scope check, or remove the route.                                                                                                                                                                                                                        |
| W8  | P2       | **Cost is booked when Meta accepts the message, not when it is delivered.** Meta charges on delivery.                                                                                                                       | `budget` service                                              | Book on the delivered status and release on failure.                                                                                                                                                                                                                     |
| W9  | P2       | **No Tamil or Telugu stop keywords.**                                                                                                                                                                                       | `backend/src/modules/settings/schema.ts:182`                  | Add them after a native-speaker check (with the template review in Phase 9).                                                                                                                                                                                             |
| W10 | P2       | **Nothing stops a promotional template on WhatsApp**, although §3.5 says marketing never goes on WhatsApp. Meta's category is only a price; it does not say what the message is for.                                        | templates                                                     | Add a Leadbase purpose to each template (enquiry, service or promotional) and block promotional ones.                                                                                                                                                                    |

---

## 6. Cold email for promotional outreach

### 6.1 Why email, for this CRM and these prospects

|                               | Cold email                                                                                                    | Cold WhatsApp                                                                                               | Calls                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Allowed for scraped prospects | Yes in India today. Named-person addresses need consent from 13 May 2027 (DPDP).                              | **No** (Meta policy, section 5.3)                                                                           | Manual: management's decision, pending the lawyer. Automatic: only with a 140-series number and DND scrubbing. |
| Worst case                    | The lookalike domain's reputation. The company domain, Microsoft 365 and the WhatsApp number are not touched. | Number or account restriction. Limits are shared across the portfolio, so the live AI receptionist suffers. | All company phone lines barred for 15 days, then 1 year                                                        |
| Who it reaches                | Only places with their own website. Vendor tests found an email for roughly 42–75% of places with a website.  | —                                                                                                           | Every prospect with a phone                                                                                    |
| Creates a consent basis       | **Yes.** A written reply asking to talk is an enquiry, which allows calls for 7 days (§3.1).                  | —                                                                                                           | No (verbal agreement never counts)                                                                             |
| Automation                    | Full: the tool sends, Leadbase records                                                                        | —                                                                                                           | People dial                                                                                                    |

**Reply-rate benchmarks** (vendor data, no independent study found):

- Instantly: 3.43% average reply rate on cold email in 2025.
- lemlist: 1.40% reply rate and 0.10% "interested" (Aug 2025–Jul 2026).
- No credible data was found for cold WhatsApp.

**Limit that follows from the line rules:** emails come from the business's own website, so:

- **Tech Labs services** (website rule "without a website") gets **calls only**. Its prospects have no website, so there is no email to find.
- **Lines whose rule is "any" or "with"** (Aeterna Overseas today) get calls plus email for prospects with a website.
- **To email IT-services prospects,** add a second Tech Labs business line with website rule "with a website", selling CRM, automation, apps, AI and cloud to businesses that already have a website. This is an admin setting (Settings → Business lines) and needs no code. It is recommended and listed as owner decision 6 in section 10.

### 6.2 Why not send from the company's Microsoft 365 or domain

- **Per-mailbox limits** (Exchange Online limits page, updated 23 Nov 2026):
  - 10,000 recipients per 24 hours;
  - 30 messages a minute;
  - up to 1,000 recipients per message.

  These limits exist "to discourage the delivery of unsolicited bulk messages", and they also apply to Graph `sendMail`. Microsoft tells legitimate bulk senders to use "third-party providers".

- **Tenant-wide limit (TERRL):** 500 × licences^0.7 + 9,500 external recipients a day, for the whole tenant. If a cold campaign uses it up, **all staff mail to outside addresses bounces** (550 5.7.233), and so does the CRM's own mail.
- **ERR, a separate 2,000-recipient limit** announced in 2024, was cancelled on 6 Jan 2026. That cancellation is not permission to send bulk mail.
- **Acceptable use:** Microsoft's terms forbid using the service "to spam", and a breach can lead to suspension.
- **Not usable instead:**
  - Azure Communication Services Email retires on 30 Sep 2028, and Microsoft advises against new onboarding.
  - High Volume Email is internal-only.
- **SMTP basic authentication** is turned off by default between late January and mid-March 2027. Leadbase's Graph mail is not affected.
- **Decision:** `aeternatechlabs.com`, the Microsoft 365 tenant and `no-reply@` never send cold email.

### 6.3 Setup

| Item                | Decision                                                                                                                                                                                                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domains             | **2 lookalike domains** that the owner picks, for example `aeternatech.in` and `getaeterna.com`, registered in Cloudflare. Each one redirects its website to `aeternatechlabs.com`.                                                                                                 |
| Mailboxes           | **One new Google Workspace organisation** (not linked to the Microsoft 365 tenant): the first domain as primary and the second as a secondary domain, **3 mailboxes on each, 6 in total**. Each mailbox is in the name of a real team member who agrees to it. No made-up names.    |
| DNS for each domain | **SPF:** `v=spf1 include:_spf.google.com ~all`. **DKIM:** 2048-bit, from the Workspace admin console. **DMARC:** `v=DMARC1; p=none; rua=mailto:<reports mailbox>`, then `p=quarantine` after 30 days with no problems. **Custom tracking domain:** a CNAME, as Smartlead documents. |
| Tool                | **Smartlead Pro** ($94/month, or $78/month billed yearly): 30,000 contacts, 90,000 sends a month, unlimited mailboxes and warm-up, the API and webhooks. Mailboxes connect by Google OAuth.                                                                                         |
| Warm-up             | Smartlead warm-up on every mailbox for **at least 14 days before the first cold email**, and kept running afterwards.                                                                                                                                                               |
| Volume              | Start at **10 cold emails per mailbox per day** after warm-up, add 5 a week, and cap at **30**. Cold and warm-up together stay at or under 50. At the cap: 6 × 30 = **180 emails a day**, or about 60 new prospects a day, since each gets up to 3 emails.                          |
| Sending window      | Monday–Saturday, 10:00–18:00 IST, set in each Smartlead campaign's schedule. Leadbase pauses the campaigns on the holidays in Settings → Hours and resumes them on the next working day (E7).                                                                                       |
| Tracking            | **Open and click tracking off.** Plain text only. Replies are the measure.                                                                                                                                                                                                          |
| Thresholds          | Spam complaints under 0.1%. Hard bounces under 2%: Smartlead's bounce protection pauses a campaign automatically.                                                                                                                                                                   |
| Unsubscribe         | Every email includes an unsubscribe link (Smartlead), honoured at once. Leadbase records it within minutes (section 6.5).                                                                                                                                                           |

We send far below Gmail's bulk-sender level (about 5,000 a day), but still meet the bulk rules: SPF, DKIM and DMARC aligned, a working unsubscribe honoured within 48 hours, and complaints under 0.1%. Gmail has rejected non-compliant mail more strictly since November 2025. Outlook.com rejects mail from domains sending more than 5,000 a day without SPF, DKIM and DMARC (550 5.7.515).

### 6.4 Who gets emails, and the sequence

**Who qualifies.** All of these must hold:

- an email on the business's own domain;
- the prospect is in a line whose website rule is "any" or "with";
- the prospect's first unanswered call has been saved (No answer, Busy or Declined);
- the email is not suppressed and the prospect is not closed.

**Which address is used.**

- Only addresses on the business's own website domain.
- The general mailbox comes first: `info@`, `contact@`, `hello@`, `sales@`, `office@`, `admin@`, `enquiry@`.
- Then any other address on that domain.
- Free-mail addresses (gmail.com, yahoo.com, outlook.com, hotmail.com, rediffmail.com and similar) are skipped. They are personal mailboxes, which raises the DPDP risk and lowers deliverability.

**Sequence:** one Smartlead campaign per business line, in English, approved by the owner before it starts.

| Email | Sent                                 | Content                                                                                                                                              |
| ----- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Day 0                                | Who we are, why this business (its category and area), one relevant service, one question ("Is this something you're looking at?"). Under 120 words. |
| 2     | Day 3, as a reply in the same thread | One short example of similar work, then the same question                                                                                            |
| 3     | Day 8, as a reply in the same thread | A polite close: "Should I close this?", plus the "Chat on WhatsApp" link                                                                             |

**Every email includes:**

- the sender's real name;
- Aeterna Tech Labs, with its Koramangala, Bengaluru address;
- a link to aeternatechlabs.com;
- the `wa.me` link to the WhatsApp number;
- "Reply 'no thanks' and we won't email again", plus the unsubscribe link.

No prices: the team sends a written scope and quote after a discovery call, the same rule as for the AI. No attachments and no images.

**The sequence stops when any of these happens:**

- a reply;
- an unsubscribe;
- a hard bounce;
- a connected call (Leadbase pauses the lead in Smartlead);
- the outcome Not interested, Wrong number, Do not contact or DND blocked;
- conversion to a lead;
- the number or email is suppressed.

Unreachable (3 unanswered calls) does **not** stop the sequence, because email is then the only route left.

### 6.5 How Leadbase connects to Smartlead (to build: E1–E7)

1. **Data.** The prospect gets these fields:
   - `email`
   - `emailSource` (from the website)
   - `emailStatus`: unknown, valid, bounced or unsubscribed
   - `smartleadLeadId`
   - `emailSequence`: none, queued, active, stopped or finished
   - `emailStoppedReason`

   Prospect events record every email action.

2. **Enrichment.** The Apify input sets `scrapeContacts: true`, but only on searches for lines whose website rule is not "without". The add-on costs $2 per 1,000 places on the Free and Starter plans. The Apify `emails` array is read at import, the rules in section 6.4 pick one address, and the domain's MX record is checked.
3. **Adding leads.** A pg-boss job runs after a qualifying unanswered call. It checks the suppression list and the prospect's status, then calls `POST https://server.smartlead.ai/api/v1/campaigns/{campaign_id}/leads?api_key=…`, up to 1,000 leads per request. Each lead carries:
   - email, company name, website and area;
   - custom fields: category, prospect ID, owner's first name, `wa.me` link.

   The Smartlead campaign ID for each line is stored in Settings → Lead sourcing → Cold email.

4. **Stopping.** On any stop event in section 6.4, a job pauses or removes the lead through Smartlead's API, using the exact endpoint in api.smartlead.ai. Every suppressed email address is also added to Smartlead's block list.
5. **Webhooks.** A new endpoint, `POST /webhooks/smartlead/{SMARTLEAD_WEBHOOK_SECRET}`. It checks the secret and Smartlead's HMAC signature, stores the event in `webhook_events` (key: event type plus Smartlead's IDs), replies 200, then processes it in a job (§4.1).

   | Event                                                                      | What Leadbase does                                                                                                                                                                       |
   | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `EMAIL_REPLY`                                                              | Store the reply text on the prospect's timeline, stop the sequence, create a task "Reply to <business>" for the owner due now, and notify them. The owner reads it and saves an outcome. |
   | `LEAD_UNSUBSCRIBED`                                                        | Suppress the address for email, stop the sequence, and add an event.                                                                                                                     |
   | `EMAIL_BOUNCE`                                                             | On a hard bounce, mark the address bounced and stop. A soft bounce is only logged.                                                                                                       |
   | `UNTRACKED_REPLIES` (a reply from an address we did not email)             | Create a task for an admin to match the reply to a prospect.                                                                                                                             |
   | Smartlead stops sending from an account (bounce protection, account error) | Alert admins in the app.                                                                                                                                                                 |

6. **Consent from a reply.** When a prospect's written reply asks to be contacted, the owner presses "Record consent from this reply". This stores:
   - an enquiry consent (basis "enquiry", 7 days) for each channel the reply asks for: call, email, and WhatsApp only if the reply asks for WhatsApp;
   - the reply text as the exact wording, with source "email reply".

   Calls inside those 7 days then follow the normal enquiry rules, not the prospect rules.

7. **Reports.** Team performance and the prospect list show emailed, replied, unsubscribed and bounced, linked to the matching prospects.
8. **Environment and settings:**
   - `SMARTLEAD_API_KEY` and `SMARTLEAD_WEBHOOK_SECRET` in `/opt/leadbase/.env`;
   - Settings → Lead sourcing → Cold email: an on/off switch (off by default), the campaign ID for each line, and the daily maximum of new leads for each line.

### 6.6 Law for cold email

- **India, today:**
  - There is no anti-spam statute for email. Section 66A of the IT Act was struck down in _Shreya Singhal v. Union of India_ (24 Mar 2015).
  - TRAI's TCCCPR covers telecom (calls and SMS), not email.
  - The Department of Consumer Affairs' 2024 draft guidelines on calls and messages were put on hold in March 2025.
- **DPDP Act 2023:**
  - The rules were notified on 13 Nov 2025. The main duties (notice, consent, rights, security, breach reporting) start on **13 May 2027**, and press reports of 22 Dec 2026 say there will be no extension.
  - Any address that identifies a person, for example `ravi@business.in`, is personal data. There is no business-to-business exception, and §7 "legitimate uses" does not cover direct marketing.
  - The "publicly available" exclusion, s.3(c)(ii), covers only data the person published themselves. Do not rely on it for scraped data.
  - **From 13 May 2027:** only general mailboxes (`info@` and similar) are emailed, unless the lawyer advises otherwise. Each prospect record keeps where its email came from.
- **Abroad, if a line ever emails outside India:**
  - **United States (CAN-SPAM):** covers business email. It needs accurate headers, an honest subject, a postal address and opt-out within 10 business days. Penalty up to $53,088 per email.
  - **United Kingdom (PECR):** limited companies may be emailed with identification and an opt-out. Sole traders need consent. Fines up to £17.5 million or 4% of turnover since 5 Feb 2026.

---

## 7. The complete flow (target state, after section 8 and section 10)

### 7.1 Set up once

1. For each business line, the owner creates one **daily refill search** (needs fix A1):
   - the line's search terms, which are its industries;
   - optional Google categories;
   - a list of areas;
   - Automatic refill on.

   For lines whose website rule allows a website, contact enrichment is turned on (fix E2).

2. For each email-eligible line, the owner creates one Smartlead campaign with the approved 3-email sequence and enters its ID in Settings → Lead sourcing → Cold email.
3. The owner sets everything in section 4.9, plus the cold-email switch once warm-up is finished.

### 7.2 Every working day (Monday–Saturday, not a holiday), IST

| Time        | Who       | What happens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 07:00       | Leadbase  | **Refill.** For each line whose pool is short, it starts one Apify run on the next area. The run imports places, removes duplicates, drops places that are closed, have no phone or fail the website rule, and skips existing contacts. Suppressed phones are stored closed. New prospects go to the pool. Further runs follow while the line is still short, until its areas or the budget run out. Admins and team leads get an alert when a line has no area left or the budget is used up. |
| 09:30       | Leadbase  | **Recycle, then hand out.** Prospects with no activity for 7 days and no open task go back to the pool. Each on-duty agent is then topped up to their daily limit from their lines. Recycled prospects never go back to their previous owner.                                                                                                                                                                                                                                                  |
| 10:00–17:00 | Agents    | **Calling.** Prospects → Start calling: due next steps first, then untouched prospects, retries and follow-ups. Each call ends with an outcome. Manual mode now; Automatic with recording once the 140-series number is live.                                                                                                                                                                                                                                                                  |
| 10:00–18:00 | Smartlead | **Email.** Up to 30 emails per mailbox per day to qualifying prospects (section 6.4).                                                                                                                                                                                                                                                                                                                                                                                                          |
| Any time    | Leadbase  | **Webhooks.** An email reply creates a task for the prospect's owner. An unsubscribe suppresses the email address. A hard bounce marks the address bad. A WhatsApp message from a prospect gets the AI receptionist's reply, and the prospect's owner is notified (W3). A call from a prospect rings its owner first.                                                                                                                                                                          |
| 14:00       | Leadbase  | **Needs attention** alerts go to managers and team leads.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Night       | Leadbase  | 01:30 encrypted backup. 02:30 recordings deleted after the retention period.                                                                                                                                                                                                                                                                                                                                                                                                                   |

### 7.3 What each call outcome does

| Outcome                                  | Prospect                                                                                                                                                                           | Email sequence                                                                              |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Interested (with a next step and a date) | Follow-up task; can be converted to a lead                                                                                                                                         | Stops (the call connected)                                                                  |
| Booked                                   | Converted to a lead in the line's booked stage                                                                                                                                     | Stops                                                                                       |
| Callback                                 | Task at the chosen time                                                                                                                                                            | Stops                                                                                       |
| Send info (WhatsApp or Email)            | The agent sends it **from their own phone or mailbox** (owner decision of 4 Dec 2026, on the lawyer list). Marking it done books a call back 2 days later. Leadbase sends nothing. | Stops                                                                                       |
| No answer, Busy, Declined                | Retry. Closes as Unreachable after 3 unanswered calls.                                                                                                                             | **Starts after the first one** (eligible lines with an email). Continues after Unreachable. |
| Not interested (with a reason)           | Closed                                                                                                                                                                             | Stops                                                                                       |
| Wrong number                             | Closed in every line                                                                                                                                                               | Stops                                                                                       |
| Do not contact                           | Closed, and the phone and email are suppressed on all channels                                                                                                                     | Stops, and the address is added to Smartlead's block list                                   |
| DND blocked (Automatic mode only)        | Closed, never recycled                                                                                                                                                             | Stops                                                                                       |

### 7.4 From reply to lead

1. A prospect replies to an email.
2. The owner gets a task "Reply to <business>" with the reply text, due now.
3. If the reply asks to talk, the owner presses **Record consent from this reply** (E6). This creates an enquiry basis for 7 days on the channels the reply asks for. Without the button the prospect stays a prospect, called under the prospect rules.
4. The owner calls or replies by email from their own work mailbox and saves an outcome.
5. Interested or Booked converts the prospect to a lead (§11.5 step 6). After that, WhatsApp needs the person's own written request (W2), and AI calls stay off for converted prospects.

### 7.5 Other flows that stay as they are

- **Website enquiry, WhatsApp chosen:** automatic first reply plus one follow-up after 24 hours (§11.1 step 6). Live once Meta approves the two templates.
- **Website enquiry, Phone call chosen:** the owner calls within one working day, at most 2 attempts at least 24 hours apart. After the configured number of unanswered calls, an email task goes to the owner.
- **Website enquiry, Email chosen:** the owner replies from the team mailbox.
- **Inbound WhatsApp:** AI receptionist with handover to a person (§11.2).
- **AI calls:** a manager launches Sarvam campaigns for "Phone call" enquiries within their 7 days, and for existing clients. They run only after "AI calls to real customers" is allowed (section 10).

### 7.6 Weekly and monthly checks (owner or manager)

- **Team performance:** worked, interested, converted, calls, connected and talk time (A3), by agent and line.
- **Apify:** spend against the budget in Settings → Lead sourcing; act on "no area left" alerts by adding areas.
- **Smartlead:** reply rate, bounces (under 2%), spam complaints (under 0.1%), and mailbox health. Pause a mailbox that gets flagged.
- **WhatsApp:** quality rating and messaging limit in WhatsApp Manager (in Settings → Integrations after W5).
- **Sarvam:** spend and failed AI calls (the "Failed AI calls" view).

---

## 8. Build list, in order

Follow CLAUDE.md for every branch:

- small Conventional Commits;
- tests scoped as in MASTER-PLAN §16;
- format, lint, typecheck, unit and integration tests, build, Playwright and axe all pass;
- the owner pushes, opens one PR and squash-merges.

Never work on `main`.

| Step | Branch (proposed)                                                                | Items                                                                                                                                              | Why this order                                                                                                             |
| ---- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 0    | `fix/call-type-caller-series`                                                    | Move the uncommitted work in section 2.1 to this branch, finish its checks and commit it. Do not commit `pg-test-work-20261223/` (test leftovers). | The working tree must be clean before other fixes start.                                                                   |
| 1    | `fix/daily-refill-searches`                                                      | A1, A2, A4, A5, A7, then A3                                                                                                                        | The daily engine is built; one hidden screen blocks it.                                                                    |
| 2    | `fix/whatsapp-safety`                                                            | W7 (security), W1, W2, W3, then W4, W5, W6, W8, W9, W10                                                                                            | W7 is a permission gap; usernames are rolling out (W1).                                                                    |
| 3    | `fix/ai-calls-go-live`                                                           | S1–S7, then S8–S20                                                                                                                                 | Needed before "AI calls to real customers" is turned on. It can wait for Sarvam's fix, but must be done before the switch. |
| 4    | `fix/cold-email-outreach` (only after the section 9 plan changes are signed off) | E1–E7                                                                                                                                              | Needs the owner's purchases and 14 days of warm-up, which run alongside steps 1–3.                                         |

### 8.1 Cold email items

| ID  | What                                                                                                                                                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Prospect email fields and an additive migration (section 6.5 item 1)                                                                                                                                                                                                                          |
| E2  | Contact enrichment (`scrapeContacts: true`) on searches for eligible lines, choosing the address, MX check                                                                                                                                                                                    |
| E3  | The Smartlead client (`backend/src/integrations/smartlead.ts`) and the job that adds a lead after a qualifying unanswered call. An email address only ever gets one sequence: if it was already emailed for another line's prospect, the new prospect is marked "Already emailed for <line>". |
| E4  | Stopping: pause or remove the lead on every stop event, and sync suppressed emails to Smartlead's block list                                                                                                                                                                                  |
| E5  | `POST /webhooks/smartlead/{secret}`: secret and HMAC check, `webhook_events`, processing jobs for reply, unsubscribe, bounce and untracked reply                                                                                                                                              |
| E6  | "Record consent from this reply" on the prospect page                                                                                                                                                                                                                                         |
| E7  | Settings → Lead sourcing → Cold email (switch off by default, a campaign ID for each line, a daily maximum). The `SMARTLEAD_*` environment variables. Pausing the Smartlead campaigns on Leadbase holidays and resuming them on the next working day. Report counts.                          |

### 8.2 Tests to add (MASTER-PLAN §16 scope)

- **Business rules (unit):**
  - S2 next allowed retry slot (Saturday, holiday, campaign end);
  - S4 existing-client consent;
  - S10 the same number in two campaigns;
  - E2 address choice (generic first, own domain only, free-mail skipped);
  - email qualifying and stop rules (section 6.4);
  - A4 refill trying the next search.
- **Security (integration):**
  - W7 contact scope on the template route;
  - E5 Smartlead secret and signature (valid, wrong, replayed);
  - W4 webhook for an unknown phone number ID ignored.
- **Integrations (integration):**
  - S1 opt-out still suppresses after a failure and retry;
  - S5 rejected rows from a recorded Sarvam response;
  - W1 webhook with `user_id` and no `from`;
  - W3 inbound WhatsApp from a prospect's phone;
  - E5 replay of recorded Smartlead payloads (each processed once);
  - A2 stuck run recovery and budget release.
- **Main flows (Playwright):**
  - create a daily refill search and see it in Searches (A1);
  - the AI campaign summary (S7);
  - one axe check on each changed page.

---

## 9. Changes to MASTER-PLAN that need the owner's sign-off

The cold-email decisions (1.3 and 1.12–1.16) reverse lines in MASTER-PLAN. Under CLAUDE.md, section 8 step 4 is not built until the owner signs off the changes below. Everything else in section 8 implements the plan as written and needs no change to it.

| MASTER-PLAN                                                | Now says                                                                                                                            | Change to                                                                                                                                                                                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §3.2 (scraped prospects)                                   | "Scraped (Apify) prospects are for manual human outreach only. They never receive automated WhatsApp messages or AI calls."         | Keep this, and add: "They may receive cold email only from Aeterna's separate outreach domains through the cold-email tool, after their first unanswered call, as set out in docs/OUTREACH-AUTOMATION-FINAL.md §6."                |
| §3.5 (marketing email)                                     | "No marketing email is sent until a mailing tool puts an unsubscribe link in every email and records each unsubscribe in Leadbase…" | Record that Smartlead, together with the unsubscribe webhook (E5), meets this for cold email to prospects. The website's "updates" box keeps its own promotional email consent; nothing goes to it until a newsletter tool exists. |
| §3.1 (renewal)                                             | Only a written or digital message from the customer renews an enquiry basis.                                                        | Add: "A prospect's written email reply asking to be contacted creates an enquiry basis (7 days) on the channels it asks for. The owner records it from the reply."                                                                 |
| §10, Apify row of "Lead sources"                           | "Human prospect calls only… No email, WhatsApp or AI calls."                                                                        | "Human prospect calls, plus cold email from the outreach domains after the first unanswered call, in lines whose website rule allows a website. No WhatsApp or AI calls."                                                          |
| §11.5 opening line, step 12 ("Send info") and §20 Phase 8A | "Human-only: no email, WhatsApp or AI calls to prospects." and "Leadbase sends nothing to prospects."                               | "No WhatsApp or AI calls to prospects. Cold email goes only through the cold-email tool (§6 of the outreach document)."                                                                                                            |
| §4.3 webhook table                                         | Meta, Vobiz, Sarvam, website form, n8n                                                                                              | Add `POST /webhooks/smartlead/{SMARTLEAD_WEBHOOK_SECRET}`, checked by the path secret and Smartlead's HMAC signature.                                                                                                              |
| §13 Settings, Lead sourcing                                | (none)                                                                                                                              | Add "Cold email": an on/off switch (off by default), the Smartlead campaign for each line, and the daily maximum of new leads for each line.                                                                                       |
| §18 environment                                            | 5 Sarvam variables                                                                                                                  | All 10 Sarvam variables (S20), plus `SMARTLEAD_API_KEY` and `SMARTLEAD_WEBHOOK_SECRET`.                                                                                                                                            |
| §19 costs                                                  | (none)                                                                                                                              | Add Smartlead, Google Workspace and the 2 domains (section 11).                                                                                                                                                                    |
| §21 tracker                                                | (none)                                                                                                                              | One row for each branch in section 8 when it is done.                                                                                                                                                                              |

Two other documents state the same restriction:

- `docs/B2B-SOURCING-BLUEPRINT.md:109`: "No automated marketing messages or AI calls".
- `docs/LEAD-GENERATION-FINAL-HANDOFF.md:159`: "Keep automatic purchasing, release and outreach separately disabled until approved".

The sign-off above approves cold email only. Automatic purchasing in the unified campaign plans stays off. The `maps_v1` daily refill was already approved on 2 Dec 2026 (§11.5 step 9).

---

## 10. What only the owner can do

### 10.1 Decisions

1. Sign off the decisions in section 1.
2. Sign off the plan changes in section 9 (cold email). Without this, section 8 step 4 and the cold-email purchases do not start.
3. Confirm that management's decision of 2 Dec 2026 on Manual prospect calls still stands. This lets "Manual prospect calls" and "Automatic assignment" be turned on in production.
4. Set the Apify monthly budget by the formula in section 11.1, and choose the Apify plan that matches it.
5. Decide whether to go ahead with the 140-series number through Plivo and Tata DLT, and when.
6. Add a second Tech Labs business line with the website rule "with a website", for IT services to businesses that already have one. This is recommended (section 6.1).
7. Choose the two outreach domain names and the team members whose names go on the 6 mailboxes.
8. Approve the 3-email sequence for each line before it starts.

### 10.2 Actions, in order

| #   | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Where                                          | Unblocks                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | Open a Sarvam support ticket asking for: (a) the carrier's hangup cause, using `provider_identifier`, for attempts `01a226e4-68c8-77fc-a39c-8f4b3000b1a7` and `01a226e9-0a45-72e5-8b71-bda8d685e1b0`; (b) whether the rented number is declared for A2P calls, and what is needed to declare it; (c) whether Sarvam can dial from a 140-series number brought through Plivo or custom SIP; (d) a replacement number if the current one is flagged.                                                                                     | Sarvam support                                 | Every AI call                                                            |
| 2   | Set Sarvam's data retention to 90 days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Sarvam dashboard (Owner role)                  | Matches Leadbase's retention                                             |
| 3   | Chase the Vobiz written confirmation (email drafted on 29 Nov 2026).                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Vobiz                                          | "AI calls to real customers" and "Team calls to real customers"          |
| 4   | **Meta:** finish business verification. If `enquiry_whatsapp_reply` and `enquiry_follow_up` are approved as Marketing, request a Utility review. Point the WhatsApp Business Account's callback at production so template status webhooks reach production.                                                                                                                                                                                                                                                                            | Meta Business Suite, WhatsApp Manager          | Limit rises from 250 to 2,000 a day; up to 20 numbers; template webhooks |
| 5   | After section 8 step 1 is deployed, set the production settings in section 4.9, then create one daily refill search per line.                                                                                                                                                                                                                                                                                                                                                                                                          | Leadbase production                            | Daily sourcing                                                           |
| 6   | Set the Apify account's monthly usage limit to the Leadbase budget. Confirm that `APIFY_TOKEN` and `APIFY_WEBHOOK_SECRET` are in `/opt/leadbase/.env`.                                                                                                                                                                                                                                                                                                                                                                                 | Apify console, server                          | Budget safety                                                            |
| 7   | After decision 2: register the 2 domains, create the Google Workspace organisation and its 6 mailboxes, and buy Smartlead Pro. Connect the mailboxes by Google OAuth and start warm-up at once (14 days). Put `SMARTLEAD_API_KEY` in `/opt/leadbase/.env`; Claude generates `SMARTLEAD_WEBHOOK_SECRET` there with a CSPRNG.                                                                                                                                                                                                            | Registrar, Google Workspace, Smartlead, server | Cold email                                                               |
| 8   | **Plivo KYC:** India data region, sealed and signed GST certificate, and a certificate of incorporation or Udyam certificate. Then an 080 number. Then a 140-series number through Tata DLT (letter of intent, GST, incorporation, signatory KYC), asking for 2 channels per agent calling at once.                                                                                                                                                                                                                                    | Plivo, Tata DLT                                | Automatic mode with recording, and "Prospect calls"                      |
| 9   | Add these items to the Phase 9 lawyer review list:<br>• Manual prospect calls from agents' own numbers.<br>• Agents sending info from their own WhatsApp and email.<br>• Cold email to scraped prospects, especially named addresses from 13 May 2027.<br>• How long scraped prospect data and run results are kept.<br>• Whether enquiry consents must be registered in TRAI's consent register.<br>• The A2P declaration.<br>• The recording notice.<br>• A privacy policy that also names Apify, Smartlead and Plivo as processors. | Lawyer                                         | Go-live                                                                  |
| 10  | For each branch in section 8: push it, open one PR, and squash-merge after CI passes.                                                                                                                                                                                                                                                                                                                                                                                                                                                  | GitHub                                         | Deploys                                                                  |

---

## 11. Costs

Prices exclude GST (18%).

### 11.1 Apify (Google Maps places)

| Item                                                      | Price                                              |
| --------------------------------------------------------- | -------------------------------------------------- |
| Place scraped, per 1,000                                  | $4 on the free plan, $3 on Starter, $2 on Scale    |
| Each filter used (category, rating, website, skip closed) | $1 per 1,000 places for each filter (§11.5 step 2) |
| Company contacts enrichment (emails)                      | $2 per 1,000 places (free and Starter plans)       |
| Run start                                                 | $0.007 per run                                     |
| Free plan                                                 | $5 of usage a month, about 1,250 places            |

**Formula:** places needed a month = people × 20 prospects a day × 26 working days ÷ 0.6.

- "People" means lead-generation agents and team leads; a team lead counts as half, since their daily limit is 10.
- 0.6 is the share of places that become callable prospects. It was 14 of 20 in the development run, and falls as duplicates grow.

**Cost per person a month:**

- A daily refill search with the website filter costs $5 per 1,000 places, about $4.50 per person.
- With enrichment it costs $7 per 1,000 places, about $6.10 per person.

**Decision:**

- Set the monthly budget to **$6 per person, rounded up to the next $5**. For 5 agents that is $30.
- A budget above $5 a month needs a paid Apify plan. Its current price was not checked here; MASTER-PLAN §2 says Starter is $19.
- Set "Price per 1,000 places" in Settings to the plan's price.

### 11.2 Cold email

| Item                                                                                              | Price                                                                                                                       |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Smartlead Pro                                                                                     | $94 a month, or $78 a month billed yearly. Start monthly, and move to yearly after 3 months if the reply rate justifies it. |
| Google Workspace Business Starter, Flexible plan, so a damaged mailbox can be removed at any time | ₹325 per mailbox a month (India price, Dec 2026) × 6 = ₹1,950 a month                                                       |
| 2 domains                                                                                         | The registrar's yearly fee (not checked)                                                                                    |

### 11.3 Calls and WhatsApp

| Item                                                       | Price                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sarvam AI call                                             | ₹3.50 a minute plus ₹0.20 per 30 seconds. A 3-minute call costs about ₹11.70. Only connected calls are charged. The number costs ₹59 per 30 days; keep ₹500 of credit. The daily cap is ₹500. |
| WhatsApp                                                   | ₹0.115 per delivered Utility template and ₹0.8631 per Marketing template. Replies inside the 24-hour window are free. The daily cap is ₹100.                                                  |
| Plivo (from MASTER-PLAN §2, 2 Dec 2026, not checked again) | ₹0.38 a minute per leg in 30-second pulses, with 2 legs per team call. ₹200 a month per number.                                                                                               |
| Vobiz 140-series number                                    | 30-channel minimum and a 12-month lock-in                                                                                                                                                     |
| Vobiz extra concurrency                                    | ₹499 per channel a month, in blocks of 10                                                                                                                                                     |

---

## 12. Edge cases and how each is handled

"Today" means the code as it is. "After fix" names the item in section 8.

### 12.1 Sourcing and calling

| Case                                                     | Handling                                                                                                                                                                                        |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nobody on duty                                           | The refill still fills each line's pool to its target; nothing is handed out. Agents get prospects when they switch on duty.                                                                    |
| Holiday or Sunday                                        | Refill, recycling and hand-out are skipped and not carried over. A compliance switch turned on that day still starts a refill (A7).                                                             |
| Monthly Apify budget used up                             | No new runs; admins and team leads get an alert once a day. Manual "Run now" is blocked too.                                                                                                    |
| A line has no area left (all inside the 90-day cooldown) | Alert "add an area". The pool runs down until areas are added.                                                                                                                                  |
| Apify webhook lost                                       | The poller picks up the run within seconds.                                                                                                                                                     |
| Run stuck in `starting` or `importing`                   | Blocks the line and holds budget today. After fix: failed after 10 minutes, budget released, admins alerted (A2).                                                                               |
| One saved search fails                                   | Today the other searches in the line are not tried and the alert says no area is left. After fix: the next search is tried (A4).                                                                |
| Place is already a CRM contact                           | Skipped as "existing contact" (phone or website domain).                                                                                                                                        |
| Same business in two lines                               | A prospect in each. One connected call per phone per IST day across lines. Do not contact, Wrong number and DND blocked close it in every line. After fix: one email sequence per address (E3). |
| Same business, different phone, no own website           | Not caught; names are not compared. The agent can close it as a duplicate with Not interested → Other.                                                                                          |
| Landline only                                            | Imported and callable. No WhatsApp. Email only if the place has its own website.                                                                                                                |
| No phone                                                 | Not imported; listed on the run's results.                                                                                                                                                      |
| Suppressed phone                                         | Stored closed as Do not contact; never handed out.                                                                                                                                              |
| Prospect's number is on DND                              | Manual mode cannot detect it. Automatic mode records "DND blocked" and closes the prospect in every line.                                                                                       |
| Prospect calls back                                      | Rings the prospect's owner first while on duty; a missed call creates the owner's callback task (§11.5 step 10).                                                                                |
| Agent deactivated or role changed                        | Untouched prospects and retries go back to the pool; follow-ups go to the chosen person, a team lead with the line, or the pool. Refused while the agent is on a live call.                     |
| Manual call never saved                                  | The attempt expires after 2 hours; the agent cannot start another prospect until it is saved or marked "Didn't call".                                                                           |

### 12.2 Email

| Case                                                  | Handling                                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Place has no website, or the line's rule is "without" | No email; calls only.                                                                                                                            |
| Only a free-mail address (gmail.com and similar)      | Skipped; calls only.                                                                                                                             |
| Reply                                                 | Task for the owner, sequence stopped. Every reply, including out-of-office replies, creates a task; the owner closes the ones that need nothing. |
| Reply says "stop" or "remove me"                      | The owner saves Do not contact, which suppresses phone and email on every channel and adds the address to Smartlead's block list.                |
| Unsubscribe link                                      | The address is suppressed for email only; calls are not affected.                                                                                |
| Hard bounce                                           | Address marked bounced; no more emails to it.                                                                                                    |
| Bounce rate passes Smartlead's limit                  | Smartlead pauses the campaign; admins get an alert.                                                                                              |
| Mailbox flagged or blocked                            | Remove it from the campaign and the Workspace (Flexible plan), and add a new mailbox with 14 days of warm-up.                                    |
| Prospect converted or closed while emails are queued  | Leadbase pauses or removes the lead in Smartlead (E4).                                                                                           |
| Holiday                                               | Leadbase pauses the Smartlead campaigns and resumes them on the next working day (E7).                                                           |
| Reply from an address we did not email                | Admin task to match it to a prospect (`UNTRACKED_REPLIES`).                                                                                      |
| From 13 May 2027                                      | Only general mailboxes are emailed, unless the lawyer advises otherwise (section 6.6).                                                           |

### 12.3 WhatsApp

| Case                                                  | Handling                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A prospect messages the WhatsApp number               | The AI receptionist replies. After fix: matched to the prospect and its owner notified, with no round-robin lead (W3). |
| Prospect asks in writing for WhatsApp updates         | Stored as their WhatsApp consent with the message as evidence (W2). Templates are then allowed.                        |
| User has adopted a username (no phone in the webhook) | Today the message is not processed. After fix: handled by BSUID (W1).                                                  |
| Template rejected or paused                           | Automatic sends are blocked and the owner gets a task to email (§11.1 step 9).                                         |
| Error 131026 (not on WhatsApp)                        | Owner task to email.                                                                                                   |
| Error 131049 or 131050                                | After fix: no retry for 24 hours, or stop marketing templates to that user (W6).                                       |
| Account restricted or quality drops                   | Today ignored. After fix: admins alerted in the app and by email (W5).                                                 |
| STOP                                                  | Every consent withdrawn, every channel suppressed, open leads moved to Do not contact, confirmation sent.              |
| Meta daily cap (₹100) reached                         | Automatic sends wait and the owner gets a task; people can still send.                                                 |
| Webhook for another phone number                      | Today processed as if for the configured number. After fix: ignored and logged (W4).                                   |

### 12.4 AI calls

| Case                                   | Handling                                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Retry falls on a Sunday or holiday     | Today the row fails. After fix: moved to the next allowed slot (S2).                                                         |
| STOP after the row was sent to Sarvam  | Today the call can still go out. After fix: Sarvam's DND list blocks it (S3).                                                |
| Opt-out step fails                     | Today the stop can be lost. After fix: always applied (S1).                                                                  |
| Sarvam rejects a row                   | Today stays "Queued". After fix: marked with the reason (S5).                                                                |
| Voicemail                              | Retried once; after fix not counted as a conversation (S11).                                                                 |
| Sarvam daily cap reached               | Launch refused; retries wait for the next day. After fix: holds written to the ledger so two launches cannot overspend (S6). |
| Sarvam credit below the renewal amount | The rented number is released with no grace period. Keep at least ₹500 of credit.                                            |
| Recording not ready                    | Fetched again for about 7 minutes, then given up. After fix: backs off over hours, with a "Fetch again" action (S12).        |
| Webhook for an unknown campaign row    | Logged and ignored.                                                                                                          |

---

## 13. What was not verified

- **Production state:** compliance switches, Lead sourcing settings, whether production has `maps_v1` saved searches with Automatic refill, the Apify keys in `/opt/leadbase/.env`, and the Apify account's usage limit. Production was not reachable from this work.
- **Meta:** which Meta app production uses, the business portfolio ID, business verification state, display name and messaging limit tier. None are recorded in the repository. The WhatsApp policy page shows "Last updated" as 1 Jan 2026 in one copy and 23 Sep 2026 in others; the quoted opt-in line is the same in both.
- **Uncommitted frontend changes** in `settings/calls`, `settings/compliance`, `settings/hours` and `settings/sourcing` were seen only as line counts.
- **Items marked "(audit)"** come from a read-only code audit in this session and were not re-read line by line.
- **Smartlead:** the exact endpoint to pause or remove a lead in a campaign, and the HMAC header name for webhook signatures. Check both in api.smartlead.ai when building E4 and E5.
- **Apify:** the price of the contacts enrichment add-on ($2 per 1,000 places) comes from three independent reads of Apify's API, not from the pricing tab itself. The current price of the paid plans was not checked. The share of places that yield an email (42–75% of places with a website) comes from vendor tests, not Apify.
- **Sarvam:** whether it can dial from a 140-series number, and how to declare the rented number for A2P calls. Its pricing pages disagree on Business-plan limits (200 or 120 concurrent calls) and on whether custom SIP is self-serve.
- **TRAI:** whether the Digital Consent Acquisition and consent register are open to senders outside banking and finance; the exact effective dates of the Third Amendment (counted from 18 Sep or 28 Sep 2026).
- **Data requests:** whether the export and erasure in Settings cover prospects as well as contacts.
- **Domain prices** and **Plivo prices** were not checked again.

---

## 14. Sources (checked 25 Dec 2026 unless stated)

**Meta / WhatsApp**

- Business Messaging Policy: https://business.whatsapp.com/policy
- Get opt-in for WhatsApp: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
- Policy and spam enforcement: https://developers.facebook.com/documentation/business-messaging/whatsapp/policy-enforcement
- Account Integrity standard (28 May 2026): https://transparency.meta.com/policies/community-standards/account-integrity
- Messaging limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits/
- Portfolio-level limits from 7 Oct 2025: https://developers.facebook.com/documentation/business-messaging/whatsapp/upcoming-messaging-limits-changes
- Business phone numbers (registered number cap): https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
- WhatsApp accounts and Messaging accounts: https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts
- Account model changes and timeline: https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution
- Webhooks: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- Business-scoped user IDs: https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
- Pricing: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- India INR rates from 1 Oct 2026: https://www.gupshup.ai/resources/wp-content/uploads/2026/11/INR_Oct2026.pdf
- Per-user marketing limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits
- Error codes: https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
- Throughput: https://developers.facebook.com/documentation/business-messaging/whatsapp/throughput

**Sarvam and Vobiz**

- Campaigns: https://docs.sarvam.ai/voice-agents/api/campaigns/create
- Campaign webhook payload: https://docs.sarvam.ai/voice-agents/api/campaigns/webhooks/webhook-payload
- Instant outbound webhook: https://docs.sarvam.ai/voice-agents/api/instant-outbound/webhook-payload
- DND list: https://docs.sarvam.ai/voice-agents/deploy/campaigns/dnd
- Dialing rate: https://docs.sarvam.ai/voice-agents/deploy/campaigns/dialing-rate
- Call recordings: https://docs.sarvam.ai/voice-agents/monitor/call-recordings
- Data retention: https://docs.sarvam.ai/api/platform/data-retention
- Analytics: https://docs.sarvam.ai/voice-agents/api/analytics/overview
- Pricing: https://docs.sarvam.ai/voice-agents/pricing and https://www.sarvam.ai/products/voice-agents/pricing
- Telephony and custom SIP: https://docs.sarvam.ai/voice-agents/deploy/telephony
- Terms of service: https://www.sarvam.ai/terms-of-service
- Status page and incidents: https://status.sarvam.ai/
- Vobiz number health: https://www.vobiz.ai/docs/best-practices/number-health-guide
- Vobiz hangup causes: https://www.vobiz.ai/docs/concepts/hangup-causes
- Vobiz 140/160 provisioning: https://www.vobiz.ai/docs/best-practices/did-provisioning

**TRAI and DPDP**

- TCCCPR Third Amendment (18 Sep 2026): https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf
- Press release 119/2026: https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf
- Second Amendment (12 Feb 2025): https://www.trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf
- Press release 11/2025: https://trai.gov.in/sites/default/files/2025-02/PR_No.11of2025.pdf
- Press release 91/2026 (140 series): https://trai.gov.in/sites/default/files/2026-07/PR_No91of2026.pdf
- 1601-series Direction (27 Nov 2026): https://www.trai.gov.in/sites/default/files/2026-11/Direction_27112026.pdf
- Press release 164/2026: https://www.trai.gov.in/sites/default/files/2026-11/PR_No164of2026.pdf
- DPDP Act 2023: https://egazette.gov.in/WriteReadData/2023/248045.pdf
- DPDP Rules commencement: https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf
- No extension of the May 2027 deadline (22 Dec 2026): https://www.cnbctv18.com/technology/dpdp-act-no-extension-may-2027-compliance-deadline-exclusive-sources-20058834.htm

**Email**

- Exchange Online limits: https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits
- Tenant outbound limits (TERRL): https://techcommunity.microsoft.com/blog/exchange/introducing-exchange-online-tenant-outbound-email-limits/4372797
- ERR cancelled (6 Jan 2026): https://techcommunity.microsoft.com/blog/exchange/exchange-online-canceling-the-mailbox-external-recipient-rate-limit/4483498
- Azure Communication Services retirement: https://learn.microsoft.com/en-us/azure/communication-services/acs-retirement-and-breaking-changes-guide
- Gmail sender guidelines: https://support.google.com/mail/answer/81126 and https://support.google.com/mail/answer/14229414
- Yahoo sender requirements: https://senders.yahooinc.com/best-practices/
- Outlook.com high-volume senders: https://techcommunity.microsoft.com/blog/microsoftthreatprotectionblog/strengthening-email-ecosystem-outlook%E2%80%99s-new-requirements-for-high%E2%80%90volume-senders/4399730
- Smartlead pricing: https://www.smartlead.ai/pricing and https://www.smartlead.ai/faq/smartlead-pricing
- Smartlead API and webhooks: https://www.smartlead.ai/faq/api-and-webhooks
- Smartlead webhook events: https://api.smartlead.ai/api-reference/webhooks/events
- Smartlead add leads: https://api.smartlead.ai/api-reference/campaigns/add-leads
- Smartlead sending limits: https://www.smartlead.ai/faq/daily-sending-limits
- Instantly plans (for comparison): https://help.instantly.ai/en/articles/7920548-outbound-plans-comparison
- Google Workspace India pricing: https://workspace.google.com/intl/en_in/
- CAN-SPAM: https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business
- UK PECR business-to-business: https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/business-to-business-marketing
- Benchmarks: https://instantly.ai/cold-email-benchmark-report-2026 and https://www.lemlist-lab.com/

**Apify**

- Google Maps Scraper: https://apify.com/compass/crawler-google-places
- Input schema (`scrapeContacts`): https://apify.com/compass/crawler-google-places/input-schema
