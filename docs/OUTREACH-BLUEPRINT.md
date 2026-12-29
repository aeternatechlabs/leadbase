# Leadbase outreach blueprint (final)

Date: 25 December 2026. Owner-approved direction from the 25 Dec 2026 discussion.

## 0. Rules for using this document

- **This blueprint is final.** It replaces `docs/OUTREACH-AUTOMATION-FINAL.md` (moved to `docs/archive/` in phase O1). Where `docs/MASTER-PLAN.md` says something different about sourcing, assignment, calling numbers, AI calls, email, WhatsApp, website enquiries or n8n, this blueprint wins.
- **No n8n.** MASTER-PLAN Phase 7 (n8n) is cancelled. Every scheduled job runs in the existing pg-boss worker (phase O4 moves the §14 jobs there).
- **Reuse first.** Reuse existing functionality wherever possible and implement only the missing features and necessary fixes. No rebuilding of working integrations (Apify, Sarvam, Meta, Vobiz, Plivo, R2, Microsoft Graph mail). Extend the module, job, page or function listed in §10.1 instead of adding a parallel one. If existing code turns out not to work, fix it in place.
- Build order: phases O1 to O6 (section 10), one chat per phase, one branch per phase, each branched from the one before and merged into `main` once, after O6. Phase 8 (Outlook booking) and Phase 9 (go-live) in MASTER-PLAN come after O6.
- "Code:" marks a fact read in this repository on 25 Dec 2026. "Web:" marks a fact checked in an official or provider source on 25 Dec 2026.

## 1. Final decisions

| #   | Topic                            | Decision                                                                                                                                                                                                                                                                                                                                  |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Operations                       | Four independent outreach operations: **human lead generation**, **AI calls (Sarvam)**, **cold email**, **WhatsApp (inbound and consented only)**. Website enquiries are a separate inbound flow. Each operation has its own settings, budget, schedule and on/off switch.                                                                |
| 2   | Automation platform              | pg-boss worker in Leadbase. No n8n or any other automation tool.                                                                                                                                                                                                                                                                          |
| 3   | Calling numbers                  | Two numbers per provider: ordinary and 140-series. Promotional calls use the 140 number when it is set, otherwise the ordinary number when the owner's switch "Use ordinary number until 140 is ready" is on. Service calls always use the ordinary number. (section 2)                                                                   |
| 4   | Allocation across business lines | Percentage shares per employee. Line order is priority, used only for rounding and redistribution.                                                                                                                                                                                                                                        |
| 5   | Sourcing schedule                | Plan and buy at 18:30 on the previous working day, top up at 07:00, assign at 09:00, small top-up at 12:30. Buffer 15%.                                                                                                                                                                                                                   |
| 6   | One business, one operation      | A business is worked by one operation at a time. Duplicate checks at import cover every operation.                                                                                                                                                                                                                                        |
| 7   | Cold email provider              | 1 YesBoxes mailbox ($2.50 a month) on 1 separate domain bought on Spaceship (₹360 a year). Leadbase sends through SMTP and reads replies through IMAP. Web: YesBoxes's acceptable use page says "Cold email is allowed here." CobrazoTech, DNSExit, Mailtrap, Zoho and Brevo forbid unsolicited or bulk email. Backup provider: Mailpool. |
| 8   | Microsoft 365                    | Never sends cold email. It keeps sending staff mail and Leadbase system mail.                                                                                                                                                                                                                                                             |
| 9   | WhatsApp                         | The existing number, app and account stay. No cold WhatsApp. Promotional templates go only to contacts with a written WhatsApp opt-in.                                                                                                                                                                                                    |
| 10  | Website confirmation email       | The website already sends it. Leadbase does not send a second one. Code: the comment at `backend/src/webhooks/website-form.ts:75-76` and `docs/website-form/README.md` (website file `src/lib/acknowledgement-email.ts`).                                                                                                                 |
| 11  | Change requests from employees   | An employee presses "Request a change" on their Prospects page, which shows their own targeting read-only. That creates a task for their team's managers, who edit the profile on Lead sourcing → Employees. There is no approval engine.                                                                                                 |
| 12  | Testing per phase                | Owner decision, 25 Dec 2026: tests only for business rules, security and integrations. Format, lint, typecheck, the full unit and integration suite, and build run once at the end of each phase. Only the Playwright specs listed for the phase run, with axe on the pages it changed. The full e2e suite runs once, before go-live.     |

## 2. Calling numbers (every provider)

### 2.1 Where numbers are kept

**Settings → Calls → Numbers** shows one row per provider:

| Provider | Ordinary number                                                                  | 140-series number                                                                                           |
| -------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Vobiz    | `VOBIZ_CALLER_ID` on the server (shown read-only)                                | Typed in this screen. Checked against the Vobiz account, as the code does today.                            |
| Plivo    | `PLIVO_CALLER_ID` on the server (shown read-only)                                | Typed in this screen.                                                                                       |
| Sarvam   | `SARVAM_AGENT_NUMBER` and `SARVAM_CONNECTION_ID` on the server (shown read-only) | Connection ID and number typed in this screen. A Sarvam 140 number comes through a Plivo or SIP connection. |

- The 140 fields accept only `+91140…`. The `VOBIZ_CALLER_ID_140` and `PLIVO_CALLER_ID_140` env variables and the 140 fields in Settings → Lead sourcing are removed. The migration moves any value saved in Settings → Lead sourcing to this screen.
- Each ordinary number has a **promotional daily cap**. The default is 200 calls a day per number.

### 2.2 Which number a call uses

Every call type and every AI campaign has a **purpose**:

- **Promotional:** prospect calls in Automatic mode, the "Sales outreach" call type, and AI calls to prospects.
- **Service:** website enquiries inside their 7-day basis, existing clients, callbacks they asked for, inbound calls, AI calls to enquiries or existing clients, and every other call type.

| Purpose     | Number used                                                                                                                                                                                                                                                                                  |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service     | Always the ordinary number                                                                                                                                                                                                                                                                   |
| Promotional | 1. The 140 number, if one is set. 2. Otherwise the ordinary number, if **Settings → Compliance → "Use ordinary number until 140 is ready"** is on. 3. Otherwise the call is blocked with the reason "No 140-series number. An admin can allow the ordinary number in Settings → Compliance." |

- The switch is for admins only. It needs a recent sign-in, it is off by default, and every change is audited.
- **"Prospect calls"** can be turned on when a 140 number is set **or** the switch is on. This replaces today's rule that requires a 140 number. Code: `backend/src/modules/crm/routes.ts:456-458`.
- Automatic Sarvam prospect programmes require a 140 number and its matching provider connection. The ordinary-number switch does not enable these programmes.
- The Vobiz 140 hours (09:00–21:00) apply only to calls that actually use the 140 number.
- **Manual mode** (agents' own phones) is not affected. It still needs "Manual prospect calls".
- Every call record stores the number and series it used. Reports show promotional calls made from ordinary numbers.

### 2.3 Protecting ordinary numbers

- Promotional calls stop on a number when it reaches its daily cap.
- **Auto-pause:** if a number has made at least 30 promotional attempts today and fewer than 5% connected, Leadbase pauses promotional calls on it until the next day and alerts admins. Service calls continue.
- Leadbase never rotates numbers to avoid carrier flagging.
- The risk the owner accepts: TRAI treats promotional calls from ordinary numbers as unsolicited commercial calls. The penalty is a 15-day bar on all company lines, and 1 year on a repeat. Web: TRAI TCCCPR Second Amendment (12 Feb 2025) and Third Amendment (18 Sep 2026). The 140 number with DLT registration remains the target.

## 3. Human lead generation

### 3.1 What exists (code)

- `workloadFor` (`backend/src/modules/sourcing/unified/workload.ts:34`) is the single capacity calculation. Manual assignment, distribution, Get more (`sourcing/service.ts:6339`), transfers and reports all use it. It handles today, the next working day and chosen dates, carryover, pre-assignment, and the rule that a used daily slot is never refunded. **Keep it as the only capacity calculation.**
- Get more already stays within the room `workloadFor` returns. The `getMoreMax` setting and the `getMoreAllowance` rule in `sourcing/rules.ts` are called only by their own unit test, so remove them.
- Gaps to fix:
  - Holding capacity is a single company-wide setting, off by default.
  - The team-lead limit is chosen by role name (`workload.ts:43`).
  - The daily limit is split evenly across lines (`service.ts:6346`).
  - Teams have only a name. There is no leave calendar.
  - The morning refill ignores each employee's targeting and the existing pool.
  - Distribution runs at 09:30.

### 3.2 Teams (Settings → Teams)

- Admins manage teams in Settings → Teams (admin-only, `users.manage`).
- A team has:
  - name and active or inactive;
  - **managers** (one or more users);
  - an office location, shown only and never used for targeting;
  - **defaults**: daily allowance (100), holding capacity (200), shift (09:00–17:00) and working days (Mon–Sat).
- Deactivating a team stops new assignments. Its members keep the prospects they already hold until a manager moves or returns them.
- Moving an employee to another team changes their manager and reporting only. Their prospects stay with them.
- The "team" permission scope covers the user's own team and the teams they manage.
- No team names or counts are fixed in code. A new active team and its eligible members join the daily cycle automatically.

### 3.3 Business lines (Settings → Lead sourcing → Business lines, the existing section)

- Lines stay as data, so a new line needs no code. PagarBook is added here by an admin.
- Each line gets a **catalogue**:
  - industries, each with a name, search keywords and optional Google categories;
  - products and services;
  - the website rule that already exists (any, with or without a website).
- **Seed:** on first migration, each line's catalogue gets one industry per distinct search term already used in that line's saved searches. Admins then edit it.

### 3.4 Employee profile (Lead sourcing → Employees, a new page)

- Users with `sourcing.manage` open it. Admins and Managers (all scope) see every employee. Team leads (team scope) see the members of their own team and of the teams they manage. Nobody edits their own profile except an admin.
- The profile cannot live in Settings → Users, because that page needs `users.manage`, which can never be granted to a role other than Admin (`packages/shared/src/permissions.ts`).

| Field                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Languages                         | Already exists (`workingLanguages`)                                                                                                                                                                                                                                                                                                                                                                                                        |
| Business lines                    | Ordered list: the order is priority. Each line has a **share %**, and the shares total 100.                                                                                                                                                                                                                                                                                                                                                |
| Targeting per line                | States, each either the whole state or chosen districts (a city is chosen through its district: Bengaluru is Bengaluru Urban, Hubballi is in Dharwad); industries from the line's catalogue; extra keywords; website preference (defaults to the line's rule). **No states chosen means any location, and no industries chosen means all industries**, so current employees keep receiving prospects until a manager sets their targeting. |
| Daily allowance                   | Defaults to the team's                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Holding capacity                  | Maximum untouched prospects held. Defaults to the team's.                                                                                                                                                                                                                                                                                                                                                                                  |
| Shift and working days            | Default to the team's                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Leave dates                       | No prospects are planned or assigned on these days                                                                                                                                                                                                                                                                                                                                                                                         |
| Automatic sourcing and assignment | On or off. Replaces "sourcing paused".                                                                                                                                                                                                                                                                                                                                                                                                     |
| Change request                    | The employee sees their own targeting read-only on their Prospects page. "Request a change" creates a task for their team's managers, or for the admins when the team has no manager.                                                                                                                                                                                                                                                      |

- **Language suggestions:** a table in Settings → Lead sourcing maps languages to states:
  - Kannada → Karnataka
  - Telugu → Telangana, Andhra Pradesh
  - Tamil → Tamil Nadu
  - Hindi → (empty)
  - English → (empty)

  The table is editable. Picking a language fills in suggested states in the form. Language is never a matching filter and is never stored as a customer's language.

- **Districts:** both tables come from data.gov.in's current "All India Pincode Directory till last month" file (its fields include `pincode`, `district` and `statename`). Do not use the older `all_india_pin_code.csv`, which still lists Telangana under Andhra Pradesh.
  - The list of districts in each state goes in `packages/shared`, for the forms. Code: `packages/shared/src/india.ts` has only states today.
  - The pincode → district map goes in the backend only, so the frontend stays small. It gives every prospect its `district` (section 3.6). Existing prospects are filled in from their stored `pincode`.
  - The raw CSV is never committed; only the generated tables are.
- **When changes apply:** at the next planning run. Owned prospects and scheduled work never change. If tomorrow's plan is already fixed, changes start the working day after.
- Team leads stop being a special case. A team lead's allowance is set on their profile. The migration copies today's team-lead limit into it.

### 3.5 Allocation rules (pure functions with unit tests)

1. **Split by share** using the largest-remainder method, so the total always equals the room. Ties go to the higher-priority line.
   - Example: 150 × 65/35 gives 97.5 and 52.5, which become **98 + 52**.
2. **Slots already used** on that day (manual assignments, pre-assignments) count against their own line first.
3. **A line short of stock** passes its slots to the employee's other lines in priority order. Only prospects matching that employee's targeting are used, and targeting is never relaxed. Anything still unfilled is reported as a shortage.
4. **Missed slots are not owed later.** Carryover counts toward holding capacity, not toward a new day's slots. This is the existing `workloadFor` behaviour.
5. **Room** = min(allowance − slots used that day, holding capacity − untouched held), never below 0. This is the existing formula, now with per-employee values.
6. **Untouched** means assigned with no call attempt by anyone, ever. Phase O2 checks `workloadFor` and the reports against this definition and fixes any gap. Commit `0e0b42b` worked on this.

### 3.6 Matching a prospect to an employee

A prospect matches when all of these are true:

- its line is one of the employee's lines;
- its state and district are inside that line's targeting (the district comes from the postal code, or else from the cell that found it; a prospect with no known district matches only whole-state targeting);
- its industry is one of the employee's industries for the line (or the employee chose none);
- it passes the website preference;
- it is in the pool and belongs to the human operation;
- the employee is not one of its previous owners.

Prospects imported before the catalogue existed have no industry. They match any industry in their line.

### 3.7 The daily cycle (IST, working days only, holidays skipped)

Times are editable in Settings → Lead sourcing. These are the defaults.

| Time                              | Job               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 18:30 on the previous working day | **Plan**          | For every eligible employee for the next working day (team active, automatic on, not on leave, working that day): <br>1. Room from `workloadFor`. <br>2. Line quotas. <br>3. A **dry run** of the real assignment code against the pool, where each prospect is counted for one employee only. <br>4. The unfilled quota is the **shortage**; add 15% buffer. <br>5. Turn the shortage into **search cells** and start Apify runs. |
| 07:00                             | **Top-up**        | Plan again, so leave, new employees and failed runs are taken into account. Failed runs get one retry. Buy only the shortage that remains.                                                                                                                                                                                                                                                                                         |
| 09:00                             | **Assign**        | The real assignment, with the same code as the dry run. Recycling runs first (existing).                                                                                                                                                                                                                                                                                                                                           |
| 09:00–17:00                       | **Work**          | Employees call during their shift, only inside the calling hours (outbound hours ∩ shift, 10:00–17:00 by default). Get more works only during the employee's own shift and fills the room left today.                                                                                                                                                                                                                              |
| 12:30                             | **Midday top-up** | Only if the human pool is below the buffer.                                                                                                                                                                                                                                                                                                                                                                                        |

- **When each operation plans:**
  - human: only while "Prospect calls" or "Manual prospect calls" is on (the existing refill rule);
  - AI: only for active programmes;
  - email: only for active campaigns.

  All three also need `APIFY_TOKEN` and the Apify webhook URL to be set.

- **A search cell** is one line, one industry's keywords and one district. Apify gets the keywords as its search terms and "{district}, {state}, India" as `locationQuery` (the existing actor input). If Apify cannot resolve the location, the run fails and the Daily plan page shows the reason for that cell.
  - Employees whose targeting overlaps share the same cell, so the business is bought once.
  - A completed cell waits **90 days**. If a successful search reaches its requested place limit and falls short of usable stock, a later working-day plan can make one deeper search in that cell. The deeper request must fit the run cap. Duplicate and relevance checks still apply to every result.
  - A cell whose share of new unique places falls below **20%** rests for **180 days** ("exhausted").
  - Cells that produced interested prospects are bought from first.
- **Run size:** shortage ÷ the cell's historical usable rate (0.6 when there is no history), within the per-run cap.
- **Safety:**
  - Runs start in parallel up to **max parallel runs** (default 3).
  - Each run checks the monthly human-sourcing budget under a lock (existing logic).
  - A run stuck in `starting` or `importing` for 10 minutes is marked failed, its held budget is released and admins are alerted (old fix A2).
  - The worker revisits unsubmitted cells left waiting on budget or a shared run slot after 15 minutes. It recomputes demand before starting a run. Scheduled AI and email searches reserve at most $1 each.
- **Import** keeps the existing checks: place ID, phone and domain duplicates; existing CRM contacts; suppression; closed places; no phone. It also checks for duplicates **across operations** (section 6.2).
  - Human and AI cells need a phone.
  - Email cells need a usable email instead (section 5.3); a phone is optional.

### 3.8 Fair assignment

- Assignment runs in rounds. In each round, every employee who still has room takes one matching prospect.
- The employee with the fewest matching prospects picks first.
- Each prospect is locked to one person when taken, under the existing `sourcing.distribute` advisory lock.
- So employees with broad targeting cannot take everything before employees with narrow targeting get their share.

### 3.9 Other rules

- **Manual Find → View → Assign** (the company search) stays as it is, and so do manager assignment for today, the next working day or a date, transfers and Rebalance. All of them go through `workloadFor`.
- **Return to pool:**
  - the owner is cleared and the attempt history kept;
  - it is never handed back to a previous owner (the existing `previousOwnerIds` rule, as in 3.6);
  - the used slot is not refunded.
- **Suitability tags:** facts shown on each prospect. They help employees pick the pitch and never reject a prospect.
  - "No website": no website, or only a social or listing page (the existing shared-host list). This suggests website building.
  - "Has website": its own website. This suggests CRM, automation or SEO.
  - "100+ reviews": a busy business that handles many enquiries.
  - The **industry** from the catalogue (for example "Security services" in PagarBook). The catalogue is built per product, so the industry already says why the business fits.
- **Learning:** the Outreach report shows the interested and converted rate for each line, industry and district. A cell with 200 calls and no interested prospect is flagged for a manager. It is never dropped automatically.
- **Failure reporting:** the **Daily plan** page shows, for each team and employee:
  - allowance, carryover, pre-assigned, filled from the pool, bought and short;
  - the reason for any shortage (no cells left, budget used up, run failed, partial result).

  Admins and managers get in-app alerts for shortages, failed runs and the budget.

### 3.10 Example

**Setup:**

- Teams: **Lead Gen – Bengaluru** (10 people) and **Lead Gen – Belagavi** (new).
- Employees:
  - **Asha:** Kannada, Tech Labs 100%, Bengaluru Urban and Mysuru, clinics, salons and coaching, no website, allowance 150.
  - **Kiran:** Kannada, Tech Labs 100%, Bengaluru Urban, clinics, allowance 120.
  - **Ravi:** Telugu, Tech Labs 65% and PagarBook 35%, Telangana and Andhra Pradesh whole states, allowance 150. His manager pre-assigned 20 prospects for tomorrow.
  - **Meena:** Tamil, PagarBook 70% (first) and Tech Labs 30%, Chennai and Coimbatore, allowance 120.
  - **Priya (new, Belagavi):** Kannada and Hindi, Tech Labs 60% and PagarBook 40%, Belagavi and Dharwad districts, allowance 100.

**At 18:30:**

- Demand is 1,320 slots. Carryover and pre-assignments cover 310, so Ravi's room is 130.
- The dry run fills 640 from the pool. Asha and Kiran share the "Bengaluru Urban, clinics" cell, and each prospect counts once.
- The shortage is 370, and with the buffer the target is 426.
- About 710 places are bought across 9 cells. The other 13 cells had enough.
- A Coimbatore run fails and is retried at 07:00.

**Priya:** she joins the cycle on the evening her profile is saved. Her 100 slots become 60 Tech Labs and 40 PagarBook. Belagavi PagarBook has only 25 prospects, so 15 slots move to her Tech Labs targeting.

**Meena:** her manager changes PagarBook to 50%. It applies from the next plan, and her current prospects stay with her.

**Employees** open Prospects → Start calling and save an outcome for each call. "Interested" converts the prospect to a CRM lead.

## 4. AI calls (Sarvam), separate from the human team

### 4.1 What exists (code)

- Already built:
  - campaigns from a CSV or XLSX upload, or from selected leads;
  - checks before each call;
  - the Sarvam API, the on-start and on-end hooks (signed and de-duplicated), and outcome mapping;
  - recordings and transcripts in R2;
  - one retry placed by Leadbase;
  - a daily budget cap (₹500).
- Prospects are rejected today ("Scraped prospects are for manual outreach only").
- **No call has ever connected:** every call rings 2–4 seconds and ends as `no_answer`, including from Sarvam's own dashboard. The attempt IDs are `01a226e4-68c8-77fc-a39c-8f4b3000b1a7` and `01a226e9-0a45-72e5-8b71-bda8d685e1b0`. The owner chases Sarvam support (section 11).

### 4.2 Settings → AI (existing page, new "AI calls" section)

**Operation settings:**

| Setting                         | Default                                  | Range                                                                                                                                                                                                                          |
| ------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Daily AI budget                 | ₹1,500                                   | ₹0–₹50,000. This is today's "Sarvam daily cap", renamed; production keeps its saved value until changed. Each row holds ₹19.50 (a 5-minute call) until its result arrives, so ₹1,500 covers 50 new numbers plus their retries. |
| Maximum attempts per number     | 2                                        | 1–3                                                                                                                                                                                                                            |
| Hours between attempts          | 24                                       | 4–72                                                                                                                                                                                                                           |
| Calling days and hours          | The outbound hours (Mon–Sat 10:00–19:00) | Can only be narrower                                                                                                                                                                                                           |
| Monthly sourcing budget (Apify) | $20                                      | Any                                                                                                                                                                                                                            |

**Programmes** (one or more; usually one per business line):

| Field                     | Notes                                                                                                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name and business line    |                                                                                                                                                                                                     |
| Targeting                 | States and districts, industries, and website preference, using the same form as employee targeting                                                                                                 |
| Languages                 | Starting language and allowed languages. The Sarvam agent switches language when the caller asks. Leadbase supports en, hi and kn today; O6 adds ta and te after confirming them in docs.sarvam.ai. |
| Sarvam app ID and version | Defaults to `SARVAM_APP_ID` and `SARVAM_APP_VERSION`                                                                                                                                                |
| Daily new numbers         | Default 50                                                                                                                                                                                          |
| On or off                 |                                                                                                                                                                                                     |

### 4.3 Daily flow (working days)

| Time            | What happens                                                                                                                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 18:30 and 07:00 | The planner (section 3.7) buys for each active programme: daily new numbers minus the matching numbers already in the AI pool, plus the 15% buffer. These prospects are marked `operation = ai`.                                                                                                                        |
| 10:00           | For each active programme, Leadbase builds today's list: new numbers up to the daily limit, plus retries due today. It runs every check (section 4.4) and the budget hold, then creates one Sarvam campaign that ends at today's calling end. This runs in a pg-boss job with progress shown, never in an HTTP request. |
| During the day  | Sarvam dials and paces itself within its account limits. Results arrive on the signed on-end webhook. Retries that fall due later the same day (a gap under 24 hours) are streamed into today's campaign by the existing retry sweep (`sweepRetries`).                                                                  |
| Calling end     | Rows not dialled become "Not dialled" and go back into tomorrow's list.                                                                                                                                                                                                                                                 |

Manual campaigns (upload or lead selection) stay for enquiries and existing clients. These are service calls and use the ordinary number.

### 4.4 Checks before each AI call

The first failing check is shown as the reason.

1. The number reads as a valid +91 number. Other countries are rejected.
2. It is not a duplicate in the list or in another running campaign, and it had no AI call in the last 24 hours.
3. It is not suppressed for `ai_call`.
4. **Prospect rule:** a prospect may be called only through an AI programme, and only if it belongs to the AI operation. Uploads and lead lists still reject prospects.
5. Basis:
   - programme rows: no consent needed, but the call is promotional, so section 2 decides the number;
   - other rows: an active `ai_call` consent, **or** an existing client with an active relationship basis.
6. Within the calling days and hours. Checked at launch and before each retry. Test numbers are exempt.
7. The attempt limit and gap.
8. "AI calls to real customers" is on, or the number is a listed test number.
9. Budget: the hold is written to `budget_ledger` under a lock, and the result settles it.

### 4.5 What each result does (programme prospects)

| Sarvam outcome                         | Leadbase                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| booked, callback, transferred          | **Interested.** The prospect becomes a contact and a lead in its line. Booked goes to the booked stage; the others to the first open stage. The owner is chosen by **Sales routing** (section 8.3), and the owner gets a task at the preferred time, or within the first-response deadline. |
| not_interested                         | Closed in that line, and never sourced again in it (existing duplicate rule)                                                                                                                                                                                                                |
| wrong_number                           | Closed in every line                                                                                                                                                                                                                                                                        |
| opted_out, or "stop" in the transcript | `consent.stopAll`: suppressed on every channel. Also added to Sarvam's DND list.                                                                                                                                                                                                            |
| voicemail, no_answer, busy, failed     | Retried at the next allowed slot that is at least the gap away. After the last attempt, closed as "Unreachable (AI)". Voicemail is not a connected call: no "spoke" note and no stage change.                                                                                               |
| Provider DND block                     | Closed in every line and never recycled                                                                                                                                                                                                                                                     |

### 4.6 Fixes included in phase O6 (from the code audit)

| ID  | Fix                                                                                                                                                                                                |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | An opt-out is never lost: suppress inside the same transaction, or redo it on retry                                                                                                                |
| S2  | A retry that falls on a non-calling day or a holiday moves to the next allowed slot instead of failing                                                                                             |
| S3  | Keep Sarvam's org-wide DND list in step with Leadbase suppressions                                                                                                                                 |
| S4  | Existing clients can be called on their relationship basis                                                                                                                                         |
| S5  | Rows Sarvam rejects show the reason. Undialled rows become "Not dialled".                                                                                                                          |
| S6  | Budget holds go in the ledger under a lock                                                                                                                                                         |
| S7  | Campaign summary: rows, attempted, connected, no answer, busy, failed, total and average minutes, outcome counts and cost. Plus a duration column, and campaign and cost columns in the Calls CSV. |
| S8  | The campaign table shows the latest attempt                                                                                                                                                        |
| S9  | Hours are checked at launch, not when the list is prepared                                                                                                                                         |
| S10 | The same number cannot be in two running campaigns                                                                                                                                                 |
| S11 | Voicemail is not counted as connected                                                                                                                                                              |
| S12 | Recording download backs off over hours, with a "Fetch again" button                                                                                                                               |
| S13 | The transfer field is labelled "Transfer during support hours (set in the Sarvam agent)"                                                                                                           |
| S14 | An unsupported language shows a warning on the row                                                                                                                                                 |
| S15 | Non-Indian numbers are rejected                                                                                                                                                                    |
| S16 | Launch runs in a pg-boss job                                                                                                                                                                       |
| S17 | Sarvam webhook events stuck as "received" are processed again by a sweep                                                                                                                           |
| S18 | Cancel marks undialled rows "Not dialled", and failed campaigns can be cancelled                                                                                                                   |
| S19 | An AI calls panel on the contact page                                                                                                                                                              |

### 4.7 Example

- **Management** creates the programme "Tech Labs – Karnataka clinics": Tech Labs; Karnataka, Bengaluru Urban and Mysuru; clinics and salons; starting language Kannada, allowed en, hi and kn; 50 new numbers a day. They keep the daily AI budget at ₹1,500.
- **Leadbase**, each working day:
  - buys about 58 AI prospects (50 plus the buffer);
  - launches the 10:00 campaign;
  - retries unanswered numbers the next calling day;
  - turns 3 interested results into leads for the sales team.
- **Sales staff** call those 3 leads.

## 5. Cold email, separate from calls

### 5.1 Setup (owner, once)

| Item     | Choice                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Domain   | One new domain, bought on Spaceship (₹360 a year). Its website redirects to `aeternatechlabs.com`.                                       |
| Mailbox  | 1 YesBoxes mailbox ($2.50 a month), in the name of a real team member who agrees to it. YesBoxes writes the SPF, DKIM and DMARC records. |
| Password | `COLD_EMAIL_PASSWORD_1` in `backend/.env` and `/opt/leadbase/.env`. A second mailbox later uses `COLD_EMAIL_PASSWORD_2`, and so on.      |

On 28 Dec 2026 the owner approved **Aeterna Tech Labs** as the company sender for `hello@aeternaconnect.com`. This mailbox uses that name in the From field and footer. Its templates omit `{{sender_first_name}}`.

### 5.2 Settings → Cold email

**Mailboxes:**

| Field                                  | Default                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address and sender name                |                                                                                                                                                                      |
| SMTP host and port; IMAP host and port | From YesBoxes                                                                                                                                                        |
| Password variable                      | `COLD_EMAIL_PASSWORD_1`                                                                                                                                              |
| Daily cap                              | 30 (range 5–50)                                                                                                                                                      |
| Ramp                                   | Allowed per day = min(cap, 5 × the number of weeks since the start date, counting the first week as 1). So 5 a day in week 1, 10 in week 2, and so on up to the cap. |
| Status                                 | Active, or paused with a reason                                                                                                                                      |

**Sending window:** Mon–Sat 10:00–18:00 IST. Holidays come from Settings → Hours. The window is editable.

**Monthly sourcing budget (Apify):** $10. **Monthly mailbox cost:** $2.50 per mailbox, entered for the reports.

**Campaigns** (one or more; usually one per business line):

| Field                  | Default                                                                                                                                                                                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Name and business line |                                                                                                                                                                                                                                                                                                    |
| Targeting              | States and districts, and industries. The website preference is always "with a website", because emails come from websites.                                                                                                                                                                        |
| Daily new businesses   | 10                                                                                                                                                                                                                                                                                                 |
| Steps                  | 3 plain-text emails sent 0, 3 and 8 days apart (delays editable). Steps 2 and 3 are replies in the same thread. Variables: `{{business_name}}`, `{{category}}`, `{{city}}` (the prospect's stored `area`, or its district when that is empty), `{{sender_first_name}}`.                            |
| Footer                 | Added to every email: the sender's real name, "Aeterna Tech Labs", the postal address from settings, and "Reply 'unsubscribe' and we won't email you again."                                                                                                                                       |
| Status                 | Draft, then Active, then Paused. Only someone with `campaigns.manage` can activate a campaign; Admin and Manager hold it. No backend code uses that permission yet, so O5 reuses it and relabels it "Create and manage cold email campaigns" instead of adding a new one. Every change is audited. |

- There are no links, images or attachments, and no open or click tracking.
- Every email has a `List-Unsubscribe: <mailto:{mailbox}?subject=unsubscribe>` header. No Leadbase or `aeternatechlabs.com` link appears in cold emails.

### 5.3 Finding addresses

- The planner (section 3.7) buys for each active campaign: daily new businesses minus the stock already in the email pool, plus the 15% buffer. These prospects are marked `operation = email`.
- Email cells run with Apify's contact add-on (`scrapeContacts: true`, about $2 extra per 1,000 places). Web: the Apify Google Maps Scraper input schema.
- **Choosing the address:**
  - only addresses on the business's own website domain;
  - general mailboxes first: `info@`, `contact@`, `hello@`, `sales@`, `office@`, `admin@`, `enquiry@`;
  - before 13 May 2027, a named address is used when there is no general one;
  - from 13 May 2027 (DPDP), only general mailboxes are used, unless an admin turns on "Named addresses allowed (lawyer approved)";
  - free-mail domains are skipped;
  - the domain must have an MX record (checked with a free DNS lookup).
- A place with a phone but no usable email goes to the **human pool** of the same line, if it passes that line's rules, so the money spent on it is not wasted.

### 5.4 Sending and replies (worker jobs)

- **Send, every minute:**
  - For each active mailbox inside the window and under today's allowance, Leadbase sends the next due email through SMTP (nodemailer).
  - There is a random 4–12 minute gap between emails from one mailbox.
  - Follow-up steps that are due go before new first emails. "Daily new businesses" is a maximum within the mailbox allowance.
  - Each address gets one sequence, ever.
  - Before every send, suppression and the prospect's status are checked again.
- **Read, every 2 minutes:**
  - IMAP (imapflow) reads new messages since the last UID.
  - Messages are matched to the sent email by `In-Reply-To` or `References`, otherwise by the sender's address.

| Message type                                                                          | Action                                                                                                                                          |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Hard bounce (a delivery report with status 5.x.x, or an SMTP 5xx at send time)        | Suppress the address for email and stop its sequence                                                                                            |
| Automatic reply (`Auto-Submitted` header, or out-of-office)                           | Ignore. The sequence continues.                                                                                                                 |
| Unsubscribe (subject or first line contains unsubscribe, remove me, or stop emailing) | Suppress the address for email only, and stop                                                                                                   |
| DMARC report emails                                                                   | Ignore                                                                                                                                          |
| Any other reply                                                                       | Stop the sequence. Create the task "Reply to {business}" with the reply text. The owner comes from Sales routing (section 8.3) and is notified. |

- **Pause rule:** a mailbox with at least 20 sends in the last 7 days and more than 3% hard bounces is paused automatically, and admins are alerted.
- **After a reply:**
  - the owner answers from their own work mailbox, not the cold mailbox;
  - "Interested" converts the prospect to a lead (source `cold_email`);
  - "Record consent from this reply" stores an enquiry consent for 7 days, on the channels the reply asks for, with the reply text as evidence;
  - "Stop contacting us" is saved as Do not contact, which suppresses every channel.

### 5.5 Volume and example

- 1 mailbox at its cap sends 30 emails a day, or about 10 new businesses a day. More volume means more mailboxes (+$2.50 each), never a higher cap than 50.
- **Example:**
  - **Management** writes the 3 emails for "Tech Labs CRM – Bengaluru clinics with a website" and activates the campaign at 10 a day.
  - **Leadbase** finds addresses, sends inside the window, stops on replies, and creates 2 reply tasks this week.
  - **A salesperson** answers both and converts 1 to a lead.

### 5.6 Law

- **India today:** no anti-spam law for email, and TRAI rules do not cover email.
- **DPDP Act:** its main duties start on 13 May 2027 (handled in section 5.3).
- **Every email:**
  - is honest about who sends it;
  - includes an easy way to opt out, honoured at once;
  - goes to Indian businesses only, because sourcing is Indian.

## 6. Shared rules for all operations

### 6.1 Operation on every prospect

- `Prospect.operation` is `human`, `ai` or `email`. It is set at import from the cell that bought the place, and only that operation may contact the prospect. Existing prospects become `human`.
- Human assignment, AI call lists and email sequences each read only their own operation's prospects.

### 6.2 One business, one operation

- **Kept:** a business (place ID, phone or own website domain) is never imported twice in the same line, at any status.
- **New:** at import, a place that matches an **open** prospect of another operation in any line is skipped as "Worked by another operation".
- **Email:** one sequence per address, ever (phase O5).
- **Kept phone rules across lines:** Do not contact, Wrong number and DND blocked close the phone in every line, and there is at most one connected call per phone per IST day. AI calls count toward that limit too.

### 6.3 Three levels of stop

| Level           | Trigger                                                                                            | Effect                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Do not contact  | The agent saves Do not contact; WhatsApp STOP; AI `opted_out`; a reply saying "stop contacting us" | `consent.stopAll`: every channel suppressed, open leads moved to Do not contact, number added to Sarvam's DND list |
| Channel opt-out | Email unsubscribe; WhatsApp error 131050                                                           | That channel only                                                                                                  |
| Not interested  | The outcome in one line                                                                            | Closed in that line. Other lines may still work the business.                                                      |

### 6.4 Background jobs

- Every job runs in the pg-boss worker.
- Daily steps run inside the existing every-minute jobs and use the existing once-a-day markers (`doneToday` in `sourcing.tick`), so a restart never runs a step twice. New jobs follow the same pattern.
- Every job can be re-run safely: it reads what is already done and continues from there.
- Webhooks are stored first and processed once (the existing pattern). Sweeps re-drive anything stuck.
- **Times and days:** all times are IST. Working days are the outbound days minus the holidays in Settings → Hours. Each employee's working days and leave apply on top.

### 6.5 Budgets

| Operation      | Budget                                  | Where                    |
| -------------- | --------------------------------------- | ------------------------ |
| Human sourcing | Monthly Apify budget (existing setting) | Settings → Lead sourcing |
| AI sourcing    | Monthly Apify budget                    | Settings → AI            |
| AI calls       | Daily AI budget                         | Settings → AI            |
| Email sourcing | Monthly Apify budget                    | Settings → Cold email    |
| WhatsApp       | Meta daily cap (existing, ₹100)         | Existing setting         |

- Every Apify run checks its own operation's budget against that operation's ledger entries, under the existing lock. The existing check against Apify's real usage stays, compared with the total of the three Apify budgets.
- Alerts at 80% and 100%, in the app and by email from `no-reply@`.

### 6.6 Converting a prospect to a lead

- One conversion function for every operation: the existing `convert` in `sourcing/service.ts`, extended rather than rewritten. It creates the contact, or matches an existing one by phone or email (the existing "convert onto an existing contact"), and creates the lead in the prospect's line.
- Lead source: the existing human source is kept; add the keys `ai_call` and `cold_email`.
- Owner:
  - human conversions keep the agent as owner (existing);
  - AI and email conversions use Sales routing (section 8.3).

## 7. WhatsApp

### 7.1 Kept as it is

- The one number (+91 90713 90413), one Meta app and one WhatsApp Business Account.
- The inbound AI receptionist with handover to staff.
- The website WhatsApp first reply and one 24-hour follow-up.
- STOP keywords and the Meta daily cap.
- No cold WhatsApp and no bulk campaign screen.

### 7.2 Fixes in phase O4 (W7 is in O1)

| ID  | Fix                                                                                                                                                                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1  | Store the business-scoped user ID (`user_id`) on contacts and conversations. Accept messages that have no `from`, and reply to the user ID when there is no phone.                                                                  |
| W2  | For contacts that came from sourcing, a WhatsApp consent can only come from the person's own written message (an inbound WhatsApp or an email), stored as evidence                                                                  |
| W3  | An inbound WhatsApp from an open prospect's phone is linked to the prospect, its owner is notified and gets the conversation, and no round-robin lead is created                                                                    |
| W4  | Webhooks whose `phone_number_id` is not the configured number are ignored and logged                                                                                                                                                |
| W5  | Handle `account_update`, `phone_number_quality_update`, `business_capability_update` and template quality changes: alert admins in the app and by email, and show the quality rating and messaging limit in Settings → Integrations |
| W6  | Error 131049: no retry for 24 hours. 131050: stop promotional templates to that number. 131048 and 131064: pause automatic sends and alert admins. 131056 and 130429: retry later.                                                  |
| W8  | Book the message cost on `delivered`, and release it on failure                                                                                                                                                                     |
| W9  | Add Tamil "நிறுத்து" and Telugu "ఆపు" to the default stop keywords. A native speaker confirms them in Phase 9.                                                                                                                       |
| W10 | Each template has a purpose: enquiry, service or promotional. Promotional templates go only to contacts with an active promotional WhatsApp consent.                                                                                |

### 7.3 Promotional WhatsApp opt-in

- It is recorded only from the person's own written request: a WhatsApp message asking for updates, or an email. It is stored as a `whatsapp` consent with purpose promotional and the message as evidence.
- STOP and error 131050 withdraw it.
- **Sending:** a person sends an approved promotional template from the Inbox to an opted-in contact. There is no bulk sending.

## 8. Website enquiries

### 8.1 What exists (code)

- **Already working:**
  - the signed webhook, stored and processed once;
  - the contact matched by email or phone;
  - consents stored with their evidence, with the marketing ("updates") consent kept separate;
  - the suppression check;
  - the WhatsApp first reply and follow-up;
  - the owner notified.
- **The website sends the customer's confirmation email** (decision 10).
- **Gaps:**
  - a repeat enquiry creates a second lead;
  - the owner is a round robin over every on-duty user with `leads.write` (`backend/src/modules/assignment/service.ts:14`);
  - a Phone choice gets no callback task, deadline or escalation;
  - an Email choice gets no task.

### 8.2 The flow after phase O4

1. The website sends the enquiry, and Leadbase stores it (existing).
2. The contact is matched (existing).
   - If the contact has an **open lead in the same line**, that lead is updated: a "Repeat enquiry" note, the services merged, the preferred channel updated and the consents renewed.
   - Otherwise a new lead is created.
3. **Owner:** an existing lead keeps its owner. A new lead gets one from Sales routing.
4. **By contact choice:**

   | Choice   | What Leadbase does                                                                      |
   | -------- | --------------------------------------------------------------------------------------- |
   | Email    | Task "Reply by email" for the owner, due within the first-response deadline             |
   | WhatsApp | The existing first reply and follow-up, and the existing fallback tasks if a send fails |
   | Phone    | Task "Call back" for the owner, due within the first-response deadline                  |

5. **Escalation:**
   - a task that passes its due time alerts the owner's team managers;
   - at the deadline plus 2 working hours, the task is reassigned to the next person in the round robin, or left for managers when the line's mode is one person or unassigned. Every reassignment is audited.
6. Enquiry tasks are **high priority** and listed first in My tasks and Today.

**First-response deadline:**

- Default **2 working hours**, counted inside the overlap of the outbound hours and the staff shift (10:00–17:00 by default) on working days.
- Example: an enquiry at 16:40 on Friday is due at 11:40 on Saturday (20 minutes on Friday, then 1 hour 40 minutes from 10:00 on Saturday).

### 8.3 Sales routing (Settings → Sales routing)

- There is **one rule per business line**:

  | Mode        | Who gets the lead                                                                                             |
  | ----------- | ------------------------------------------------------------------------------------------------------------- |
  | One person  | That person                                                                                                   |
  | Round robin | The selected people, with on-duty people first. If nobody is on duty, the next person in turn gets it anyway. |
  | Unassigned  | Nobody. Users with `leads.assign` are notified.                                                               |

- Sales routing is used by website enquiries, interested AI results and email replies.
- The people list offers active users with `leads.write`. No new permission is needed.
- The migration creates each line's rule as a round robin among today's round-robin users, minus the people who work prospects (`worksProspects` in `packages/shared/src/permissions.ts`). Today the round robin can hand enquiries to lead-generation agents. After O4 they go to sales staff (the Admin, Manager and Support agent roles) until an admin edits the rule.

## 9. Management, automation and reports

### 9.1 Set once, edit any time

| Where                                     | What                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Settings → Teams                          | Teams, managers and defaults                                                                           |
| Lead sourcing → Employees                 | Lines, shares, targeting, allowance, holding capacity, shift, working days, leave, automatic on or off |
| Settings → Lead sourcing → Business lines | Lines, stages, website rule, industries with keywords, products                                        |
| Settings → Lead sourcing                  | Plan times, buffer, max parallel runs, monthly human budget, language map, Apify price                 |
| Settings → Calls → Numbers                | 140 numbers and promotional daily caps                                                                 |
| Settings → Compliance                     | The existing switches, plus "Use ordinary number until 140 is ready"                                   |
| Settings → AI                             | AI calls: budgets, attempts, gap, hours and programmes                                                 |
| Settings → Cold email                     | Mailboxes, window, campaigns and budget                                                                |
| Settings → Sales routing                  | One rule per line, and the first-response deadline                                                     |
| Settings → Hours                          | Outbound hours, default staff shift and holidays                                                       |

**Limits you can change (default and range):**

| Limit                                         | Default                                                                                                                                            | Range                      | Where                                            |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------ |
| Daily allowance per employee                  | 100 (team default, overridable per employee)                                                                                                       | 0–1,000                    | Settings → Teams, then Lead sourcing → Employees |
| Holding capacity per employee                 | 200                                                                                                                                                | 0–5,000                    | Settings → Teams, then Lead sourcing → Employees |
| Get more                                      | Fills the room left today, during the employee's shift                                                                                             | No setting                 | —                                                |
| Planning buffer                               | 15%                                                                                                                                                | 0–50%                      | Lead sourcing                                    |
| Parallel Apify runs                           | 3                                                                                                                                                  | 1–10                       | Lead sourcing                                    |
| Promotional calls per ordinary number per day | 200                                                                                                                                                | 0–2,000                    | Calls → Numbers                                  |
| AI new numbers per day, per programme         | 50                                                                                                                                                 | 0–1,000                    | AI                                               |
| AI attempts per number                        | 2                                                                                                                                                  | 1–3                        | AI                                               |
| Hours between AI attempts                     | 24                                                                                                                                                 | 4–72                       | AI                                               |
| Daily AI budget                               | ₹1,500                                                                                                                                             | ₹0–₹50,000                 | AI                                               |
| AI calls per day                              | New numbers plus retries due, never more than the daily AI budget allows. Sarvam's account limit (4 calls at once on pay-as-you-go) sets the pace. | No setting                 | —                                                |
| Emails per mailbox per day                    | 30 (5 in week 1, then 5 more each week)                                                                                                            | 5–50                       | Cold email                                       |
| New businesses per email campaign per day     | 10                                                                                                                                                 | 0–500                      | Cold email                                       |
| Email steps                                   | 3, on days 0, 3 and 8                                                                                                                              | 1–3 steps, 1–14 days apart | Cold email                                       |
| First-response deadline for enquiries         | 2 working hours                                                                                                                                    | 1–24 working hours         | Sales routing                                    |
| Monthly Apify budgets                         | Human $150, AI $20, email $10                                                                                                                      | Any amount                 | Each operation's page                            |
| Meta daily cap                                | ₹100                                                                                                                                               | Existing setting           | Existing                                         |

### 9.2 Runs by itself

| When                       | Job                                                                       | Built on                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 18:30, 07:00, 09:00, 12:30 | Plan, top-up, recycle and assign, midday top-up, for all three operations | New steps in the existing `sourcing.tick` (O3)                                                                      |
| 09:00                      | Daily summary email to admins                                             | New step, sent with the existing `lib/mailer.ts` (O4)                                                               |
| 10:00                      | AI campaigns for active programmes                                        | New step in the existing `ai-calls.sweep` (O6)                                                                      |
| 10:00–18:00                | Cold email: send every minute, read replies every 2 minutes               | New jobs `cold-email.send` and `cold-email.read` (O5)                                                               |
| Every minute               | Task reminders, enquiry deadlines and escalation                          | Existing `tasks.notify-due`, extended (O4)                                                                          |
| Every minute               | WhatsApp handoff escalation                                               | Existing `handoffs.escalate`, unchanged                                                                             |
| Every minute               | AI retries, recordings, campaign ends, Sarvam webhook re-drive            | Existing `ai-calls.sweep`, extended (O6)                                                                            |
| Every minute               | Apify runs missing their webhook, and stuck runs                          | Existing `sourcing.tick`, extended (O3)                                                                             |
| Every 15 minutes           | Integration health check                                                  | New job using the existing `health()` in `integrations/meta.ts` and `integrations/sarvam.ts`, and Apify `me()` (O4) |
| Hourly                     | Budget check with 80% and 100% alerts; Meta template status sync          | New job using `budget/service.ts` (O4)                                                                              |
| Each morning               | Check that the latest backup exists                                       | New job (O4)                                                                                                        |
| Nightly 02:30              | Recording retention, WhatsApp media retention, overdue task digest        | Existing `recordings.retention`, extended (O4)                                                                      |

### 9.3 Pages

- **Lead sourcing → Daily plan** (a new page in the Lead sourcing menu, for users with `sourcing.manage`; team leads see their own teams):
  - for each team and employee: allowance, carryover, pre-assigned, filled from the pool, bought, and short with the reason;
  - runs and spend;
  - failed runs, with a Retry button.
- **Outreach report** (a new page in the Lead sourcing menu, for Admins and Managers, who hold `sourcing.manage` at all scope): one row per operation and business line, for a date range, using the definitions in 9.4.
- Existing pages stay: Team performance, AI call campaigns, Call history and Inbox.

### 9.4 One set of definitions

One backend module defines these terms, and every count in the CRM uses it.

| Term                 | Definition                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| Untouched            | Assigned, with no call attempt by anyone, ever                                                            |
| Previously attempted | Has at least one attempt, and is back in the pool or assigned again after a return or recycle             |
| Retry                | Unanswered, waiting for its next attempt                                                                  |
| Follow-up            | Has an open next-step task                                                                                |
| Completed            | Closed or converted                                                                                       |
| Interested           | The outcome Interested or Booked; AI booked, callback or transferred; or an email reply marked interested |
| Converted            | Became a lead                                                                                             |
| Sourcing spend       | Apify ledger entries for each operation                                                                   |
| Channel cost         | Sarvam ledger, WhatsApp ledger and mailbox monthly costs                                                  |
| Cost per interested  | (sourcing spend + channel cost) ÷ interested, for each operation                                          |

## 10. Phases

Each phase runs in a new chat, on its own branch. O1 branches from `main`; each later phase branches from the previous phase's branch, so `phase-o6-ai-calls` holds every phase (owner decision, 25 Dec 2026). Nothing is pushed until O6 is built. Then the owner pushes `phase-o6-ai-calls`, opens one PR into `main` and squash-merges it. If `main` changes meanwhile, merge `main` into the current phase branch before the final push. Once its inputs are given, a phase is built end to end without stopping. The order is fixed: each phase starts only after the previous one is built and committed.

| Phase | Branch                        | Contents                                                                                  | Sections               |
| ----- | ----------------------------- | ----------------------------------------------------------------------------------------- | ---------------------- |
| O1    | `phase-o1-calling-numbers`    | Calling numbers, the W7 security fix, clean start                                         | 2, W7                  |
| O2    | `phase-o2-teams-profiles`     | Teams, line catalogues, employee profiles, allocation, one set of definitions             | 3.1–3.5, 9.4           |
| O3    | `phase-o3-daily-planner`      | Planner, search cells, scheduled jobs, fair assignment, Daily plan page                   | 3.6–3.9, 6.1, 6.2, 6.4 |
| O4    | `phase-o4-enquiries-whatsapp` | Website enquiries, Sales routing, WhatsApp fixes, the scheduled jobs once planned for n8n | 7, 8, 9.2              |
| O5    | `phase-o5-cold-email`         | Cold email, shared conversion                                                             | 5, 6.5 (email), 6.6    |
| O6    | `phase-o6-ai-calls`           | AI calls, Outreach report                                                                 | 4, 6.5 (AI), 9.3       |

After O6, MASTER-PLAN Phase 8 (Outlook booking and its remaining reports) and Phase 9 (go-live) follow.

### 10.1 Reuse map

Each phase starts from this code. Only the "New" column is built from scratch.

| Phase | Extend (existing code)                                                                                                                                                                                                       | New (missing)                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| O1    | Caller choice in `dialer/service.ts` and `dialer/call-types.ts`; the uncommitted call-type caller series; the existing Vobiz 140 number check; Settings → Calls and Settings → Compliance                                    | Numbers screen fields, call purpose, the ordinary-number switch, the cap and auto-pause                  |
| O2    | `teams` module and Settings → Teams; `workloadFor`; `distribute`, `getMore` and manual assignment in `sourcing/service.ts`; business lines in Settings → Lead sourcing; `packages/shared/src/india.ts`                       | Team managers and defaults, line catalogue, Lead sourcing → Employees, district tables, the share split  |
| O3    | `sourcing.tick` and its `doneToday` markers; `integrations/apify.ts`, the run start with its budget lock, the `apify.webhook` import and `decidePlace`; `recycle`; `distribute`; `previousOwnerIds`; `notifications`         | Planner (dry run, shortage, cells), fair rounds, `Prospect.operation`, the Daily plan page               |
| O4    | `website-form.process`; the round robin in `assignment/service.ts`; `tasks.notify-due`; the WhatsApp service and Meta webhook handling; `recordings.retention`; `lib/mailer.ts`; the `health()` methods; `budget/service.ts` | Repeat-enquiry merge, Sales routing, enquiry tasks and escalation, W1–W6 and W8–W10, the new jobs in 9.2 |
| O5    | The O3 planner and import; `convert` in `sourcing/service.ts`; the `consent` service and suppression; tasks; `notifications`; `campaigns.manage`                                                                             | SMTP and IMAP integration (`nodemailer`, `imapflow`), mailboxes, campaigns, sequences, reply sorting     |
| O6    | `ai-calls` module; `integrations/sarvam.ts` (`streamCohort`, signed webhooks); `ai-calls.sweep` and `sweepRetries`; `budget/service.ts`; `consent.stopAll`; the AI call campaigns page                                       | Programmes, the 10:00 step, the prospect rule, fixes S1–S19, the Outreach report                         |

### 10.2 Fast phase rules

Each phase is built correctly and completely in one session, with no wasted steps.

**Reading**

- Read CLAUDE.md and this blueprint once. Then open only the code listed for the phase in 10.1 and the files it leads to. Do not scan the whole repository.
- Read a function only when you are about to change or call it. Start writing code as soon as the change is clear; do not map a whole module first.
- Do not re-read a file unless it changed since you read it.

**Building**

- No refactors, renames or restyling of working code, and no new abstraction for a single use.
- Read a file once, then make all its edits. After a script or the formatter changes a file, read it again before editing it.
- Never edit a migration already applied to the test database; add a new one.
- After changing `packages/db/prisma/schema.prisma`, run `pnpm --filter @leadbase/db build`. After changing `packages/shared`, run `pnpm --filter @leadbase/shared build`. The backend reads both built packages.
- Use absolute paths in shell commands; the shell keeps the last directory.

**Checking**

- Tests: only the "Done when" list, plus fixes to existing tests the change breaks.
- Run `pnpm typecheck` once the main code is written, to find every caller to fix in one pass.
- Run the checks once at the end: `pnpm format`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` with `NEXT_PUBLIC_API_URL=http://localhost:4000` (as CI does), then the phase's Playwright specs. Run long ones in the background.
- If a check fails, fix it and re-run only that check. For one failing test file, run `pnpm exec vitest run <file>` in `backend/`.
- No manual browser testing. Only the live checks a phase's "Done when" lists.
- PostgreSQL 17 tools are in `C:\Program Files\PostgreSQL\17\bin`, which is not on PATH.

**Finishing**

- Commit as you go, one logical change per commit.
- Do not ask about anything this blueprint or the code answers; state the assumption in the report instead.
- Keep the report short: what was built, test counts and owner actions. No investigation details.

### O1: Calling numbers and clean start

**Inputs:** none.

**Build:**

- Move the uncommitted work on `main` (the call-type caller series and migration `20261224130000_call_type_caller_series`) onto this branch, and finish it so it matches section 2.
- Add `pg-test-work-20261223/` to `.git/info/exclude`. Never commit it.
- Section 2 in full:
  - the Numbers screen;
  - call purposes;
  - the "Use ordinary number until 140 is ready" switch;
  - the promotional cap per number and the auto-pause;
  - the new "Prospect calls" rule;
  - the number and series stored on every call.

  Remove the `*_CALLER_ID_140` env variables. No 140 number exists yet (section 11.1, action 3), so no env value needs moving.

- W7: remove `POST /contacts/:id/whatsapp-template`. The frontend never calls it.
- Remove the unused `getMoreMax` setting.
- Docs:
  - commit this blueprint;
  - move `docs/OUTREACH-AUTOMATION-FINAL.md` to `docs/archive/`;
  - in MASTER-PLAN, add a note at the top of §14 and §20 pointing to this blueprint, mark Phase 7 (n8n) as cancelled in §21, and add one §21 row saying "Outreach phases O1–O6: tracked in docs/OUTREACH-BLUEPRINT.md §13";
  - commit the CLAUDE.md update of 25 Dec 2026, which points every session to this blueprint and sets the testing rule (decision 12).

**Done when:**

- Unit tests show the number choice is right in every case:
  - no 140 number and the switch off: blocked, with the reason;
  - switch on: the ordinary number;
  - 140 number set: the 140 number;
  - service call: always the ordinary number.
- "Prospect calls" can be turned on with the switch on and no 140 number.
- The cap and the auto-pause stop promotional calls on a number and alert admins, while service calls continue.
- The removed template route returns 404.

**Playwright:** `dialer.spec.ts`, `call-modes.spec.ts`. Axe on Settings → Calls and Settings → Compliance.

### O2: Teams, profiles and capacity

**Inputs:** none.

**Build:**

- Teams (3.2).
- Line catalogues and their seed (3.3).
- The Lead sourcing → Employees page with employee profiles, the district tables from data.gov.in's pincode directory (with districts filled in on existing prospects), the language map, leave and change requests (3.4).
- The allocation rules (3.5), used by the existing distribution, Get more and manual assignment in place of the even split.
- The definitions module (9.4), used by Team performance and Home.
- Distribution default changed to 09:00.
- The migration keeps today's behaviour where it can:
  - users get their team's defaults and keep their overrides; a user with no team uses the defaults in 3.2;
  - team leads get today's team-lead limit (`teamLeadDailyLimit`, 10 by default) as their allowance;
  - each team's holding capacity is today's company-wide value when that limit is on, otherwise the new default of 200;
  - empty targeting means any location and all industries.

**Done when:**

- **Unit tests:**
  - the largest-remainder split always equals the room, and ties go to the higher-priority line;
  - used slots count against their own line first;
  - a short line hands its slots on in priority order without going outside the employee's targeting;
  - the room formula uses each employee's holding capacity.
- **Integration tests:**
  - manual assignment, distribution, Get more and pre-assignment all refuse to go over the allowance or the holding capacity;
  - a returned prospect never becomes untouched, and a used slot is never refunded;
  - an employee on leave, or in a deactivated team, receives nothing;
  - a transfer keeps the employee's prospects;
  - a manager sees and acts only on their own teams.

**Playwright:** `sourcing.spec.ts`, `sourcing-lines.spec.ts`. Axe on Settings → Teams, Lead sourcing → Employees and Settings → Lead sourcing.

### O3: Daily planner and sourcing

**Inputs:**

1. Permission for live Apify runs in development, up to $1 in total. `APIFY_TOKEN` is already in `backend/.env`. (chat: yes or no)

**Build:**

- Matching (3.6).
- The plan, top-up, assign and midday steps, added to the existing `sourcing.tick`, with search cells, cooldown, exhaustion and run sizing (3.7). Runs start and import through the existing Apify code.
- Fair assignment (3.8).
- The other rules, suitability tags and the learning flag (3.9).
- The `operation` field and cross-operation duplicates (6.1, 6.2).
- The job rules (6.4).
- Stuck-run recovery.
- The Daily plan page.
- **Removal:** delete the old `refill`. Delete the unified campaign plans, strict B2B campaigns and hidden CSV prospect upload if no other code imports them. If removing them would touch other code, leave them switched off and list them in the report. Keep the company search (Find → View → Assign). Drop no database tables.

**Done when:**

- **Unit tests:**
  - matching;
  - employees with overlapping targeting share one cell;
  - the dry run counts each prospect once;
  - shortage plus buffer;
  - cooldown and exhaustion;
  - fair rounds give an employee with narrow targeting their share.
- **Integration tests (Apify mocked):**
  - the plan job run twice in one day runs once;
  - a restart in the middle continues;
  - the budget stops runs;
  - a stuck run is failed and its budget released;
  - a failed run is retried at 07:00;
  - a place matching an open prospect of another operation is skipped;
  - only the shortage is bought.
- **Live (development):** one small run through the planner imports into the pool, and the 09:00 job assigns it.
- The Daily plan page shows the reason for each shortage.

**Playwright:** `sourcing.spec.ts`, `company-search.spec.ts`. Axe on Daily plan.

### O4: Website enquiries, Sales routing, WhatsApp and scheduled jobs

**Inputs:** none.

**Build:**

- Section 8: repeat enquiries, tasks by contact choice, the working-hours deadline, escalation, and Sales routing.
- Section 7.2 (W1–W6, W8–W10) and 7.3.
- The 9.2 jobs marked O4, in the pg-boss worker: daily summary, overdue digest, budget check with emails, integration health, backup check, template status sync and WhatsApp media retention. Handoff escalation already runs every minute (`handoffs.escalate`) and is not rebuilt.

**Done when:**

- A repeat enquiry in the same line updates the open lead. An enquiry in another line creates a new lead.
- Phone and Email choices create tasks due at the correct deadline (unit test: 16:40 Friday gives 11:40 Saturday).
- Escalation alerts managers, then reassigns according to the mode.
- Routing picks only active users with `leads.write`, and the migrated rules leave out people who work prospects.
- **Integration tests:**
  - W1: a webhook with `user_id` and no `from`;
  - W3: a message matched to a prospect;
  - W4: an unknown `phone_number_id` is ignored;
  - W6: error handling;
  - W8: cost booked on delivered;
  - W10: a promotional template is blocked without an opt-in.
- Each scheduled job runs once per slot.

**Playwright:** `crm.spec.ts`, `whatsapp.spec.ts`. Axe on Settings → Sales routing.

### O5: Cold email

**Inputs:**

1. The domain is bought on Spaceship, 1 YesBoxes mailbox exists on it, and YesBoxes shows its DNS records as verified. Give the mailbox address and the sender name. (chat)
2. The SMTP and IMAP host and port shown by YesBoxes. (chat)
3. The mailbox password, as `COLD_EMAIL_PASSWORD_1` in `backend/.env`. (.env)
4. The company postal address for the email footer. (chat)
5. One Gmail address and one Outlook address that you control, for the live test. (chat)

**Build:**

- Section 5 in full, with `nodemailer` and `imapflow`.
- The email Apify budget (6.5).
- The shared conversion function and the `cold_email` source (6.6).
- Reuse `campaigns.manage` for cold email and update its label in `frontend/src/lib/permission-labels.ts`.

**Done when:**

- **Unit tests:**
  - address choice: own domain only, general mailboxes first, free mail skipped, the named-address rule before and after 13 May 2027;
  - the weekly ramp;
  - reply sorting: bounce, automatic reply, unsubscribe, DMARC report, real reply;
  - the pause rule.
- **Integration tests (recorded messages):**
  - a reply stops the sequence and creates a task through routing;
  - an unsubscribe suppresses email only;
  - a hard bounce suppresses the address;
  - an address gets one sequence ever;
  - suppression is checked again before each send;
  - sending respects the window, holidays and the allowance;
  - the send job runs once per slot.
- **Live:** one email goes to each test address, and a reply from one of them is read and creates the task.

**Playwright:** add Settings → Cold email to `a11y.spec.ts`.

### O6: AI calls and the Outreach report

**Inputs:**

1. Has Sarvam fixed the connection, so that a test call from its dashboard connects? (chat: yes or no). If not, the phase is built and tested on recorded signed payloads, and the live call stays on the deferred list.
2. The AI test numbers are listed in Settings → Compliance in the development database. (chat: confirm)

**Build:**

- Section 4 in full, including fixes S1–S19.
- The AI budgets (6.5).
- The full list of Sarvam variables in MASTER-PLAN §18.
- The Outreach report (9.3).

**Done when:**

- **Unit tests:**
  - the next allowed retry slot (Saturday, Sunday, holiday, campaign end);
  - the order of the checks;
  - the existing-client basis;
  - the same number in two campaigns;
  - voicemail not counted as connected;
  - numbers outside +91 rejected.
- **Integration tests:**
  - an opt-out still suppresses after a failure and retry;
  - two launches cannot overspend the budget;
  - rows Sarvam rejects are marked;
  - the 10:00 list is built once;
  - an interested result converts the prospect through routing;
  - "not interested" closes the prospect in its line.
- **Live (if input 1 is yes):** a programme call to a test number connects, and its outcome, summary and recording appear in Leadbase.
- The Outreach report matches the test data.

**Playwright:** `ai-calls.spec.ts`. Axe on Settings → AI and the Outreach report.

## 11. Owner actions, costs and blockers

### 11.1 Start now (no code needed)

| #   | Action                                                                                                                                                                                                                                                                                                                                                          | Unblocks                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 1   | **Sarvam support ticket.** Ask for: (a) the carrier's hangup cause for attempts `01a226e4-68c8-77fc-a39c-8f4b3000b1a7` and `01a226e9-0a45-72e5-8b71-bda8d685e1b0`; (b) a replacement number if the current one is flagged; (c) whether Sarvam can call from a 140-series number through a Plivo or SIP connection; (d) how to declare the number for A2P calls. | AI calls                                         |
| 2   | **Sarvam dashboard:** set data retention to 90 days.                                                                                                                                                                                                                                                                                                            | Matches Leadbase retention                       |
| 3   | **Plivo:** KYC (India data region, GST certificate, certificate of incorporation or Udyam certificate). Then a 140-series number through Tata DLT (letter of intent, GST, incorporation, signatory KYC).                                                                                                                                                        | The 140 number                                   |
| 4   | **Meta:** finish business verification. Set the WhatsApp Business Account callback to production.                                                                                                                                                                                                                                                               | 2,000 recipients a day; template status webhooks |
| 5   | **Spaceship:** buy the outreach domain (₹360 a year).                                                                                                                                                                                                                                                                                                           | O5                                               |
| 6   | **Apify:** choose a paid plan whose included usage covers the total of the three Apify budgets, and set the account's monthly usage limit to that total.                                                                                                                                                                                                        | Budget safety                                    |

### 11.2 Costs (excluding GST)

| Item                  | Cost                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Apify, human sourcing | Start at **$150 a month** for 10 employees. The Daily plan page shows the real spend; adjust after the first month.                                     |
| Apify, AI sourcing    | $20 a month (default)                                                                                                                                   |
| Apify, email sourcing | $10 a month (default)                                                                                                                                   |
| Sarvam                | Daily AI budget ₹1,500, so at most about ₹39,000 a month if the cap is reached every working day. Number ₹59 per 30 days; keep at least ₹500 of credit. |
| Cold email            | $2.50 a month per mailbox, plus the domain at ₹360 a year                                                                                               |
| WhatsApp              | Unchanged (Meta daily cap ₹100)                                                                                                                         |
| 140 number            | Plivo and DLT charges, quoted during KYC                                                                                                                |

### 11.3 Switches to turn on after the final deploy, in phase order

| After | Owner does                                                                                                                          |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------- |
| O1    | Turn on "Use ordinary number until 140 is ready" (the risk is in section 2.3), then "Prospect calls" if Automatic mode is wanted    |
| O2    | Check team defaults and each employee's lines and shares                                                                            |
| O3    | Set the monthly human Apify budget ($150 to start); set targeting for each employee; check the Daily plan page on the first evening |
| O4    | Set Sales routing for each line                                                                                                     |
| O5    | Approve and activate the first email campaign                                                                                       |
| O6    | Create the first AI programme. Turn on "AI calls to real customers" only once Sarvam calls connect.                                 |

### 11.4 Lawyer list (MASTER-PLAN Phase 9)

- Promotional calls from ordinary numbers, by people and by AI.
- AI promotional calls to sourced businesses, and the A2P declaration.
- Manual prospect calls from agents' own phones.
- Cold email, especially named addresses from 13 May 2027.
- How long sourced prospect data is kept.
- A privacy policy naming Apify, YesBoxes, Sarvam, Plivo and Vobiz as processors.

## 12. Session prompt

Open a new chat for each phase and paste this, with `O1` replaced by the phase you are starting:

```
Read CLAUDE.md and docs/OUTREACH-BLUEPRINT.md completely before anything else.
We are executing Phase O1 of docs/OUTREACH-BLUEPRINT.md §10.
The blueprint is final. Read docs/MASTER-PLAN.md only for topics the blueprint does
not cover; where they differ, the blueprint wins. n8n is not used.

1. Run git fetch, then check §13 and git log. For O2 onward, the previous phase's §13
   row must be "Built, merge pending" and its branch must exist locally with a clean
   working tree. If not, stop and tell me what is missing.
2. If the phase lists inputs, ask for all of them at once as one numbered list, with
   the exact steps for each and where it goes. Never ask me to paste secrets into
   chat. Write no code until I reply. If the phase has no inputs, start at once.
3. Check that each input works, without printing secret values.
4. Create the phase branch from the previous phase's branch (O1: from the latest main)
   and build the whole phase end to end
   in one go. Do not stop for decisions the blueprint already makes. Reuse existing
   functionality wherever possible and implement only the missing features and
   necessary fixes. No rebuilding of working integrations. Start from the code listed
   for this phase in §10.1 and follow §10.2. Small Conventional Commits with no AI
   attribution. Before writing Next.js code, read the relevant guide in
   node_modules/next/dist/docs/.
5. Write only the tests listed in the phase's "Done when", and fix existing tests the
   change breaks. At the end, run once: format, lint, typecheck, unit and integration
   tests, build, then only the Playwright specs listed for the phase, with axe. If a
   check fails, fix it and re-run only the failed checks. Do not run the full e2e
   suite.
6. As the last commit on the branch, set this phase's §13 row to "Built, merge pending"
   with today's date and a one-line note (what was built, test counts). Then report
   briefly: what was built, the test results and anything I must do. Never push.
   After O6 only, tell me to push phase-o6-ai-calls, open one PR into main and
   squash-merge it.

If something in the blueprint is impossible or wrong, stop, explain why with sources,
and wait for my decision.
```

If a chat stops partway, open a new chat with: `Read CLAUDE.md and docs/OUTREACH-BLUEPRINT.md, check git status, git log and §13, and continue Phase O<n> from where it stopped.` (replace `<n>` with the phase number).

## 13. Tracker

The [integrated O1–O6 release review](OUTREACH-AUDIT.md#integrated-release-review) records local evidence, regression fixes, migration and rollback checks, and the authorized production sequence. O5 live mailbox acceptance and O6 live programme call and Sarvam DND verification passed in the controlled environment.

**Integrated tracker status, 28 December 2026.** O1–O6 remain **Built, merge pending**. PR #49 is a draft. The branch tip tested locally includes changes beyond the remote draft. Production configuration, exact-candidate CI, rollout and activation approvals remain open. Advance the phase rows to **Done** only after confirming the final approved merge, as required below.

Each row moves through three statuses:

1. **Not started.**
2. **Built, merge pending:** set by the phase's own last commit. The branch stays local until O6 is built.
3. **Done:** set for every O-phase in the first commit of the session after the final merge, once it confirms `phase-o6-ai-calls` is merged into `origin/main`.

| Phase                                                             | Status               | Completed on | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | -------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1. Calling numbers and clean start                               | Built, merge pending | 2026-12-25   | Branch `phase-o1-calling-numbers`: call purposes, Settings → Calls → Numbers, the admin-only "Use ordinary number until 140 is ready" switch, promotional cap and auto-pause with admin alerts, new Prospect calls rule, purpose and number stored on every call, *_CALLER_ID_140 and getMoreMax removed, W7 route removed, docs. Checks: format, lint, typecheck, 691 unit/integration tests (backend 621), build, 4 Playwright tests (dialer, call-modes) with axe on Calls and Compliance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| O2. Teams, profiles and capacity                                  | Built, merge pending | 2026-12-26   | Branch `phase-o2-teams-profiles`: active teams with managers and defaults; line catalogues; employee profiles with ordered shares, targeting, language suggestions, capacity, shifts, working days, leave and change requests; current data.gov.in district and pincode tables (36 states, 754 districts, 19,486 pincodes) with prospect backfill; largest-remainder allocation in distribution and Get more; per-employee capacity; own-plus-managed-team scope across reports, searches, distribution and campaigns; one definitions module for Team performance, Home and prospect lists; distribution at 09:00. Final audit closed call-attempt counting, cross-line attempt history, leave/inactive assignment, previous-owner, legacy profile-write, working-day, catalogue integrity and referral-geography gaps. Checks: format, lint, typecheck, 714 unit/integration tests (backend 644), build, 3 Playwright tests (sourcing, sourcing-lines) with axe on Teams, Employees and Lead sourcing settings; final design-hook review passed. |
| O3. Daily planner and sourcing                                    | Built, merge pending | 2026-12-26   | Branch `phase-o3-daily-planner`: human-operation matching; 18:30 plan, 07:00 retry/top-up, 09:00 recycle and fair-round assignment, and 12:30 buffer top-up in the pg-boss sourcing tick; shared search cells with 90-day cooldown, 180-day exhaustion rest, historical run sizing, budget locks and stuck-run recovery; `Prospect.operation` and cross-operation place/phone/domain duplicate protection; Daily plan storage, scoped API/page, shortage reasons, spend and Retry; suitability facts and cell learning; hidden CSV prospect upload and old refill removed. Unified campaign plans and strict B2B remain disabled because removal is coupled to the retained company-search provider/policy path; no tables were dropped. Checks: format, lint, typecheck, 722 unit/integration tests (backend 652), build, 5 Playwright tests (`sourcing`, `company-search`) with axe on Daily plan. Live Apify: one planner run succeeded for $0.0402, imported 7 human prospects and the 09:00 scheduler assigned 1; replay added $0.            |
| O4. Website enquiries, Sales routing, WhatsApp and scheduled jobs | Built, merge pending | 2026-12-27   | Branch `phase-o4-enquiries-whatsapp`: repeat website-enquiry merge with split-identity protection, per-line Sales routing, working-hour response tasks and escalation; BSUID and prospect-linked WhatsApp conversations; configured-number filtering, durable per-sub-event webhook recovery, subject-scoped Meta incidents, provider retry/pause policy, promotional consent evidence and delivered-cost budget settlement; daily summary, health, budget, template sync, backup verification, media retention and restart-safe overdue digest jobs; Sales routing and integration status UI. Checks: format, lint, typecheck, 739 unit/integration tests (backend 669), build, 13 selected Playwright tests (`crm`, `whatsapp`) with axe on Sales routing; migration and rollback-compatibility assertions passed; focused implementation review passed.                                                                                                                                                                                         |
| O5. Cold email                                                    | Built, merge pending | 2026-12-28   | Cold email sourcing, settings, sequences, replies, consent, suppression and shared conversion. O5 offline checks passed with 761 unit/integration tests (691 backend), formatting, lint, typecheck and build. The subsequent Chromium run passed all 54 cases, including axe on Cold email. The company sender footer regression, targeted lint, backend typecheck and backend build passed. YesBoxes TLS and DNS checks passed. One authorized Gmail and one Outlook message arrived. IMAP routed the Gmail reply to one task and applied email-only suppression on Outlook unsubscribe. The isolated campaign and mailbox are paused and standard hours restored.                                                                                                                                                                                                                                                                                                                                                                                |
| O6. AI calls and the Outreach report                              | Built, merge pending | 2026-12-28   | Branch `phase-o6-ai-calls`. AI programmes, targeting, sourcing, budgets, dispatch, retries, Sales routing, signed callbacks, DND sync and Outreach reporting. Phase checks passed with 781 tests (710 backend), 3 Chromium cases with axe, formatting, lint, typecheck and build. Live verification passed in isolated development with one authorized programme call. The replacement caller connected for 106 seconds. Leadbase processed the signed result after a routing replay, saved the callback outcome, summary, transcript, lead and follow-up, and retrieved the WAV with matching SHA-256. Single-language programmes omit the undeclared allowed_languages variable. Follow-up checks passed with 35 targeted tests, formatting, lint, backend typecheck and build. Live Sarvam DND add, export and removal passed for one authorized test recipient. The final export matched the baseline. Customer AI off. O5 live acceptance is recorded in the O5 row.                                                                          |
