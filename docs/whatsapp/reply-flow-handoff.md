# Website reply flow: decisions, status and remaining work

Written 17 Dec 2026, from the owner conversation of 11 to 17 Dec 2026. Read this after `CLAUDE.md` and `docs/MASTER-PLAN.md`. The plan stays the source of truth: §3.5 and §11.1 steps 5 to 10 hold the same decisions in short form, and this file adds the reasons, the code pointers, the remaining work and the open questions.

Every statement below is one of three kinds, and the labels are used throughout:

- **Decided**: the owner approved it. Do not re-ask.
- **Verified**: checked in the code or in a source on the date above.
- **Proposed**: my recommendation, not yet confirmed by the owner. Ask before building it.

## 1. Status at a glance

| Item                                                                                      | Status                                                                                        |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Flow decisions recorded in MASTER-PLAN §3.5, §11.1 steps 5 to 10, deferred list           | Done, merged in PR #30 (`f3366a0`)                                                            |
| 20 WhatsApp templates reworded in everyday language                                       | Done, merged in PR #30                                                                        |
| `seed-whatsapp` refreshes drafts never sent to Meta                                       | Done, merged in PR #30                                                                        |
| Test fix: AI-call on-start consent check uses the real clock                              | Done, merged in PR #30                                                                        |
| Native-speaker review of hi, kn, ta, te templates                                         | Owner said "will check later"                                                                 |
| Automatic first WhatsApp reply, clean variables, one follow-up, fallback tasks (Leadbase) | Live on production (PR #34); the first reply starts once Meta approves the template           |
| Website change: confirmation email by channel, new updates label, version bump            | Live on the website since 21 Dec 2026 (PR #14), connected to Leadbase 24 Dec 2026             |
| Website repo address                                                                      | Verified: `C:\Workspace\aeterna-tech-labs-7`, `github.com/arun-aeterna/aeterna-tech-labs`     |
| Owner tasks outside the code (Meta, Vobiz, Vercel, lawyer, server)                        | Meta, Gemini, server and Vercel done 24 Dec 2026; template approval, Vobiz and lawyer pending |
| MASTER-PLAN §21 and the deferred list updated to record Leadbase completion               | Done locally, 18 Dec 2026                                                                     |

**Owner instruction, 17 Dec 2026:** there is no waiting for "Phase 9". Code work is complete on the two local branches. Production setup and live acceptance remain owner-only work and are not claimed here.

**Leadbase validation, 18 Dec 2026:** the focused automatic-reply suite passed 31/31; the full repository suite passed 449 backend tests and 30 package tests; format, lint, typecheck and build passed; the final Playwright/axe run passed 38/38. The additive migration `20261218143000_whatsapp_auto_send_budget` was applied to `leadbase_test`. No additional migration was needed for the recovery fixes. An unknown delivery outcome creates one owner task to verify delivery and stops the automatic sequence. Fallback task creation and terminal send status are atomic. No production provider, website host or live customer test was performed.

**Production, 24 Dec 2026:** the flow is live (PR #34, then PRs #46 and #47). The website posts each form to Leadbase. An Email-choice form created the lead, Email consent and owner notification, sent no WhatsApp, and both emails arrived. Inbound WhatsApp gets AI answers in about 2 seconds, laid out as a short answer, one list item per line and one next step, with Gemini retried when it is busy. Knowledge v2 says "within one working day". The payment method is on the "Aeterna Tech Labs" WhatsApp account (1160533353618640), which Leadbase uses; "Aeterna Tech Labs - Make" lists the same number and isn't used. Both enquiry templates (en) are with Meta, in review as Marketing. The automatic first reply and follow-up start once they are approved and synced with "Check status" in Templates, because Meta sends template webhooks only to the app's default (development) callback. Then request a Utility category review in WhatsApp Manager (Business Support → Template category updates): as Marketing, Meta can also refuse delivery under its marketing limits (error 131049), which Leadbase records as failed without an owner task.

## 2. The final flow (all Decided unless marked)

### 2.1 The website form

1. Name (required) and email (required). Every submission therefore has an email address.
2. Phone number. Required when the reply choice is Phone call or WhatsApp.
3. Services and message, as today.
4. **"How should we reply?"**: Phone call, WhatsApp or Email. **Required, exactly one, radio buttons, none pre-selected.**
5. Plain-text notice under the choice (not a checkbox): "Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time. [Privacy policy]".
6. Optional, unticked box: **"Also email me occasional news about Aeterna Tech Labs services. I can unsubscribe at any time."** It covers marketing email only.
7. "Chat on WhatsApp" `wa.me` button, hidden until `NEXT_PUBLIC_WHATSAPP_NUMBER` is set.

Why one channel and not several: one owner and one conversation per enquiry, one consent to track, renew and honour. The customer can still call, message or email us at any time. If the customer asks in writing for another channel (for example "please call me" on WhatsApp), the owner records a new consent citing that message.

Why the choice is required: the choice is the basis for every call or message (TRAI relationship basis, MASTER-PLAN §3.1). An optional choice would leave leads with no valid basis for phone or WhatsApp.

### 2.2 What happens on submit

1. The website sends the enquiry email to the team and **one confirmation email to the customer, for every form**.
2. The website's server then posts the form, signed (HMAC), to Leadbase `/webhooks/website-form`. If that post fails, the emails have already gone out, so no lead is lost.
3. Leadbase creates or matches the contact, creates the lead (source "website"), stores the consents with exact wording, version, time and source, assigns the owner round-robin and notifies them.

### 2.3 The confirmation email

- It is a receipt for the customer's own enquiry. It needs no separate consent: DPDP Act section 7(a) allows using data for the purpose it was given, and the Act's own example is a shop sending a receipt that was requested.
- It names the chosen channel, so a WhatsApp customer is not left wondering why the confirmation is an email. Show the phone number partly hidden, for example `+91 98xxx xx210`.

| Choice     | Line in the email                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------- |
| WhatsApp   | "We'll message you on WhatsApp at +91 98xxx xx210 in a moment. If nothing arrives, reply to this email."          |
| Phone call | "Our team will call you at +91 98xxx xx210 within one working day. If that number is wrong, reply to this email." |
| Email      | "Our team will reply to this email address within one working day."                                               |

- The current wording is "a member of our team will contact you within 24 hours" (website `src/lib/acknowledgement-email.ts`). Replace it. "One working day" replaces "24 hours" because a Saturday-night enquiry cannot get a call within 24 hours.
- The website sets reply-to to the team mailbox ([send-enquiry.ts:119](../../../aeterna-tech-labs/src/components/forms/send-enquiry.ts#L119) in the copy under `LEADBASE-PROJECT`), so "reply to this email" reaches a person.
- **No second confirmation is sent on WhatsApp, by call or by email.** The chosen channel is used for the follow-up only. Reason: a second receipt costs money, adds a message nobody needs, and invites blocks, and blocks lower the WhatsApp quality rating that Meta uses to rate-limit the number the AI receptionist runs on.

### 2.4 If the customer chose WhatsApp

1. After the form is stored, Leadbase sends `enquiry_whatsapp_reply` (English) automatically, at any hour. This is the first reply, not a confirmation. It is a template because no 24-hour window exists yet: the customer has not messaged us on WhatsApp.
2. Checks before sending, in this order. If any fails, send nothing and give the owner a task:
   - the contact and phone are not suppressed on WhatsApp,
   - an active `whatsapp` consent exists,
   - the template is approved by Meta,
   - the WhatsApp daily budget is not used up,
   - no automatic reply went to this number in the last 24 hours.
3. If the customer's 24-hour window is already open (a repeat enquiry), send the same text as a free message instead of a paid template.
4. When the customer replies, the window opens and the AI answers (MASTER-PLAN §11.2). Handoff to a person happens for price, negotiation, complaint, legal, a request for a human, or low confidence. Out of hours the customer is told the team replies from 09:30.
5. No reply: exactly one approved `enquiry_follow_up` template 24 hours after the first reply, then nothing more. The job rechecks suppression, active consent, approval and budget. Messages stop when the 7-day enquiry basis ends.
6. After a booking (Phase 8): `discovery_call_confirmed` and `discovery_call_reminder`.

Template variables (clean values, Decided):

| Variable        | Value                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `customer_name` | First word of the name, with line breaks, tabs and repeated spaces removed (Meta rejects such values) |
| `service`       | English only. One service: its name. Several services, or "Not sure yet": "your project"              |

The first message is always English, because the form does not ask for a language. The Hindi, Kannada, Tamil and Telugu templates do not use `{{service}}`.

### 2.5 If the customer chose Phone call

1. The owner calls within one working day, inside the outbound hours (Mon to Sat, 10:00 to 19:00 by default), at most 2 attempts at least 24 hours apart (§3.1).
2. After 2 unanswered attempts the owner gets a task to send one email from the team mailbox. No WhatsApp.

### 2.6 If the customer chose Email

The owner replies from the team mailbox within one working day. No calls, no WhatsApp.

### 2.7 Marketing

- **Email only, never on WhatsApp or by phone.** WhatsApp marketing templates cost ₹0.8631 each, Meta caps how many marketing templates a person receives (error 131049), users can switch them off, and every block lowers the quality rating of the number the AI receptionist needs.
- **No marketing email is sent until a mailing tool exists** that puts an unsubscribe link in every email and records each unsubscribe in Leadbase by withdrawing the promotional email consent. Leadbase's own mailer is a no-reply sender and has no unsubscribe, so it must not be used for marketing. The consent is still stored when the box is ticked, as evidence.
- Unsubscribing from marketing stops only marketing email. STOP on WhatsApp, "stop" on a call, or the CRM button stops every channel.

### 2.8 How long each consent lasts

| Basis                 | Starts                                  | Lasts                                             |
| --------------------- | --------------------------------------- | ------------------------------------------------- |
| Enquiry               | The form                                | 7 days. Every message from the customer renews it |
| Application           | The lead reaches "Proposal sent"        | 3 months                                          |
| Existing relationship | The lead is Won or the contact a client | No fixed end, until the customer says stop        |

The enquiry consent allows follow-ups, booking messages and project updates about that enquiry. It never allows offers or newsletters on WhatsApp. These durations are admin settings (§3.1).

### 2.9 Edge cases and their handling

| Case                                               | Handling                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Number is not on WhatsApp                          | Meta accepts the send, then reports error 131026 later in the status webhook. A failed message is not billed. Mark it failed and give the owner a task to email the customer from the team mailbox. Do not rely on the synchronous response.                                |
| Mistyped number belonging to a stranger            | The template mentions only the enquiry and a first name. The stranger can send STOP, which suppresses that number. The confirmation email lets the real customer correct it.                                                                                                |
| Template not approved, budget used up, Meta down   | Send nothing and give the owner a task. A temporary Meta error is retried by the queue first.                                                                                                                                                                               |
| Same form submitted twice                          | The existing submission-id check processes it once. The first reply must also be idempotent per submission.                                                                                                                                                                 |
| New enquiry within 24 hours of an automatic reply  | No second automatic reply. Add the note to the existing conversation and owner.                                                                                                                                                                                             |
| Someone who sent STOP earlier submits a new form   | Send the website confirmation email. Leadbase sends nothing automatically and does **not** lift the suppression. The owner gets a task to confirm with the customer by email, then lifts it by hand (audited). Reason: anyone can type another person's number into a form. |
| Chose Phone but messages on WhatsApp               | The window opens and the AI or team replies. This never adds WhatsApp permission for templates the business starts.                                                                                                                                                         |
| Chose WhatsApp, then writes "please call me"       | The owner records a call consent, source "customer asked on WhatsApp", linked to that message.                                                                                                                                                                              |
| Ticked the updates box and chose WhatsApp or Phone | Marketing goes by email only.                                                                                                                                                                                                                                               |
| Customer replies to the confirmation email         | It reaches the team mailbox. A written reply renews the enquiry basis.                                                                                                                                                                                                      |
| Customer never responds                            | WhatsApp: one template follow-up. Phone: 2 calls plus 1 email. Email: 1 reply. Then stop, and the lead goes to Nurture or Lost.                                                                                                                                             |

## 3. Why these decisions (evidence)

- **Opt-in for WhatsApp.** Meta requires a clear statement that the person is opting in, the business name, and compliance with local law. A website form is a listed method. The form notice and the stored wording meet this.
- **Template category.** Meta's Utility use case "Continue a conversation on WhatsApp" fits `enquiry_whatsapp_reply`, but only when the user asked to move the conversation to WhatsApp, which choosing WhatsApp on the form is. Meta moves a template to Marketing on its own if it reads as marketing. A Utility send costs ₹0.115 and a Marketing send ₹0.8631.
- **Editing templates.** Meta cannot change the category of an approved template by editing it, and approved templates can be edited only once in 24 hours and 10 times in 30 days.
- **Delivery failure.** Error 131026 arrives mostly in the status webhook, after a 200 response with a message id.
- **DPDP.** Section 6 requires consent that is free, specific, informed and unambiguous, so the marketing box must name its one channel. Section 7(a) covers the confirmation email. Rule 3 (notice: standalone, itemised data, specific purpose, withdrawal as easy as giving consent) comes into force about 13 May 2027, so the notice and privacy policy must meet it by then.
- **Template wording.** The 29 Nov text read as formal, old-style language. The rewrite uses everyday words and common English words in the local script, and matches the Government of India's own guidance for Hindi (Department of Official Language, O.M. 13017/1/88-OL(C), 27 Apr 1988, and its 2011 circular).

## 4. What is done

Merged to `main` in PR #30, commit `f3366a0`:

- MASTER-PLAN §3.5 (single required choice, new updates label, email-only marketing) and §11.1 steps 5 to 10 (the reply flow), and the deferred-list rows for this work.
- `docs/website-form/README.md`: merge timing and the two wording changes still to add.
- `docs/whatsapp/templates.md` and `backend/src/modules/templates/seed-data.ts`: all 20 templates reworded, footers shortened, layout cleaned.
- `backend/src/modules/templates/service.ts` and `backend/src/cli.ts`: `seed()` returns `{ created, refreshed }` and updates drafts with status `DRAFT` and no `metaTemplateId`. Nothing Meta has seen is changed.
- Tests in `backend/test/whatsapp.test.ts` for the seed refresh and for Meta's length limits, and a one-line fix in `backend/test/ai-calls.test.ts` (the on-start hook compares consent expiry with the real clock, while the test used a fixed November date).
- Checks passed on that branch: format, lint, typecheck, all backend and package tests, build, and the CI deploy.

## 5. What exists already in the code (Verified)

| Capability                                                                                                            | Where                                                                              |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Form webhook: signature check, duplicate submission handling, contact, lead, consents, owner assignment, notification | `backend/src/webhooks/website-form.ts`                                             |
| Consent planning, expiry and renewal                                                                                  | `backend/src/modules/consent/rules.ts`, `service.ts`                               |
| STOP on every channel, suppression check, per-channel badges                                                          | `consent/service.ts` (`stopAll`, `isSuppressed`, `badges`)                         |
| Send a template by hand: needs APPROVED, filled variables, a `whatsapp` consent or an open window, not suppressed     | `backend/src/modules/whatsapp/service.ts` (`sendTemplate`, around line 606)        |
| 24-hour window, opt-out keywords, handoff rules, variable and template checks (pure functions)                        | `backend/src/modules/whatsapp/rules.ts`                                            |
| Delivery status from Meta (marks a failed message and stores `code: title`)                                           | `whatsapp/service.ts` (`applyStatus`, around line 542)                             |
| Background jobs and delays                                                                                            | `backend/src/lib/queue.ts` (pg-boss), `jobHandlers` in `backend/src/services.ts`   |
| Creating tasks                                                                                                        | `backend/src/modules/activity/service.ts` (a `tx.task.create` helper near line 84) |
| Call-attempt limit and callback tasks                                                                                 | `backend/src/modules/dialer/service.ts`                                            |
| Mailer (Microsoft Graph sendMail from a no-reply sender; no unsubscribe)                                              | `backend/src/lib/mailer.ts`                                                        |
| Budget caps                                                                                                           | `backend/src/modules/budget/service.ts`                                            |

## 6. What is pending

The local code work described below is complete. The remaining items are production setup, legal/provider review and live acceptance. The automatic follow-up delay is 24 hours, replacing every older two-day reference.

### 6.1 Leadbase build

Branch from `main`: `fix/whatsapp-auto-reply`. Do not build on `fix/ui-redesign`.

**1. Trigger.** In `website-form.ts`, after the transaction commits, enqueue a job when the reply choice is WhatsApp. Never send inside the transaction. Make the job idempotent per submission id.

**2. The first reply.** Add a method such as `sendFirstReply` in `whatsapp/service.ts` that:

- runs the checks in section 2.4, as a pure decision function in `rules.ts` that returns "send template", "send free message" or "task, with the reason", so it can be unit-tested,
- sends `enquiry_whatsapp_reply` in `en`, using `fillTemplate` for the stored copy and the same send-and-record path the manual send uses,
- records the message as sent by `system`, not `user`.

**Known trap (Verified in code):** `sendTemplate` creates a missing conversation with `status: "human"` and the acting user as assignee. If the automatic reply reused it, the customer's reply would go to a person with no AI answer (§11.2 step 4). The automatic reply must create or keep the conversation in `ai` mode. Likewise do not use `sendText` for the window-open case, because it switches the conversation to human mode. Call the underlying send-and-record path directly.

**3. Clean variables.** Add a pure function in `rules.ts` for the first word of the name (strip `\n`, `\t`, repeated spaces) and for the service value. Use the service display names that already exist in shared code if present (check `packages/shared`); otherwise one service uses its readable name and anything else becomes "your project".

**4. One follow-up.**

- Schedule a delayed job 24 hours after the first reply.
- Send `enquiry_follow_up` only if there has been no inbound message since, the contact is not suppressed, an active `whatsapp` consent exists, and the template is approved.
- Guarantee "once" with the additive `whatsapp_auto_sends` ledger and its unique `(leadId, kind)` key. `Message.templateName` and `sentBy` record the outbound message.
- Keep the 24-hour delay as `FOLLOW_UP_DELAY_MS` in `rules.ts` with a unit test.

**5. Owner tasks (fallbacks).** Each creates one task for the lead owner with a clear title, using the existing task helper:

| Trigger                                                                                            | Task                                                                           |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Any check in 2.4 blocks the automatic reply                                                        | Reply to this WhatsApp lead by hand, with the reason                           |
| Meta reports 131026 for an outbound template (`applyStatus`)                                       | Email the customer from the team mailbox: WhatsApp could not reach this number |
| The form arrives for a suppressed phone or email                                                   | Confirm by email before lifting the suppression. Leadbase does not lift it     |
| 2 unanswered call attempts for a Phone-call lead (hook where the dialer reaches the attempt limit) | Send the customer one email from the team mailbox                              |

Check how `website-form.ts` treats a suppressed number today: it has no suppression handling, and sends are blocked only later by `isSuppressed`. Add the check and the task there.

**6. Tests (MASTER-PLAN §16 scope: business rules, security, integrations, main flows).**

- Unit: variable cleaning; the decision function (every blocking reason, window open, window closed); follow-up eligibility; the 24-hour constant.
- Integration, with Meta faked as in `backend/test/whatsapp.test.ts`: a WhatsApp-choice form sends exactly one template and leaves the conversation in `ai` mode; the customer's next message gets an AI answer; a Phone or Email choice sends nothing; a suppressed number sends nothing and creates the task; an unapproved template, an exhausted budget and a recent automatic reply each create the task; a duplicate submission sends once; an open window sends a free message; the follow-up sends once and only without an inbound reply; a 131026 status creates the task; a suppression is never lifted by a form.
- No new screens, so no new Playwright spec is required. Run the existing specs and axe anyway.

**7. Done check for this branch.** `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e` including axe. Then update MASTER-PLAN §21 and the deferred rows from "fix branch before go-live" to done, and tell the owner to push the one branch, open one PR and squash-merge it.

### 6.2 Website change

Repo: the website (Next.js). Two local copies exist and both are at `master` commit `5942d66` of 26 Nov 2026 with no local edits: `C:\Workspace\aeterna-tech-labs-7` and `C:\Workspace\LEADBASE-PROJECT\aeterna-tech-labs`. The owner calls the first one "the project". Which one is canonical, and its correct GitHub address, is open question 1.

Work, on a branch `feat/leadbase-form` created from the latest website `master`:

1. Apply the existing changes from `docs/website-form/website-form.patch` (built against `5942d66`): the required single reply choice with radio buttons, the notice, the optional updates box, the signed post to Leadbase (`src/lib/leadbase.ts`), the `wa.me` link (`src/lib/whatsapp.ts`), the wording and version file (`src/content/consent.ts`), `.env.example` and the tests. If `master` has moved, resolve conflicts. The patch README lists every file.
2. Change the confirmation email in `src/lib/acknowledgement-email.ts` to name the chosen channel and the partly hidden number (section 2.3). Pass the reply choice and phone into it.
3. Change the updates label to "Also email me occasional news about Aeterna Tech Labs services. I can unsubscribe at any time." and bump `version` in `src/content/consent.ts`. Leadbase stores the text and version with every consent as evidence.
4. Add tests for the email wording per channel.
5. Run the website's own checks: `npm run lint`, `typecheck`, `format:check`, `npm test`, `npm run build`, `npm run test:e2e`.
6. Test on a throwaway clone or the branch itself. Never leave half-applied changes on `master`.

Merge timing: **the owner wants everything finished now, with no waiting for go-live.** Because the patch shows Phone call and WhatsApp as soon as it is merged, see open questions 2 and 3 first.

Live-site check (Playwright, 11 Dec 2026): the live quote form still has no reply choice and says "We only use your details to reply to your enquiry".

### 6.3 Owner-only tasks (cannot be done in code)

Never ask for secrets in chat and never print them. They live in `backend/.env` locally and `/opt/leadbase/.env` on the server.

1. **WhatsApp production number:** Meta business verification, a new phone number not already used on WhatsApp (not the Sarvam or Vobiz number), and a payment method in Meta billing.
2. **Production provider keys** in `/opt/leadbase/.env`: Meta, Gemini, Sarvam, Vobiz. Then move the Meta, Sarvam and Vobiz webhooks from the dev tunnel to `https://leadbase-api.aeternatechlabs.com` (for Meta: `/webhooks/meta`, subscribe to `messages`, `message_template_status_update`, `template_category_update`).
3. **Seed the new template text on production.** The production database holds the 20 old drafts from 1 Dec, never sent to Meta. Run `seed-whatsapp` on the server so they take the new text (`docs/runbooks/deploy.md` says `prisma db seed` runs on every deploy but does not say the same for `seed-whatsapp`, so run it manually and confirm the result line reports refreshed drafts). The development database already submitted the 29 Nov versions to Meta's test account, so the seed leaves those alone.
4. **Submit the 20 templates to Meta** from the Templates screen on the production account, then check the category Meta returns. The target is Utility. Meta classed 9 of the old texts as Marketing on the test account. If a new one comes back Marketing, request a category review in Meta Business Support or reword it.
5. **Vobiz written confirmation** of the number series for enquiry follow-ups and existing clients (and the A2P position). Until it arrives, "Team calls to real customers" and "AI calls to real customers" stay off.
6. **Vercel (website project, Production):** `LEADBASE_FORM_URL=https://leadbase-api.aeternatechlabs.com/webhooks/website-form`, `WEBSITE_FORM_SECRET` (copy it server to server, never through chat; steps are in `docs/website-form/README.md`), and `NEXT_PUBLIC_WHATSAPP_NUMBER` once the production number exists. Then redeploy.
7. **Lawyer review:** the notice wording, consent wording, the updated privacy policy (naming Meta, Google, Sarvam, Vobiz and Microsoft as processors), call classification and recording notice, and whether enquiry consents must be registered in TRAI's Consent Register.
8. **Native-speaker review** of the hi, kn, ta and te templates (owner: "will check later"). If a text changes before it is submitted to Meta, edit `docs/whatsapp/templates.md` and `seed-data.ts` together and rerun the seed.
9. **Before the first marketing email:** choose a mailing tool with an unsubscribe link in every email that withdraws the promotional consent in Leadbase.

## 7. Settled implementation decisions and owner-only work

1. **Website repo:** verified at `C:\Workspace\aeterna-tech-labs-7`, branch `feat/leadbase-reply-form`, remote `github.com/arun-aeterna/aeterna-tech-labs`.
2. **Phone call stays visible:** the owner decided on 18 Dec 2026 that all three channels remain visible. The code creates the owner email task after two unanswered website Phone-call attempts; it does not hide the choice behind a feature flag.
3. **WhatsApp stays visible:** the WhatsApp choice remains visible. `NEXT_PUBLIC_WHATSAPP_NUMBER` hides only the direct `wa.me` button. The production website must not be deployed until the Leadbase automation, production number and approved templates are ready because the receipt promises a WhatsApp message in a moment.
4. **Production remains pending:** Meta verification, number and billing, provider credentials, template approval, server and website environment variables, legal review, and live acceptance remain owner-only. No production setup or live customer test was performed.

## 8. Working rules for the agent

- Follow `CLAUDE.md`. One branch per fix from `main`, named `fix/<topic>`. Small commits, Conventional Commits, lowercase imperative, no AI attribution. Never push; the owner pushes, opens one PR and squash-merges.
- Run format, lint, typecheck, tests and build before each commit, and do not hide exit codes behind pipes.
- Shell is PowerShell on Windows 11. Local PostgreSQL 17 runs natively.
- Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/`.
- Do not change or mention the unrelated CRM named in `CLAUDE.md`.
- The owner prefers short, one-at-a-time steps and single-line terminal pastes, with no optional extras.
- Check `git branch --show-current` first. On 17 Dec 2026 the working tree was on `fix/ui-redesign`, 21 commits ahead of `main`, with three untracked folders (`docs/ui-overhaul/`, `lb-ref/`, `lb-ref2/`) that belong to the owner. Leave them alone.

## 9. Sources

- Meta, get opt-in: https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in
- Meta, template categorization: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization
- Meta, template management (edit limits): https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management
- Meta, error codes (131026, 131047, 131049): https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
- Meta, per-user marketing limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits
- DPDP Act 2023, section 7: https://indiankanoon.org/doc/62814281/
- DPDP Rules 2025, Rule 3: https://dpdprules.org/rules/3
- Department of Official Language, simple Hindi, O.M. 13017/1/88-OL(C): https://rajbhasha.gov.in/sites/default/files/13017-27apr88eng.pdf
