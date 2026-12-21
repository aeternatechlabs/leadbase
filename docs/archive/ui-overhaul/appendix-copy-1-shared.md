# Appendix copy 1: shared labels, lib, components

Audit of user-visible copy against house style R1 to R14 and the glossary. Scope: `packages/shared/src`, `frontend/src/lib`, `frontend/src/components`, `packages/ui/src/components`, app layout and page metadata, user-facing backend errors. Only strings that break a rule are listed. "Final replacement" is the exact text to ship.

Line numbers are from `main` at 08d4eff.

## 1. Glossary conflicts

| Concept                                                | Found terms (file:line)                                                                                                                                                                                                | Final term                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Business line                                          | "line" in labels: shared/sourcing.ts:177 "Already in that line", :179 "Already a prospect in that line"; components/change-line.tsx:109 "the new line", :139 "This line"; calls.tsx:218 aria "Prospect in these lines" | Business line                                                           |
| Phone number                                           | "number": shared/calls.ts:102,108,110,124; shared/ai-calls.ts:41,42,47,49; "mobile number" calls.ts:112; "phone" sourcing.ts:64                                                                                        | Phone number                                                            |
| Prospect (non-client sense)                            | none found in scope                                                                                                                                                                                                    | Not a client yet                                                        |
| Follow-up / Callback                                   | calls.ts:58 "Call back" (next-step label for a customer-requested time; labels use the noun)                                                                                                                           | Callback                                                                |
| Opted out / Stop all contact                           | ai-calls.ts:22 "Asked us to stop"; calls.ts:102 "has asked us to stop"; ai-calls.ts:42                                                                                                                                 | Opted out                                                               |
| Sign in                                                | auth-errors.ts uses "Sign-in" as noun (OK, hyphenated noun); api.ts:112 "Sign-in failed"                                                                                                                               | Sign in (verb), sign-in (noun) kept                                     |
| Agent (calls) vs Assistant                             | ai-calls.tsx:77 "Assistant" for the AI voice agent                                                                                                                                                                     | AI agent                                                                |
| Customer vs contact                                    | calls.ts:168 "Ringing the customer"; calls.tsx:113 "call the customer"; ai-calls.tsx:77 "Customer"                                                                                                                     | Contact (record term); keep "Customer" only in transcript speaker label |
| Prospect source                                        | crm.ts:64 "Apify prospect"                                                                                                                                                                                             | Google Maps prospect                                                    |
| Discovery booked vs Booked vs Discovery call requested | crm.ts:22, calls.ts:43 "Booked", ai-calls.ts:18                                                                                                                                                                        | Keep stage "Discovery booked"; outcome "Meeting booked"                 |
| Untouched vs Assigned                                  | sourcing.ts:28 status `assigned` shown as "Untouched"; sourcing.ts:72 "Assigned to one person"                                                                                                                         | Untouched (status), Assigned (action)                                   |
| Retry                                                  | ai-calls.ts:83 "Waiting for retry"                                                                                                                                                                                     | Retry                                                                   |
| Closed reason "Do not contact"                         | sourcing.ts:87 (reason), calls.ts:48 (outcome)                                                                                                                                                                         | Do not contact (stage and outcome, keep)                                |

## 2. Per-file findings

### packages/shared/src/crm.ts

| file:line  | Current text        | Rule                          | Final replacement     |
| ---------- | ------------------- | ----------------------------- | --------------------- |
| crm.ts:32  | Web Development     | R1                            | Web development       |
| crm.ts:33  | Mobile Apps         | R1                            | Mobile apps           |
| crm.ts:34  | Business Automation | R1                            | Business automation   |
| crm.ts:35  | CRM Solutions       | R1                            | CRM solutions         |
| crm.ts:36  | LMS Development     | R1                            | LMS development       |
| crm.ts:38  | IT & Cloud Services | R1, R12                       | IT and cloud services |
| crm.ts:39  | AI & Data Solutions | R1, R12                       | AI and data solutions |
| crm.ts:64  | Apify prospect      | R6, R4                        | Google Maps prospect  |
| crm.ts:61  | Inbound WhatsApp    | R4 (pair with "Inbound call") | WhatsApp message      |
| crm.ts:109 | Send info           | R13 (abbreviation in label)   | Send details          |

Note: the service names also exist on the public website with Title Case slugs. If the website must keep Title Case, add a separate CRM label map rather than changing `name`.

### packages/shared/src/sourcing.ts

| file:line       | Current text                                    | Rule                                                | Final replacement                                    |
| --------------- | ----------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| sourcing.ts:27  | In the pool                                     | R5, R4 (status chips should be nouns or adjectives) | In pool                                              |
| sourcing.ts:32  | Converted to lead                               | R4 (match moveSkip "Converted to a lead")           | Converted                                            |
| sourcing.ts:59  | Closed place                                    | R13 (unclear)                                       | Permanently closed                                   |
| sourcing.ts:60  | Failed the website filter                       | R5 (label over 3 words)                             | Website rule                                         |
| sourcing.ts:63  | same Google place                               | R1 OK as inline; R4                                 | same Google Maps place                               |
| sourcing.ts:64  | same phone                                      | R4                                                  | same phone number                                    |
| sourcing.ts:71  | Released to the pool                            | R5                                                  | Released to pool                                     |
| sourcing.ts:72  | Assigned to one person                          | R5                                                  | Assigned                                             |
| sourcing.ts:89  | DND blocked                                     | R6 (acronym unexplained in a status)                | Blocked by DND                                       |
| sourcing.ts:141 | Any                                             | R3 (no "Any" option; unset means all)               | Any website                                          |
| sourcing.ts:142 | Without their own website                       | R5                                                  | No own website                                       |
| sourcing.ts:143 | With their own website                          | R5                                                  | Has own website                                      |
| sourcing.ts:172 | Not found or not in your scope                  | R12 (fine), R6 ("scope" is internal)                | Not found or not yours                               |
| sourcing.ts:174 | Converted to a lead                             | R4                                                  | Converted                                            |
| sourcing.ts:177 | Already in that line                            | R4                                                  | Already in that business line                        |
| sourcing.ts:178 | In a call now                                   | R13                                                 | On a call now                                        |
| sourcing.ts:179 | Already a prospect in that line                 | R4                                                  | Already in that business line as a prospect          |
| sourcing.ts:199 | Done                                            | R4 (run status; pair with Failed)                   | Finished                                             |
| sourcing.ts:203 | Refused                                         | R6 (vendor refused, opaque)                         | Not started                                          |
| sourcing.ts:247 | Use lowercase letters, numbers and underscores. | R6 (raw key shown to admin)                         | Use lowercase letters, numbers and underscores only. |

Note on sourcing.ts:141: `websiteRuleLabels.any` is a setting option on a business line, not a filter-menu option, so R3 does not forbid it; "Any website" keeps it readable when the select is closed. change-line.tsx:140 lower-cases these labels into a sentence ("hands out only prospects without their own website"). After the change, rewrite that sentence (see change-line.tsx below) instead of lower-casing the label.

### packages/shared/src/calls.ts

| file:line            | Current text                                                                                                                                                              | Rule                                    | Final replacement                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------- |
| calls.ts:43          | Booked                                                                                                                                                                    | R4                                      | Meeting booked                                                                      |
| calls.ts:42, 58, 109 | Send info                                                                                                                                                                 | R13                                     | Send details                                                                        |
| calls.ts:58          | Call back                                                                                                                                                                 | R4 (label is a noun; glossary Callback) | Callback                                                                            |
| calls.ts:101         | The phone number is not valid.                                                                                                                                            | R8 (no next step)                       | This phone number isn't valid. Edit the contact to fix it.                          |
| calls.ts:102         | This number has asked us to stop. It cannot be called.                                                                                                                    | R4, R8                                  | This contact opted out. Leadbase won't call them.                                   |
| calls.ts:103-104     | Cold lead (scraped or purchased list). Calls stay blocked: they need a 140-series number and DND scrubbing or explicit consent, and Aeterna has no 140-series number yet. | R5, R8 (3 clauses), R6                  | Cold leads can't be called until a 140-series phone number is live.                 |
| calls.ts:105-106     | No valid relationship basis: the contact has not chosen a phone call on an enquiry (or it has expired) and is not an existing client.                                     | R8, R12 (parentheses), R6               | This contact hasn't agreed to a phone call. Ask them on WhatsApp or email first.    |
| calls.ts:107         | Outside the outbound calling hours (Monday–Saturday 10:00–19:00 IST).                                                                                                     | R7 (24-hour, en dash range), R8         | Calls are allowed Monday to Saturday, 10 am to 7 pm. Try again then.                |
| calls.ts:108         | The attempt limit for this number is reached. Try again later.                                                                                                            | R4                                      | This phone number has reached its call limit. Try again tomorrow.                   |
| calls.ts:109-110     | Team calls to real customers are off until Vobiz confirms the number series in writing. Only listed test numbers can be called.                                           | R6 (vendor), R4                         | Calls to real contacts are off for now. Only test phone numbers can be called.      |
| calls.ts:111-112     | Your mobile number is not set. An admin adds it in Settings → Calls and dialer.                                                                                           | R4, R12 (arrow)                         | Your phone number isn't set. Ask an admin to add it in Calls and dialer settings.   |
| calls.ts:113         | Vobiz is not connected on this server.                                                                                                                                    | R6, R8                                  | Calling isn't set up yet. Ask an admin to connect it in Integrations.               |
| calls.ts:114-115     | Prospect calls are off. An admin turns them on in Settings → Compliance once the 140-series number is live.                                                               | R12 (arrow)                             | Prospect calls are off. Ask an admin to turn them on in Compliance settings.        |
| calls.ts:116-117     | No 140-series caller ID is set. Prospect calls must come from a 140-series number (TRAI TCCCPR); an admin sets it in Settings → Lead sourcing.                            | R6, R8, R12                             | No 140-series caller ID is set. Ask an admin to add it in Lead sourcing settings.   |
| calls.ts:118-119     | Outside the calling hours for prospects (09:00–21:00 IST, within the outbound hours).                                                                                     | R7, R8, R12                             | Prospects can be called from 9 am to 9 pm. Try again then.                          |
| calls.ts:120-121     | Manual prospect calls are off. An admin turns them on in Settings → Compliance.                                                                                           | R12                                     | Manual prospect calls are off. Ask an admin to turn them on in Compliance settings. |
| calls.ts:122         | Automatic calling isn't set up on this server.                                                                                                                            | R6 ("server"), R8                       | Automatic calling isn't set up. Switch to Manual or ask an admin.                   |
| calls.ts:124         | This number was already called today for another business line.                                                                                                           | R4                                      | This phone number was already called today for another business line.               |
| calls.ts:129         | Called today for ${line} by ${name}                                                                                                                                       | R8 (no next step, ok as reason)         | Already called today by ${name} for ${line}. Try again tomorrow.                    |
| calls.ts:168         | Ringing the customer                                                                                                                                                      | R4                                      | Ringing the contact                                                                 |
| calls.ts:171         | You did not answer                                                                                                                                                        | R13 (contraction for tone)              | You didn't answer                                                                   |
| calls.ts:175         | Did not connect                                                                                                                                                           | R13                                     | Didn't connect                                                                      |
| calls.ts:178         | DND blocked                                                                                                                                                               | R6                                      | Blocked by DND                                                                      |

### packages/shared/src/ai-calls.ts

| file:line         | Current text                                                                                 | Rule                               | Final replacement                                                         |
| ----------------- | -------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------- |
| ai-calls.ts:18    | Discovery call requested                                                                     | R4 (same outcome as team "Booked") | Meeting booked                                                            |
| ai-calls.ts:22    | Asked us to stop                                                                             | R4                                 | Opted out                                                                 |
| ai-calls.ts:23    | Transferred to a person                                                                      | R4                                 | Transferred to agent                                                      |
| ai-calls.ts:40    | The phone number is not valid.                                                               | R13                                | Phone number isn't valid.                                                 |
| ai-calls.ts:41    | The number appears more than once in this list.                                              | R4                                 | Phone number appears more than once in this list.                         |
| ai-calls.ts:42    | This number has asked us to stop.                                                            | R4                                 | Contact opted out.                                                        |
| ai-calls.ts:43-44 | No valid AI call consent: the contact did not choose a phone call, or its basis has expired. | R6 ("basis"), R5                   | Contact hasn't agreed to AI calls, or their consent has expired.          |
| ai-calls.ts:45    | Scraped prospects are for manual outreach only.                                              | R6 ("scraped")                     | Prospects can't get AI calls.                                             |
| ai-calls.ts:46    | Outside the outbound calling hours.                                                          | OK                                 | Outside calling hours.                                                    |
| ai-calls.ts:47    | The attempt limit for this number is reached.                                                | R4                                 | Phone number has reached its call limit.                                  |
| ai-calls.ts:48-49 | AI calls to real customers are off; only listed test numbers can be called.                  | R4, R12 (semicolon chain)          | AI calls to real contacts are off. Only test phone numbers can be called. |
| ai-calls.ts:83    | Waiting for retry                                                                            | R4                                 | Retry scheduled                                                           |

### packages/shared/src/whatsapp.ts

| file:line      | Current text                   | Rule                                                             | Final replacement  |
| -------------- | ------------------------------ | ---------------------------------------------------------------- | ------------------ |
| whatsapp.ts:17 | Team                           | R4 (conversation handled by a person; "Team" clashes with Teams) | Agent              |
| whatsapp.ts:40 | Asked for a person             | R4                                                               | Asked for an agent |
| whatsapp.ts:44 | Outside what the AI may answer | R5 (label over 3 words)                                          | Out of AI scope    |

### packages/shared/src/permissions.ts

| file:line         | Current text       | Rule                       | Final replacement |
| ----------------- | ------------------ | -------------------------- | ----------------- |
| permissions.ts:90 | Lead gen agent     | R6 ("lead gen" jargon), R4 | Sales agent       |
| permissions.ts:91 | Lead gen team lead | R6                         | Sales team lead   |

Note: role names are stored in the database and `worksProspects` compares the literal "Admin". Renaming needs a migration; flag for the owner, do not rename in code alone.

### packages/shared/src/errors.ts, index.ts, google-categories.ts

No user-visible text in errors.ts or index.ts. google-categories.ts holds 4,036 lowercase Google Maps category values from Apify. They are vendor data, shown as search options. Two R13 issues visible to users: US spellings such as "anesthesiologist" and duplicate pairs such as "amphitheater"/"amphitheatre". They must stay as Apify accepts them; display them with first letter capitalised (R1). No per-string changes.

### frontend/src/lib/format.ts

| file:line                    | Current text                                               | Rule          | Final replacement                                                            |
| ---------------------------- | ---------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------- |
| format.ts:12, 19, 29, 35, 48 | — (empty value)                                            | R12 (em dash) | Not set                                                                      |
| format.ts:69                 | Today ${time}                                              | R7            | Today, ${time}                                                               |
| format.ts:71                 | Tomorrow ${time}                                           | R7            | Tomorrow, ${time}                                                            |
| format.ts (missing)          | no relative-time helper; timelines show full date and time | R7            | Add `formatRelative`: "2 hours ago" under 7 days, else "6 Dec 2026, 4:30 pm" |

`formatDate` and `formatDateTime` (en-IN, medium, IST) already produce "6 Dec 2026" and "6 Dec 2026, 4:30 pm". `formatRupees` is correct.

### frontend/src/lib/api.ts, auth-errors.ts, admin-api.ts

| file:line          | Current text                                                | Rule              | Final replacement                                                                                      |
| ------------------ | ----------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------ |
| api.ts:82          | Something went wrong. Please try again.                     | R8                | Something went wrong. Try again.                                                                       |
| api.ts:112         | Sign-in failed. Please try again.                           | R8                | Sign-in failed. Try again.                                                                             |
| auth-errors.ts:14  | Sign-in didn't complete. Please try again.                  | R8                | Sign-in didn't finish. Try again.                                                                      |
| auth-errors.ts:6   | Only @aeternatechlabs.com accounts can sign in to Leadbase. | R8 (no next step) | Only @aeternatechlabs.com accounts can sign in. Use your work account.                                 |
| auth-errors.ts:9   | This account can't sign in this way.                        | R8                | This account can't sign in this way. Use Sign in with Microsoft.                                       |
| auth-errors.ts:10  | Sign-in was cancelled.                                      | R8                | Sign-in was cancelled. Try again when you're ready.                                                    |
| admin-api.ts:84    | Something went wrong. Please try again.                     | R8                | Something went wrong. Try again.                                                                       |
| admin-api.ts:74-84 | `toastError` shows every API error only in a toast          | R11               | Keep the toast for background actions; forms and dialogs must also show the error inline (InlineAlert) |
| api.ts:81-82       | raw server `error.message` passed to the UI                 | R8                | Show server text only for the vetted messages in the backend section; map everything else by code      |

### frontend/src/lib/nav.ts

| file:line | Current text | Rule                        | Final replacement |
| --------- | ------------ | --------------------------- | ----------------- |
| nav.ts:79 | Searches     | R4 (glossary: Saved search) | Saved searches    |

### frontend/src/lib/permission-labels.ts

| file:line               | Current text                                       | Rule        | Final replacement      |
| ----------------------- | -------------------------------------------------- | ----------- | ---------------------- |
| permission-labels.ts:19 | Start/stop recording                               | R12 (slash) | Control recording      |
| permission-labels.ts:23 | Manage lead sourcing (searches, assigning, agents) | R5          | Manage lead sourcing   |
| permission-labels.ts:24 | Receive and work prospects                         | R5          | Work prospects         |
| permission-labels.ts:25 | Edit Lead sourcing settings                        | R1          | Edit sourcing settings |
| permission-labels.ts:27 | Approve knowledge base                             | R13         | Approve knowledge      |
| permission-labels.ts:70 | Administration (Admin only)                        | R5          | Admin only             |

Other lib files (auth.ts, live.ts, list-keys.ts, url-state.ts, crm-api.ts, calls-api.ts, ai-calls-api.ts, sourcing-api.ts, whatsapp-api.ts) hold no user-visible text. live.ts:24 toasts `data.title` from the server, so notification titles must follow R11 where the backend builds them (outside this scope).

### frontend/src/components/app-shell.tsx

| file:line         | Current text                                                           | Rule         | Final replacement                      |
| ----------------- | ---------------------------------------------------------------------- | ------------ | -------------------------------------- |
| app-shell.tsx:238 | You're on duty. New leads can come to you.                             | R11          | You're on duty                         |
| app-shell.tsx:238 | You're off duty.                                                       | R11          | You're off duty                        |
| app-shell.tsx:302 | Import leads from CSV                                                  | R2 (4 words) | Import leads                           |
| app-shell.tsx:503 | Check your connection. If it keeps happening, the service may be down. | R8           | Check your connection, then try again. |

### frontend/src/components/activity.tsx

| file:line        | Current text                                       | Rule                          | Final replacement                                            |
| ---------------- | -------------------------------------------------- | ----------------------------- | ------------------------------------------------------------ |
| activity.tsx:35  | Write the note.                                    | R8                            | Write a note first.                                          |
| activity.tsx:89  | Choose when it is due.                             | R13                           | Choose a due date.                                           |
| activity.tsx:148 | Due (IST)                                          | R6, R7 (IST is the only zone) | Due                                                          |
| activity.tsx:244 | No open tasks.                                     | R9                            | No open tasks yet                                            |
| activity.tsx:271 | Nothing yet. Notes, tasks and changes appear here. | R9                            | No activity yet. Notes, tasks and stage changes appear here. |
| activity.tsx:290 | formatDateTime(item.at) on the timeline            | R7 (relative under 7 days)    | 2 hours ago (relative), full date and time after 7 days      |

### frontend/src/components/ai-calls.tsx

| file:line       | Current text           | Rule | Final replacement                                |
| --------------- | ---------------------- | ---- | ------------------------------------------------ |
| ai-calls.tsx:77 | Assistant              | R4   | AI agent                                         |
| ai-calls.tsx:98 | The calls didn't load. | R8   | Calls didn't load. Reload the page to try again. |
| ai-calls.tsx:99 | No AI calls yet.       | R9   | No AI calls yet                                  |

### frontend/src/components/calls.tsx

| file:line         | Current text                                                                                                                | Rule                             | Final replacement                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------- |
| calls.tsx:113     | Your phone is ringing. Answer it to call the customer.                                                                      | R11, R4                          | Your phone is ringing                                                        |
| calls.tsx:71      | Recorded: Record all calls is on                                                                                            | R13                              | Recorded: all calls are recorded                                             |
| calls.tsx:218     | Prospect in these lines (aria-label)                                                                                        | R4                               | Prospect in these business lines                                             |
| calls.tsx:255     | Record                                                                                                                      | R2                               | Start recording                                                              |
| calls.tsx:330     | Delete this recording?                                                                                                      | R10                              | Delete recording?                                                            |
| calls.tsx:332-333 | The audio is deleted now and cannot be recovered. The call stays in the list, and the deletion is written to the audit log. | R10, R5                          | The call stays in the list and the deletion is logged. This can't be undone. |
| calls.tsx:349     | Delete recording                                                                                                            | R10 (confirm button is the verb) | Delete                                                                       |

### frontend/src/components/change-line.tsx

| file:line               | Current text                                                                                                                                                  | Rule                                      | Final replacement                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| change-line.tsx:101-103 | {n} selected. Each moved prospect starts again in the new line: its outcome and reasons are cleared and its open tasks are closed. Unanswered calls are kept. | R5, R4                                    | {n} selected. Moved prospects lose their outcome, reasons and open tasks. Unanswered calls are kept.                                              |
| change-line.tsx:109     | {n} moved to {name ?? "the new line"}.                                                                                                                        | R7 (plural), R4                           | 1 prospect moved to {name} / {n} prospects moved to {name} (fallback "the new business line")                                                     |
| change-line.tsx:135-140 | {n} have no website of their own / have their own website and won't be handed out automatically. {line} hands out only prospects {rule label lower-cased}.    | R4, R5, R13 (sentence built from a label) | {n} won't be handed out automatically. {Business line} only takes prospects that have their own website. (or "that have no website of their own") |
| change-line.tsx:166     | Then                                                                                                                                                          | R5 (unclear legend)                       | After moving                                                                                                                                      |
| change-line.tsx:171     | Split among people, round-robin                                                                                                                               | R6, R5                                    | Split between people                                                                                                                              |
| change-line.tsx:193     | Nobody active and unpaused has this business line.                                                                                                            | R13                                       | No available agents work this business line.                                                                                                      |
| change-line.tsx:197     | Person (aria-label)                                                                                                                                           | R4                                        | Owner                                                                                                                                             |
| change-line.tsx:198     | Choose a person                                                                                                                                               | R4                                        | Choose an owner                                                                                                                                   |
| change-line.tsx:245     | Move {n}                                                                                                                                                      | R2                                        | Move prospects                                                                                                                                    |

### frontend/src/components/refer-line.tsx

| file:line            | Current text                                                                         | Rule             | Final replacement                                                             |
| -------------------- | ------------------------------------------------------------------------------------ | ---------------- | ----------------------------------------------------------------------------- |
| refer-line.tsx:76    | Refer to another line                                                                | R2 (4 words), R4 | Refer prospect                                                                |
| refer-line.tsx:81    | Refer to another line                                                                | R4               | Refer to another business line                                                |
| refer-line.tsx:83-84 | The business becomes a prospect in that line's pool. This prospect keeps its status. | R4               | The business joins that business line's pool. This prospect keeps its status. |
| refer-line.tsx:60    | Referred to ${name}. It waits in that line's pool.                                   | R11              | Prospect referred                                                             |
| refer-line.tsx:61    | Already a prospect in ${name}. A note was added there.                               | R11              | Note added to existing prospect                                               |
| refer-line.tsx:101   | Note for that line (optional)                                                        | R4, R5           | Note (optional)                                                               |

### frontend/src/components/crm.tsx

| file:line       | Current text                                                                                                                            | Rule                      | Final replacement                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------- |
| crm.tsx:84      | Stopped                                                                                                                                 | R4 (glossary)             | Opted out                                                                                      |
| crm.tsx:131     | Filter trigger shows "{label}" plus a count badge                                                                                       | R3                        | One value set: "{Field}: {Value}"; several: "{Field}: {n}"                                     |
| crm.tsx:194     | Name the view.                                                                                                                          | R8                        | Give the view a name.                                                                          |
| crm.tsx:200     | Saved "${name}"                                                                                                                         | R11                       | View saved                                                                                     |
| crm.tsx:215     | Deleted "${viewName}"                                                                                                                   | R11                       | View deleted                                                                                   |
| crm.tsx:227     | Views                                                                                                                                   | R4 (glossary: Saved view) | Saved views                                                                                    |
| crm.tsx:241     | All records                                                                                                                             | R3 (no "All" option)      | Default view                                                                                   |
| crm.tsx:266     | Save current filters…                                                                                                                   | R12 (ellipsis), R2        | Save view                                                                                      |
| crm.tsx:273     | Save this view                                                                                                                          | R2                        | Save view                                                                                      |
| crm.tsx:275-276 | It keeps the current filters and sort. Anyone you share the page link with sees the same list, limited to what they are allowed to see. | R5 (over 20 words)        | Saves the current filters and sort. People you share it with see only records they can access. |
| crm.tsx:334-335 | Tick only what the customer agreed to. Calls and AI calls about an enquiry are allowed for 7 days, then need a new enquiry.             | R4, R5                    | Tick only what the contact agreed to. Enquiry calls are allowed for 7 days.                    |
| crm.tsx:357     | How and when did they agree?                                                                                                            | R5                        | Consent details                                                                                |
| crm.tsx:435     | The download didn't work. Please try again.                                                                                             | R8                        | The download didn't finish. Try again.                                                         |

### frontend/src/components/list-tools.tsx

| file:line              | Current text                                                                                                                                                                                               | Rule                        | Final replacement                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| list-tools.tsx:128-130 | ${label} ${n} contacts. ${m} were outside your access and not changed.                                                                                                                                     | R11, R7 (plural)            | {n} contacts updated (when some skipped: {n} updated, {m} skipped); "1 contact" for one                                     |
| list-tools.tsx:182     | Assigned to ${name}:                                                                                                                                                                                       | R11                         | Contacts assigned                                                                                                           |
| list-tools.tsx:205     | Tagged ${name}:                                                                                                                                                                                            | R11                         | Tag added                                                                                                                   |
| list-tools.tsx:148     | Stopped all contact with                                                                                                                                                                                   | R11                         | Contact stopped                                                                                                             |
| list-tools.tsx:145     | Say why, for example: asked by email to stop.                                                                                                                                                              | R8                          | Add a reason, for example: asked by email to stop.                                                                          |
| list-tools.tsx:233-235 | Every consent of the selected contacts is withdrawn and their phones and emails go on the suppression list, so no call, WhatsApp or email reaches them from Leadbase. Only a compliance admin can lift it. | R5, R6 ("suppression list") | Their consent is withdrawn and Leadbase stops all calls, WhatsApp messages and emails to them. Only an admin can undo this. |

### frontend/src/components/outcome-form.tsx

| file:line                | Current text                                                                                  | Rule    | Final replacement                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------- |
| outcome-form.tsx:130     | Saved: ${outcome label}                                                                       | R11     | Outcome saved                                                                       |
| outcome-form.tsx:118     | Choose when.                                                                                  | R8      | Choose a date and time.                                                             |
| outcome-form.tsx:140     | Send by (leave empty for today)                                                               | R5      | Send by (helper text: "Leave empty for today.")                                     |
| outcome-form.tsx:143     | Call back at                                                                                  | R4      | Callback time                                                                       |
| outcome-form.tsx:195     | They asked for it on                                                                          | R5, R13 | Send through                                                                        |
| outcome-form.tsx:215-216 | Send it from your own {channel}, then mark the task done in Tasks. Leadbase does not send it. | R13     | Send it from your own {channel}, then mark the task done. Leadbase doesn't send it. |
| outcome-form.tsx:242     | Or pick a date and time                                                                       | R5      | Other date                                                                          |

### frontend/src/components/prospect-call.tsx

| file:line             | Current text                                                                              | Rule         | Final replacement                                                       |
| --------------------- | ----------------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------- |
| prospect-call.tsx:126 | Number copied                                                                             | R4           | Phone number copied                                                     |
| prospect-call.tsx:128 | Couldn't copy. Select the number and copy it. (toast.error only)                          | R11, R4      | Inline: Couldn't copy the phone number. Select it and copy it yourself. |
| prospect-call.tsx:189 | Manual: call from your own phone, then save the outcome. Saved as "Manual, not recorded". | R5           | Call from your own phone, then save the outcome here.                   |
| prospect-call.tsx:220 | Didn't call                                                                               | R2           | Cancel call                                                             |
| prospect-call.tsx:248 | Your phone is ringing. Answer it to call the prospect.                                    | R11          | Your phone is ringing                                                   |
| prospect-call.tsx:285 | Call from my phone instead                                                                | R2 (5 words) | Call manually                                                           |
| prospect-call.tsx:308 | Couldn't check this call. Reload the page.                                                | R8           | Couldn't check if this call is allowed. Reload the page.                |

### frontend/src/components/notifications-menu.tsx

| file:line                 | Current text                                      | Rule | Final replacement                                          |
| ------------------------- | ------------------------------------------------- | ---- | ---------------------------------------------------------- |
| notifications-menu.tsx:80 | Notifications didn't load.                        | R8   | Notifications didn't load. Reopen this menu to try again.  |
| notifications-menu.tsx:84 | Nothing yet. New leads and due tasks appear here. | R9   | No notifications yet. New leads and due tasks appear here. |

### frontend/src/components/list-states.tsx

| file:line          | Current text                            | Rule | Final replacement                      |
| ------------------ | --------------------------------------- | ---- | -------------------------------------- |
| list-states.tsx:29 | error.message (raw server text)         | R8   | Check your connection, then try again. |
| list-states.tsx:29 | Something went wrong. Please try again. | R8   | Check your connection, then try again. |

No findings: auth-card.tsx, brand.tsx, forbidden.tsx, global-search.tsx, inline-alert.tsx, file-drop.tsx.

### packages/ui/src/components

No strings break a rule. dialog.tsx uses "Close" as the default close label, which R2 allows. The other components render caller text only.

### App layout and page metadata

| file:line                                  | Current text     | Rule                          | Final replacement         |
| ------------------------------------------ | ---------------- | ----------------------------- | ------------------------- |
| app/(app)/sourcing/searches/page.tsx:5     | Searches         | R4                            | Saved searches            |
| app/(app)/sourcing/searches/run/page.tsx:7 | Search results   | R4 (the page reviews one run) | Search run                |
| app/(app)/settings/hours/page.tsx:5        | Hours            | R4 (nav says Business hours)  | Business hours            |
| app/(app)/settings/calls/page.tsx:5        | Calls and dialer | R4                            | Calls and dialer settings |
| app/(app)/import/page.tsx:5                | Import           | R5 (unclear alone)            | Import leads              |

app/layout.tsx and app/page.tsx have no findings.

### Backend user-facing errors (backend/src)

Webhook errors (webhooks/*.ts), CSRF origin checks and internal log text are left out because the CRM never shows them.

| file:line                        | Current text                                                                                        | Rule                     | Final replacement                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| lib/errors.ts:33                 | `${what} not found` (no full stop, no next step; used by 24 callers)                                | R8                       | `${what} not found. It may have been deleted.`                                                    |
| lib/errors.ts:45                 | `${provider} refused the request: ${message}${code}`                                                | R6, R8 (raw vendor text) | `${provider} didn't respond. Try again in a few minutes.` (log the raw message)                   |
| lib/errors.ts (validation)       | Some fields are invalid.                                                                            | R8                       | Some fields need fixing. Check the highlighted fields.                                            |
| lib/errors.ts (413)              | Request body is too large.                                                                          | R6                       | This file is too large. Use a smaller file.                                                       |
| lib/errors.ts (400)              | Malformed request.                                                                                  | R6, R8                   | Leadbase couldn't read that request. Reload the page and try again.                               |
| lib/errors.ts (500)              | Something went wrong. Please try again.                                                             | R8                       | Something went wrong. Try again.                                                                  |
| http/csrf.ts:55                  | Missing or invalid CSRF token. Reload the page and try again.                                       | R6                       | Your session needs refreshing. Reload the page and try again.                                     |
| modules/access/scope.ts:49       | You do not have permission to do this.                                                              | R8                       | You don't have access to do this. Ask an admin if you need it.                                    |
| modules/dialer/routes.ts:198     | You do not have permission to download recordings.                                                  | R8                       | You can't download recordings. Ask an admin if you need to.                                       |
| modules/activity/service.ts:437  | You do not have permission to export data.                                                          | R8                       | You can't export data. Ask an admin if you need to.                                               |
| modules/dialer/service.ts:1003   | `Vobiz refused the call: ${message}`                                                                | R6, R8                   | The call didn't go through. Try again in a minute.                                                |
| modules/whatsapp/service.ts:185  | `WhatsApp did not accept the message: ${error}`                                                     | R8 (raw vendor text)     | WhatsApp didn't accept this message. Try again or send a template.                                |
| modules/sourcing/service.ts:1497 | `Apify refused the run: ${message}`                                                                 | R8 (raw vendor text)     | The search didn't start. Check the Apify budget in Integrations.                                  |
| modules/whatsapp/service.ts:110  | WhatsApp is not connected. Add the Meta keys to the server settings.                                | R6                       | WhatsApp isn't connected. Ask an admin to connect it in Integrations.                             |
| modules/templates/service.ts:108 | WhatsApp is not connected on this server.                                                           | R6, R8                   | WhatsApp isn't connected. Ask an admin to connect it in Integrations.                             |
| modules/templates/service.ts:167 | WhatsApp is not connected.                                                                          | R8                       | WhatsApp isn't connected. Ask an admin to connect it in Integrations.                             |
| modules/whatsapp/routes.ts:457   | Gemini is not connected on this server.                                                             | R6, R8                   | AI replies aren't set up. Ask an admin to connect them in Integrations.                           |
| modules/dialer/service.ts:1217   | This number is not on the company's Vobiz account.                                                  | R4, R8                   | This phone number isn't on the company's Vobiz account. Choose another.                           |
| modules/dialer/service.ts:1211   | A 140-series number starts with +91140 and has 7 more digits.                                       | R4                       | A 140-series phone number starts with +91140 and has 7 more digits.                               |
| modules/crm/routes.ts:463        | Set the 140-series caller ID in Settings → Lead sourcing before turning on prospect calls.          | R12 (arrow)              | Set the 140-series caller ID in Lead sourcing settings first.                                     |
| modules/sourcing/service.ts:2170 | Join a team in Settings → Teams to assign prospects.                                                | R12                      | Join a team to assign prospects. Ask an admin to add you.                                         |
| modules/sourcing/service.ts:2344 | Join a team in Settings → Teams to move prospects.                                                  | R12                      | Join a team to move prospects. Ask an admin to add you.                                           |
| modules/sourcing/service.ts:2099 | Only lead-generation agents receive prospects. Admins and managers assign them.                     | R4, R6                   | Only agents receive prospects. Admins and managers assign them.                                   |
| modules/sourcing/service.ts:2353 | You can only move prospects to lines your team works.                                               | R4                       | You can only move prospects to your team's business lines.                                        |
| modules/sourcing/service.ts:2376 | Everyone ticked must be active, unpaused and have that business line.                               | R8                       | Untick anyone who is inactive, paused or not on that business line.                               |
| modules/sourcing/service.ts:2587 | This business was closed as Wrong number, DND blocked or Do not contact, so it can't be referred.   | R5, R4                   | This prospect was closed as Wrong number, Blocked by DND or Do not contact. It can't be referred. |
| modules/sourcing/service.ts:2854 | Convert a prospect only after it is marked Interested or Booked.                                    | R4                       | Mark the prospect Interested or Meeting booked before converting it.                              |
| modules/sourcing/service.ts:2132 | You have pulled the daily maximum of ${n} extra prospects.                                          | R8                       | You've had your ${n} extra prospects for today. Try again tomorrow.                               |
| modules/dialer/service.ts:659    | Send info is for prospects. Choose Callback and add a note instead.                                 | R4 (renamed outcome)     | Send details is for prospects. Choose Callback and add a note instead.                            |
| modules/dialer/service.ts:1279   | Save the outcome of your call to ${name} first, or mark it "Didn't call".                           | R2 (renamed button)      | Save the outcome of your call to ${name} first, or choose Cancel call.                            |
| modules/dialer/service.ts:1349   | This call was started more than 2 hours ago, so its outcome can no longer be saved. Tap Call again. | R5                       | This call started over 2 hours ago and can't be saved. Tap Call again.                            |
| modules/dialer/service.ts:931    | You are already on a call.                                                                          | R8                       | You're already on a call. End it first.                                                           |
| modules/dialer/service.ts:1141   | Recording on this call follows its call type's rule.                                                | R8                       | This call type sets recording. You can't change it.                                               |
| modules/consent/service.ts:275   | This contact has asked us to stop.                                                                  | R4                       | This contact opted out.                                                                           |
| modules/dialer/service.ts:188    | This prospect is closed and cannot be called.                                                       | R13                      | This prospect is closed and can't be called.                                                      |
| modules/whatsapp/service.ts:643  | This contact has no WhatsApp opt-in. Templates go only to people who chose WhatsApp.                | R13                      | This contact hasn't agreed to WhatsApp. Templates go only to people who did.                      |
| modules/whatsapp/routes.ts:461   | There is no live knowledge yet.                                                                     | R8                       | No live knowledge yet. Make a version live in Knowledge base.                                     |
| modules/roles/service.ts:113     | Built-in roles cannot be renamed.                                                                   | R13                      | Built-in roles can't be renamed.                                                                  |
| modules/roles/service.ts:154     | Built-in roles cannot be deleted.                                                                   | R13                      | Built-in roles can't be deleted.                                                                  |
| modules/users/service.ts:141     | The break-glass account is always an admin.                                                         | R6                       | The emergency admin account is always an admin.                                                   |
| modules/sourcing/service.ts:1160 | You cannot change your own call mode. Your manager or team lead sets it.                            | R13                      | You can't change your own call mode. Your manager or team lead sets it.                           |
| modules/sourcing/service.ts:1022 | A business line with this name exists.                                                              | R13                      | A business line with this name already exists.                                                    |
| modules/dialer/routes.ts:247     | A call type with this name exists.                                                                  | R13                      | A call type with this name already exists.                                                        |
| modules/templates/service.ts:62  | A template with this name and language exists.                                                      | R13                      | A template with this name and language already exists.                                            |
| modules/dialer/routes.ts:302     | The Inbound call type sets the rule for inbound calls; rename it instead.                           | R12 (semicolon)          | The Inbound call type can't be deleted. Rename it instead.                                        |
| modules/invites/service.ts:105   | Role not found.                                                                                     | R8                       | Role not found. Choose another.                                                                   |
| modules/invites/service.ts:109   | Team not found.                                                                                     | R8                       | Team not found. Choose another.                                                                   |
| modules/invites/service.ts:118   | Business line not found.                                                                            | R8                       | Business line not found. Choose another.                                                          |
| modules/import/service.ts:95     | The first row must have a Name column and a Phone or Email column.                                  | R4                       | The first row needs a Name column and a Phone number or Email column.                             |
| modules/auth/middleware.ts:60    | This account has been deactivated.                                                                  | R8                       | This account has been deactivated. Ask an admin if you need access again.                         |

Messages not listed (for example "Choose a call type.", "The file is empty.", "Only drafts can be approved.", "Work your untouched prospects first.") already pass.

## 3. Counts per file

| File                                                  | Findings |
| ----------------------------------------------------- | -------- |
| packages/shared/src/crm.ts                            | 10       |
| packages/shared/src/sourcing.ts                       | 20       |
| packages/shared/src/calls.ts                          | 23       |
| packages/shared/src/ai-calls.ts                       | 12       |
| packages/shared/src/whatsapp.ts                       | 3        |
| packages/shared/src/permissions.ts                    | 2        |
| frontend/src/lib/format.ts                            | 4        |
| frontend/src/lib/api.ts, auth-errors.ts, admin-api.ts | 9        |
| frontend/src/lib/nav.ts                               | 1        |
| frontend/src/lib/permission-labels.ts                 | 6        |
| frontend/src/components/app-shell.tsx                 | 4        |
| frontend/src/components/activity.tsx                  | 6        |
| frontend/src/components/ai-calls.tsx                  | 3        |
| frontend/src/components/calls.tsx                     | 7        |
| frontend/src/components/change-line.tsx               | 9        |
| frontend/src/components/refer-line.tsx                | 6        |
| frontend/src/components/crm.tsx                       | 13       |
| frontend/src/components/list-tools.tsx                | 6        |
| frontend/src/components/outcome-form.tsx              | 7        |
| frontend/src/components/prospect-call.tsx             | 7        |
| frontend/src/components/notifications-menu.tsx        | 2        |
| frontend/src/components/list-states.tsx               | 2        |
| packages/ui/src/components                            | 0        |
| app page metadata                                     | 5        |
| backend/src user-facing errors                        | 50       |
| **Total**                                             | **218**  |
