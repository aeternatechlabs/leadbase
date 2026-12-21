# Appendix: filters, toolbars, tabs, views, sort, columns and bulk actions

Audit date: 6 Dec 2026. Scope: every list page under `frontend/src/app/(app)`. This file comes from reading the code. The live browser check (step 2) could not run because the dev server was down (`localhost:3000` refused the connection and nothing listened on API port 4000). No screenshots exist under `lb-filters/`. Where a finding depends on rendering (row count, wrapping), it is worked out from the classes in the code and from the owner's screenshot, and is marked **(code)**.

Paths below are relative to `frontend/src/` unless they start with `packages/` or `backend/`.

---

## 1. Inventory

Legend: **type** = chip (toggle button in a row), tab, select (single), multi (checkbox menu, `FilterMenu`), text, date (native `<input type="date">`). "Default" is what the control shows with an empty URL.

### 1.1 Prospects (`app/(app)/sourcing/prospects/prospects-view.tsx`)

| Control                         | Type                     | Trigger label now                   | Options (exact text)                                                                                           | Default                                             | URL param                                 | Duplicates                                     | file:line                                                |
| ------------------------------- | ------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------- | ---------------------------------------------- | -------------------------------------------------------- |
| Business line row               | chip                     | line name                           | All lines, then each line name (agent: own lines only; hidden if 1 line)                                       | All lines                                           | `line`                                    | Yes: line select below                         | :292-306                                                 |
| Work row                        | chip with count          | label + count                       | All, To call _n_, Retry _n_, Follow-ups _n_, Closed / converted _n_ (All has no count)                         | All                                                 | `tab` (clears `status`, `sort`)           | Yes: Status select; "My follow-ups" saved view | :308-331                                                 |
| Search                          | text                     | placeholder "Name, phone, website…" | –                                                                                                              | empty                                               | `q` (on submit)                           | –                                              | :333-349                                                 |
| Phone                           | select                   | value only: "Has phone"             | Has phone, No phone, Any phone                                                                                 | Has phone                                           | `phone` (`no`/`any`; absent = yes)        | –                                              | :353-362                                                 |
| Status                          | select                   | value only: "Any status"            | Any status, Waiting for review, In the pool, Untouched, Follow-up, Retry, Closed, Converted to lead, Discarded | Any status                                          | `status`                                  | Yes: Work row                                  | :363-366, labels `packages/shared/src/sourcing.ts:25-34` |
| Business line                   | select                   | value only: "Any line" / line name  | Any line, each line                                                                                            | Any line                                            | `line`                                    | Yes: line chips                                | :367-382                                                 |
| Owner (managers)                | select                   | value only: "Any owner"             | Any owner, Unassigned, each agent                                                                              | Any owner                                           | `owner`                                   | Partly: "Unassigned pool" view                 | :383-389                                                 |
| Phone type                      | select (More)            | "Any phone type"                    | Any phone type, Mobile, Landline, Toll-free, Other                                                             | Any                                                 | `phoneType`                               | –                                              | :394-397                                                 |
| Website                         | select (More)            | "Any website"                       | Any website, Has its own website, No own website                                                               | Any (set by line rule)                              | `website`                                 | –                                              | :398-402                                                 |
| Minimum rating                  | select (More)            | "Any rating"                        | Any rating, 3+ stars, 3.5+ stars, 4+ stars, 4.5+ stars                                                         | Any                                                 | `minRating`                               | –                                              | :403-406                                                 |
| Minimum reviews                 | select (More)            | "Any reviews"                       | Any reviews, 10+ reviews, 50+ reviews, 100+ reviews, 500+ reviews                                              | Any                                                 | `minReviews`                              | –                                              | :407-410                                                 |
| Search (saved search, managers) | select (More)            | "Any search"                        | Any search, each saved search name                                                                             | Any                                                 | `search`                                  | Name clashes with the text Search box          | :411-416                                                 |
| Category                        | text (More), label above | "Category"                          | free text, applied on blur, `contains` match                                                                   | empty                                               | `category`                                | –                                              | :417-424, backend `service.ts:881-887`                   |
| Area or pincode                 | text (More), label above | "Area or pincode"                   | free text on blur                                                                                              | empty                                               | `area`                                    | –                                              | :425-432, backend `service.ts:888-895`                   |
| Imported from                   | date (More)              | "Imported from" + mm/dd/yyyy        | native picker                                                                                                  | empty                                               | `from`                                    | –                                              | :433-441                                                 |
| Imported to                     | date (More)              | "Imported to" + mm/dd/yyyy          | native picker                                                                                                  | empty                                               | `to`                                      | –                                              | :442-450                                                 |
| More filters                    | button                   | "More filters" + count              | –                                                                                                              | open if a More filter is in the URL on first render | –                                         | –                                              | `components/list-tools.tsx:318-340`                      |
| Clear filters                   | ghost button             | "Clear filters"                     | wipes the whole query, including `tab` and `line`                                                              | shown when any param except sort/page               | –                                         | –                                              | :474-480, :163                                           |
| Sort                            | select (right)           | value only: "Newest first"          | Newest first, Oldest first, Name A–Z, Highest rated, Most reviews, Recent activity, Next step due              | Newest first                                        | `sort`                                    | –                                              | :483-496                                                 |
| Views                           | menu                     | "Views" or the matching view name   | My prospects, My follow-ups, Unassigned pool (Built-in), saved views, Save current filters…                    | Views                                               | whole query (`view=mine` etc.)            | Yes: My follow-ups = Follow-ups tab            | :95-99, :497-502, `components/crm.tsx:168-260`           |
| Columns                         | menu                     | "Columns"                           | Phone, Category, Area, Rating, Website, Business line, Owner, Status, Next step, Imported                      | all on                                              | localStorage `leadbase.prospects.columns` | –                                              | :82-93, :503                                             |
| Bulk bar (managers)             | region                   | "_n_ selected"                      | Assign ▾ (Return to the pool, agents), Change line, Clear selection                                            | –                                                   | –                                         | own copy, not shared                           | :526-563                                                 |

### 1.2 Leads (`app/(app)/leads/leads-view.tsx`)

| Control            | Type                | Trigger now                                       | Options                                                              | Default    | URL           | Duplicates                       | file:line              |
| ------------------ | ------------------- | ------------------------------------------------- | -------------------------------------------------------------------- | ---------- | ------------- | -------------------------------- | ---------------------- |
| Search             | text                | "Name, phone, email…"                             | –                                                                    | –          | `q`           | –                                | :671-688               |
| Stage (table only) | multi               | "Stage" + count                                   | every stage label                                                    | none       | `stage` (csv) | Board columns                    | :692-698               |
| Business line      | select              | value only: "Every line" (board: first line name) | Every line, each line                                                | Every line | `line`        | –                                | :700-716               |
| Owner              | select              | value only: "Any owner"                           | Any owner, Me, Unassigned, agents                                    | Any owner  | `owner`       | –                                | :718-732               |
| Source             | multi               | "Source" + count                                  | lead sources                                                         | none       | `source`      | –                                | :734-739               |
| Service (More)     | multi               | "Service" + count                                 | services                                                             | none       | `service`     | –                                | :743-749               |
| Tag (More)         | select              | "Any tag"                                         | Any tag, tags                                                        | Any        | `tag`         | –                                | :750-766               |
| Clear filters      | ghost               | "Clear filters"                                   | –                                                                    | –          | –             | Second copy in empty state       | :772-782, :842-846     |
| Views              | menu                | "Views"                                           | All records, saved                                                   | –          | query         | –                                | :785-791               |
| Columns            | menu (own copy)     | "Columns"                                         | Stage, Owner, Phone, Company, Services, Source, Next action, Created | all        | localStorage  | Not the shared `ColumnPicker`    | :86-93, :792-810       |
| Table / Board      | segmented           | icons + text                                      | Table, Board                                                         | Table      | `view`        | –                                | :814-822               |
| Sort               | column headers only | –                                                 | Name, Stage, Next action, Created                                    | -createdAt | `sort`        | No sort menu, unlike other lists | :194, :208, :246, :253 |
| Bulk bar           | region              | "_n_ selected"                                    | Assign, Change stage, Add tag, AI call, Clear selection              | –          | –             | own copy                         | :465-555               |

### 1.3 Contacts (`app/(app)/contacts/contacts-view.tsx`)

| Control         | Type                   | Trigger now             | Options                                                                  | Default      | URL      | file:line                                |
| --------------- | ---------------------- | ----------------------- | ------------------------------------------------------------------------ | ------------ | -------- | ---------------------------------------- |
| Search          | text                   | "Name, phone, email…"   | –                                                                        | –            | `q`      | :130-147                                 |
| Owner           | select                 | "Any owner"             | Any owner, Unassigned, agents                                            | Any          | `owner`  | :151-166                                 |
| Existing client | select                 | "Clients and prospects" | Clients and prospects, Existing clients, Not yet clients                 | any          | `client` | :168-180                                 |
| Tag             | select                 | "Any tag"               | Any tag, tags                                                            | Any          | `tag`    | :182-197                                 |
| Clear filters   | ghost                  | –                       | –                                                                        | –            | –        | :203-207                                 |
| Sort            | select                 | value only              | Newest first, Oldest first, Name A–Z, Name Z–A                           | Newest first | `sort`   | :211-223                                 |
| Views / Columns | menus                  | Views / Columns         | All records + saved; Phone, Email, Company, Owner, Tags, Source, Created | –            | –        | :225-226                                 |
| Bulk bar        | shared `PeopleBulkBar` | "_n_ contacts selected" | Assign, Add tag, Stop all contact, Clear selection                       | –            | –        | :248, `components/list-tools.tsx:96-264` |

### 1.4 Companies (`app/(app)/companies/companies-view.tsx`)

| Control         | Type            | Trigger now              | Options                                                       | Default  | URL      | file:line |
| --------------- | --------------- | ------------------------ | ------------------------------------------------------------- | -------- | -------- | --------- |
| Search          | text            | "Name or website…"       | –                                                             | –        | `q`      | :117-134  |
| Contact owner   | select          | "Any contact owner"      | Any contact owner, Unassigned contacts, agents                | Any      | `owner`  | :138-153  |
| Existing client | select          | "Clients and prospects"  | Clients and prospects, Has an existing client, Has a prospect | any      | `client` | :155-167  |
| Contact tag     | select          | "Any contact tag"        | Any contact tag, tags                                         | Any      | `tag`    | :169-184  |
| Sort            | select          | value only               | Name A–Z, Name Z–A, Newest first, Oldest first                | Name A–Z | `sort`   | :198-210  |
| Views / Columns | menus           | –                        | Website, Contacts, Clients, Leads, Created                    | –        | –        | :212-213  |
| Bulk bar        | `PeopleBulkBar` | "_n_ companies selected" | as contacts                                                   | –        | –        | :235      |

### 1.5 Tasks (`app/(app)/tasks/tasks-view.tsx`)

| Control                   | Type                    | Trigger now           | Options                                                                          | Default                    | URL                                  | Duplicates                                  | file:line        |
| ------------------------- | ----------------------- | --------------------- | -------------------------------------------------------------------------------- | -------------------------- | ------------------------------------ | ------------------------------------------- | ---------------- |
| Show tasks                | segmented tabs          | label                 | All open, Overdue, Today, Upcoming, Done                                         | All open                   | whole query (`due=…`, `status=done`) | Yes: Status, Due selects and built-in Views | :59-65, :273-279 |
| Search                    | text                    | "Task or contact…"    | –                                                                                | –                          | `q`                                  | –                                           | :281-298         |
| Type                      | multi                   | "Type" + count        | task types                                                                       | none                       | `type`                               | –                                           | :302-307         |
| Status                    | select                  | value only: "Open"    | Open, Done, Open and done                                                        | Open                       | `status`                             | Yes: tabs                                   | :309-320         |
| Due                       | select                  | "Any due date"        | Any due date, Overdue, Due today, After today                                    | Any                        | `due`                                | Yes: tabs                                   | :321-334         |
| Due from / Due to (More)  | date with `Field` label | "Due from" / "Due to" | native                                                                           | –                          | `dueFrom`, `dueTo`                   | –                                           | :339-356         |
| Assignee (More, managers) | select                  | "Assigned to me"      | Assigned to me, Anyone, agents                                                   | me                         | `assignee`                           | –                                           | :357-377         |
| Sort                      | select                  | value only            | Due soonest first, Due latest first, Recently completed, Newest first, Title A–Z | dueAt (done: -completedAt) | `sort`                               | –                                           | :391-405         |
| Views                     | menu                    | –                     | the same five tab views as Built-in, saved                                       | –                          | –                                    | Yes: tabs                                   | :406-411         |
| Columns                   | menu                    | –                     | Type, Due, Contact, Assignee, Status, Created                                    | –                          | –                                    | –                                           | :68-75, :412     |
| Bulk bar                  | own                     | "_n_ tasks selected"  | Mark done, Reassign, …                                                           | –                          | –                                    | own copy                                    | :160-200         |

### 1.6 Calls and recordings (`app/(app)/calls/calls-view.tsx`)

| Control                     | Type               | Trigger now                        | Options                                                                             | URL           | file:line      |
| --------------------------- | ------------------ | ---------------------------------- | ----------------------------------------------------------------------------------- | ------------- | -------------- |
| Search                      | text               | "Search transcripts…"              | –                                                                                   | `q`           | :397-415       |
| From / To                   | date, inline label | "From" mm/dd/yyyy, "To" mm/dd/yyyy | native                                                                              | `from`, `to`  | :418-436       |
| Channel                     | select             | "Any channel"                      | Any channel, Team, AI                                                               | `channel`     | :438-441       |
| Outcome                     | multi              | "Outcome" + count                  | team + AI outcomes                                                                  | `outcome`     | :442-447       |
| Direction (More)            | select             | "Any direction"                    | Any direction, Outbound, Inbound                                                    | `direction`   | :452-455       |
| Call type (More)            | select             | "Any call type"                    | call types                                                                          | `callType`    | :456-460       |
| Agent (More)                | select             | "Any agent"                        | agents                                                                              | `agent`       | :461-465       |
| Campaign (More, permission) | select             | "Any campaign"                     | campaigns                                                                           | `campaign`    | :466-472       |
| Lead stage (More)           | multi              | "Lead stage"                       | stages                                                                              | `stage`       | :473-478       |
| Duration (More)             | select             | "Any duration"                     | Over 1 minute, Over 5 minutes, Over 15 minutes                                      | `minDuration` | :479-483       |
| Recording (More)            | select             | "Any recording"                    | Recorded, Not recorded                                                              | `recorded`    | :484-487       |
| Call result (More)          | select             | "Any call result"                  | Completed, No answer, Busy, Declined, DND blocked, Failed, Missed                   | `status`      | :488-503       |
| Manual calls (More)         | select             | "Any manual calls"                 | Manual only, Dialer only                                                            | `manual`      | :504-507       |
| Language (More)             | select             | "Any language"                     | English, Hindi, Kannada, Tamil, Telugu                                              | `language`    | :508-515       |
| Tag (More)                  | select             | "Any tag"                          | tags                                                                                | `tag`         | :516-522       |
| Sort (inside More filters)  | select             | "Any sort"                         | Any sort, Oldest first, Longest first, Shortest first                               | `sort`        | :523-527       |
| Views                       | menu               | –                                  | My calls today, Unreviewed lead calls, Failed AI calls, Calls over 5 minutes, saved | query         | :100, :541-546 |
| Columns                     | menu               | –                                  | Call type, Agent, Outcome, Duration, Recording, Language                            | localStorage  | :92-97, :547   |

The `pick` helper builds "Any " + label lowercased (:373), which produces "Any manual calls" and "Any sort".

### 1.7 Team performance (`app/(app)/team-performance/performance-view.tsx`)

| Control       | Type               | Trigger now               | Options                              | URL                              | file:line      |
| ------------- | ------------------ | ------------------------- | ------------------------------------ | -------------------------------- | -------------- |
| From / To     | date, inline label | native mm/dd/yyyy         | –                                    | `from`, `to`                     | :391-408       |
| Business line | select             | "Every business line"     | Every business line, lines           | `line`                           | :410-424       |
| Team (admins) | select             | "Every team"              | Every team, teams                    | `team`                           | :425-440       |
| Rank by       | select             | "Rank by interested" etc. | "Rank by " + lowercased column label | React state only, not in the URL | :143, :443-455 |

No search, Views or Columns. The controls are in a plain `div`, not `ListToolbar`.

### 1.8 Other lists

| Page                            | Control                                                                                                                                                                 | Notes                                                             | file:line                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------- |
| Inbox                           | Search "Search name or number"; select with sr-only label "Show": Open, Waiting for a person, Assigned to me, AI handling, Team handling, Closed                        | Filter is React state, not URL. Trigger shows the value only.     | `app/(app)/inbox/inbox-view.tsx:68-75, :655-679`        |
| Audit log                       | Select in the page header actions, aria-label "Filter events": All events, Sign-ins, Invites, Users, Roles, Teams, Leads, Contacts, Companies, Tasks, Consent, Settings | Filter placed in the header, unlike every other list. URL `type`. | `app/(app)/audit/audit-view.tsx:30-43, :154-166`        |
| Settings › Users                | Tabs: People, "Invites (_n_ pending)"                                                                                                                                   | Count written in brackets, unlike the prospect chips. No filters. | `app/(app)/settings/users/users-view.tsx:540-545`       |
| Sourcing › Searches (form)      | Website select: All places, With a website, Without a website                                                                                                           | Third wording of the same idea.                                   | `app/(app)/sourcing/searches/searches-view.tsx:340-342` |
| Settings › Sourcing (line rule) | Any, Without their own website, With their own website                                                                                                                  | Fourth wording.                                                   | `packages/shared/src/sourcing.ts:140-144`               |
| AI calls, Templates, Knowledge  | No filters or toolbar                                                                                                                                                   | No change proposed.                                               | –                                                       |

### 1.9 Shared pieces

| Piece            | Behaviour                                                                                                                                               | file:line                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `ListToolbar`    | search + `filters` inline (wrap) + "More filters" (`order-1`) + Clear (`order-2`), `end` group top-right; panel is a bordered `flex-wrap items-end` box | `components/list-tools.tsx:277-363`                       |
| Panel open state | `useState(moreCount > 0)` is read once, so it is only open on first render when a More filter is set                                                    | `components/list-tools.tsx:297`                           |
| `FilterMenu`     | the only trigger that shows the field name ("Stage 2")                                                                                                  | `components/crm.tsx:109-162`                              |
| `SavedViews`     | trigger shows a view name only when the query matches exactly                                                                                           | `components/crm.tsx:168-260`                              |
| Table head       | `text-xs font-medium uppercase tracking-wide`                                                                                                           | `packages/ui/src/components/table.tsx:69`                 |
| Button `sm`      | `h-8` (32px); Input default `h-9` (36px), lists override with `h-8`                                                                                     | `packages/ui/src/components/button.tsx:18`, `input.tsx:6` |
| URL state        | `set()` deletes a key on empty and resets `page`                                                                                                        | `lib/url-state.ts:10-29`                                  |

---

## 2. Problems

| #   | Problem                                                                                                                                                                                                                                                                                                   | Evidence                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| P1  | **Business line appears twice on prospects.** The chip row and the select write the same `line` param.                                                                                                                                                                                                    | `prospects-view.tsx:292-306` and `:367-382`; owner screenshot                                                       |
| P2  | **Status appears three times on prospects.** The Work row, the Status select and the "My follow-ups" view all filter status. A tab click silently clears `status` (:323), so the two can disagree.                                                                                                        | `:308-331`, `:363-366`, `:97`                                                                                       |
| P3  | **Status appears three times on tasks.** The segmented tabs, the Status and Due selects, and the built-in Views list all set the same queries.                                                                                                                                                            | `tasks-view.tsx:59-65, :273-279, :309-334, :406-411`                                                                |
| P4  | **Most triggers show only the value.** "Has phone", "Any status", "Any owner", "Tech Labs services", "Newest first", "Clients and prospects" do not name their field. Only `FilterMenu` shows a field name. You can't tell "Tech Labs services" (line) from a status.                                     | `prospects-view.tsx:246-247` (`<SelectValue />`), `contacts-view.tsx:155,172`, `crm.tsx:129`                        |
| P5  | **"Any" wording varies:** Any status / Any line / Every line / Every business line / Every team / Anyone / All lines / All records / All events / Clients and prospects / Any manual calls / Any sort.                                                                                                    | inventory above; `calls-view.tsx:373`                                                                               |
| P6  | **Website has four wordings:** "Has its own website / No own website" (list), "With a website / Without a website / All places" (search form), "With/Without their own website" (line rule). The list label is also mixed grammar ("Has its own" vs "No own").                                            | `prospects-view.tsx:400-401`, `searches-view.tsx:340-342`, `shared/src/sourcing.ts:140-144`                         |
| P7  | **Option grammar is mixed.** "3+ stars" vs "Over 5 minutes" vs "Due today / After today" vs "Manual only / Dialer only"; "Has phone" vs "No phone" vs "Any phone".                                                                                                                                        | `prospects-view.tsx:356-360, :405, :409`, `calls-view.tsx:479-507`, `tasks-view.tsx:329-332`                        |
| P8  | **Category and Area are free text** applied on blur, with no hint of valid values, although every value comes from imported Google data. Typing and tabbing away is the only way to apply.                                                                                                                | `prospects-view.tsx:417-432`; backend `service.ts:881-895`                                                          |
| P9  | **Native US date inputs** (mm/dd/yyyy) on prospects, tasks, calls and team performance, for an Indian team that reads DD MMM YYYY elsewhere (`formatDate`). Two inputs per range with no presets.                                                                                                         | `prospects-view.tsx:433-450`, `tasks-view.tsx:339-356`, `calls-view.tsx:418-436`, `performance-view.tsx:391-408`    |
| P10 | **The More panel wraps and mixes layouts.** It is `flex-wrap items-end`: selects have no label, text and date fields have a label above, so the row is ragged and wraps to a second line at 1440 **(code)**.                                                                                              | `list-tools.tsx:353`, `prospects-view.tsx:417-450`; owner screenshot                                                |
| P11 | **The prospects toolbar takes 4–6 rows** (line chips, work chips, filter row, More/Clear row, panel 1–2 rows) **(code + screenshot)**. "More filters" has `order-1`, so with 4 inline selects plus a 224px search the button wraps onto its own line.                                                     | `list-tools.tsx:303-342`                                                                                            |
| P12 | **Active filters are hidden when the panel is closed.** Only a count badge remains, and the panel's open state is read once at mount, so a filter set from a saved view after the page loaded stays collapsed.                                                                                            | `list-tools.tsx:297, :335-339`                                                                                      |
| P13 | **The phone-size "Filters" count on prospects is wrong.** It leaves out `phoneType`, `minReviews`, `search`, `from` and `to`.                                                                                                                                                                             | `prospects-view.tsx:464-473`                                                                                        |
| P14 | **"Clear filters" on prospects also clears the tab and line**, and appears when only a tab is picked, because `filtered` counts `tab` and `line` as filters.                                                                                                                                              | `prospects-view.tsx:163, :476`                                                                                      |
| P15 | **A hidden side effect on prospects.** Picking a line silently sets Website, which then sits closed inside More filters.                                                                                                                                                                                  | `prospects-view.tsx:169-172`                                                                                        |
| P16 | **Filter order differs on every page** (prospects: Phone, Status, Line, Owner; leads: Stage, Line, Owner, Source; calls: dates first).                                                                                                                                                                    | inventory                                                                                                           |
| P17 | **Sort placement differs.** Prospects, contacts, companies and tasks have a right-side select. Leads sorts by column headers only. Calls hides sort inside More filters as "Any sort", and has no "Newest first" option although it is the default order. Team performance's "Rank by" is not in the URL. | `calls-view.tsx:523-527`, `leads-view.tsx:194-253`, `performance-view.tsx:143`                                      |
| P18 | **Two kinds of filter named "Search" on prospects.** The text search and the saved-search select.                                                                                                                                                                                                         | `prospects-view.tsx:333, :411-416`                                                                                  |
| P19 | **Counts on chips are inconsistent.** "All" has no count; Users writes "Invites (2 pending)".                                                                                                                                                                                                             | `prospects-view.tsx:311`, `users-view.tsx:543`                                                                      |
| P20 | **Table headers are UPPERCASE with letter spacing**, which reads harder and clashes with sentence-case labels.                                                                                                                                                                                            | `packages/ui/src/components/table.tsx:69`                                                                           |
| P21 | **There are 4 copies of the bulk bar with different text**: "_n_ selected" (prospects, leads), "_n_ tasks selected", "_n_ contacts selected"; "Return to the pool" vs "Unassigned". Leads also has its own Columns menu.                                                                                  | `prospects-view.tsx:526-563`, `leads-view.tsx:465-555, :792-810`, `tasks-view.tsx:160-200`, `list-tools.tsx:96-264` |
| P22 | **The audit filter sits in the page header**, and the inbox and team performance filters are not in the URL or the toolbar.                                                                                                                                                                               | `audit-view.tsx:154`, `inbox-view.tsx:615`, `performance-view.tsx:143`                                              |
| P23 | **"Clients and prospects" uses "prospect"**, the word for Google Maps places in sourcing, to mean a contact who is not a client yet.                                                                                                                                                                      | `contacts-view.tsx:176`, `companies-view.tsx:163-165`                                                               |

---

## 3. Shared `FilterBar` spec

Replaces `ListToolbar`, the ad-hoc `sel`/`pick` helpers and `FilterMenu`. It lives in `components/filter-bar.tsx` and uses the existing `useUrlState`. **URL params do not change**: every field keeps its key and its values, so old links and saved views still work. The one deliberate change is that `category` accepts a comma list (see 3.6).

### 3.1 Anatomy (1440×900, one line)

```
Row 1  PageHeader: title, description, actions
Row 2  [Tabs with counts ............................]  [Scope segmented control]   (only pages with a true partition)
Row 3  [🔍 Search 240px] [Field ▾] [Field ▾] [Field ▾] [Field ▾] [⚙ Filters 2]  ···  [Sort: Newest first ▾] [Views ▾] [Columns ▾]
Row 4  [Rating: 4.0 and up ×] [Imported: Last 7 days ×] [Own website: No ×]  Clear all       (only when a Filters-panel field or a non-default primary is set)
       Bulk bar replaces Row 4 while rows are selected
       Table
```

- All controls are 32px high (`h-8`, `text-13`), with 8px gaps. Search is 240px.
- There are at most 4 primary filters. If they don't fit at the current width, the right-most primary filters move into the Filters panel (a `ResizeObserver` measures the space). Nothing wraps. Below `lg`, every filter goes behind "Filters".
- "Filters" opens a **popover** (480px wide, anchored to the button, max 70vh, scrolls). It is not an inline panel, so the toolbar height never changes. Inside, fields are grouped under small headings (`text-xs font-medium text-text-muted`, sentence case). Each field is one full-width row: the label on the left at 120px, the control on the right. Changes apply at once, with no Apply button. Footer: "Clear filters in this panel".
- Sort, Views and Columns are on the right, in that order.

### 3.2 Trigger states

| State                                             | Trigger text                                                  | Style                                                            | Clear                                                    |
| ------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| Unset                                             | `Status`                                                      | secondary button, muted chevron                                  | –                                                        |
| One value                                         | `Status: Retry`                                               | field name in muted text, value in normal text, border `primary` | `×` button inside the trigger, aria-label "Clear Status" |
| Several values (multi)                            | `Stage: New, Qualified` if it fits in 220px, else `Stage · 3` | as above                                                         | `×`                                                      |
| Default value that is not "all" (Prospects Phone) | `Phone: Has a number`                                         | secondary (not highlighted)                                      | no `×`; the menu offers "Show all"                       |
| Filters button                                    | `Filters` / `Filters · 2`                                     | count = active fields in the panel                               | –                                                        |
| Sort                                              | `Sort: Newest first`                                          | secondary                                                        | no `×`                                                   |

Menu content: a single select is a list of options with a check on the selected one. A multi select uses checkboxes. A list with more than 8 options gets a search field at the top (combobox). The menu has no "Any …" item. When a value is set, the last item is "Clear", after a separator.

### 3.3 Active filter row

- It appears under the toolbar only when at least one non-default filter is set. A field set in the Filters panel and a primary filter that is set both get a chip, so a saved view always shows what it filters.
- Chip: `Field: value ×`, 28px, `bg-subtle`, the whole chip opens that field's editor, `×` removes it.
- "Clear all" is a ghost button at the end of the row. It resets filters and search to the page's defaults and **keeps** the tab, the scope (business line), the sort and the view mode.
- A chip that a rule set (a line's website rule) shows a tooltip such as "Set by the Pagarbook line rule".

### 3.4 Keyboard

- `/` focuses search. `Enter` in search applies it. Escape clears the field and then blurs it.
- `f` opens Filters. Escape closes any menu and returns focus to its trigger.
- Menus are Radix: arrow keys move, `Space`/`Enter` toggles, typing jumps (select) or filters (combobox).
- `Backspace` on a focused chip removes it, and focus moves to the next chip or to "Clear all".
- `j`/`k` row movement (`lib/list-keys.ts`) is unchanged and stays ignored inside fields and menus.

### 3.5 Accessibility

- Toolbar: `role="toolbar"` with `aria-label="{Page} filters"`. Tabs: `role="tablist"` (true tabs, not `aria-pressed` buttons). Scope: `role="radiogroup"`.
- Each trigger's accessible name is "Status, Retry" / "Status, not set". The `×` button is a separate button named "Clear Status".
- The active row is `role="region"` named "Active filters". When the count changes, a polite live region announces "Showing 105 prospects".
- The Filters popover is a dialog (`aria-modal="false"`), with headings for its groups and visible labels for each field.
- Focus rings are visible on everything. Targets are at least 32×32 with 8px gaps, which meets WCAG 2.2 target size AA (24px).
- The date range uses a real text input that accepts typed `06 Dec 2026` as well as the calendar.

### 3.6 Field types

| Type                  | Use                                                                                                                                                                                                    | URL                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Select                | fixed list, one value                                                                                                                                                                                  | `key=value`                                                       |
| Multi select          | fixed list, many values                                                                                                                                                                                | `key=a,b`                                                         |
| Combobox (searchable) | known values loaded from the API, one or many                                                                                                                                                          | as above                                                          |
| Range preset          | numbers (rating, reviews, duration)                                                                                                                                                                    | unchanged single minimum                                          |
| Date range            | one field, presets: Today, Yesterday, Last 7 days, Last 30 days, This month, Custom range (two-month calendar). Shows `Imported: Last 7 days` or `Imported: 01 Dec 2026 – 06 Dec 2026`. Dates are IST. | `from`/`to` (or `dueFrom`/`dueTo`) as ISO `YYYY-MM-DD`, unchanged |

**Category** becomes a searchable **multi** combobox. Values come from a new `GET /api/sourcing/prospects/facets?field=category` (distinct values within the caller's scope, each with a count). `category` accepts a comma list; a single value is still valid. The backend change is to turn `z.string()` into `csv(...)` and OR the matches.
**Area** becomes a searchable **single** combobox (deviation from "multi-select"). Area values contain commas ("Bengaluru, India"), so a comma-joined URL value would break. Typed text that matches no value stays possible ("Use '560034'") because the filter also matches pincodes and addresses (`service.ts:888-895`).

### 3.7 Shared label rules

- The trigger names the field as a noun in sentence case: Status, Owner, Phone, Own website, Rating.
- Options are short, parallel and sentence case. Presence fields use **Yes / No**, shown as `Own website: No`. Minimums use **"_n_ and up"** (rating) and **"_n_ or more"** (counts, durations). Dates use DD MMM YYYY.
- No option means "any"; unset is "any". Owner always offers **Me** (where it applies), then **Unassigned**, then people A–Z.
- Counts on tabs come after the label in muted tabular numerals ("Retry 98"), never in brackets. Every tab has a count, "All" included.
- Table headers are sentence case: `text-13 font-medium text-text-muted`, no `uppercase` or `tracking-wide` (`table.tsx:69`).

### 3.8 Shared `BulkBar`

There is one component for prospects, leads, tasks, contacts and companies. It replaces Row 4 while rows are selected and keeps the same height, so the table does not jump. Text: `{n} {noun} selected`, with the noun singular or plural ("1 prospect selected", "25 prospects selected"). Then the actions, then "Clear selection" (ghost, right). Assign menus use one wording: **Unassigned** (prospects: **Return to pool**, because the pool is a real status there). Leads moves to the shared `ColumnPicker`.

---

## 4. Per-page final spec

Wherever an "Exact labels" cell is not filled, the field name in the "Primary" and "Filters panel" columns is the trigger label.

### 4.1 Prospects

**Business line decision: it is a segmented scope control on the tab row, never a filter select.** Reasons: MASTER-PLAN §12 and the 4 Dec owner decision make lines a per-line tab "next to" the work tabs. Line is the first thing an agent picks (the queue, line rules and the website default all depend on it). A select would hide it among the filters. The select at `:367-382` is removed. The scope control hides when the user has one line (as now). It turns into a "Line: …" select only below 1280px, where it moves into the toolbar.

| Part               | Final                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Row 2 left: tabs   | All _n_ · To call _n_ · Retry _n_ · Follow-ups _n_ · Closed / converted _n_ (`tab`; label kept from §12). The API returns `tabs.all`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Row 2 right: scope | All lines · Tech Labs services · Aeterna Study Abroad · Pagarbook (`line`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Search             | placeholder "Search name, phone or website" (`q`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Primary (in order) | **Phone** (Has a number, No number, Show all; default Has a number) · **Own website** (Yes, No) · **Category** (multi combobox) · **Owner** (managers: Me, Unassigned, people)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Filters panel      | **Contact details:** Phone type (Mobile, Landline, Toll-free, Other). **Quality:** Rating (3.0 and up, 3.5 and up, 4.0 and up, 4.5 and up), Reviews (10 or more, 50 or more, 100 or more, 500 or more). **Location:** Area (single combobox, placeholder "Area or pincode"). **Source:** Saved search (managers; renamed from "Search"), Imported (date range). **Status:** Status (multi; shown only on the All and Closed / converted tabs; on Closed / converted the options are Closed and Converted to lead, on All they are every status including Waiting for review, In the pool and Discarded). |
| Sort               | Newest first (default), Oldest first, Name A–Z, Highest rated, Most reviews, Recent activity, Next step due (default on the Follow-ups tab)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Views              | Built-in: My prospects, Unassigned pool. Saved views. "Save current view…"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Default view       | tab All, line All lines (agent with one line: their line), Phone: Has a number, sort Newest first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Removed / merged   | Business line select removed (P1). Status select moved into the panel and limited by tab (P2). "My follow-ups" built-in view removed because it equals the Follow-ups tab for agents; **this changes MASTER-PLAN §12 ("Built-in views: … Follow-ups") and needs the owner's OK before it is built**. The tab no longer clears `status`, because the panel limits its options instead.                                                                                                                                                                                                                    |
| Exact labels       | "Phone: Has a number", "Own website: No", "Rating: 4.0 and up", "Reviews: 50 or more", "Imported: Last 7 days", "Saved search: Bengaluru clinics", "Owner: Unassigned"                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Line rule chip     | Picking a line still sets `website` (§11.5 step 13). The chip "Own website: No" shows with the tooltip "Set by the Pagarbook line rule".                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### 4.2 Leads

| Part              | Final                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabs              | none (stage is a filter in Table view and is the columns in Board view)                                                                                                               |
| Right of tabs row | none. The Table / Board switch goes on the toolbar's right, before Sort.                                                                                                              |
| Search            | "Search name, phone or email"                                                                                                                                                         |
| Primary           | **Stage** (multi; table only) · **Business line** (single: lines; board: required, defaults to the first line) · **Owner** (Me, Unassigned, people) · **Source** (multi)              |
| Filters panel     | **Details:** Service (multi), Tag (multi combobox). **Dates:** Created (date range; needs `createdFrom`/`createdTo` on the API. Not built yet, so leave it out until the API has it). |
| Sort              | Sort menu added: Newest first (default), Oldest first, Name A–Z, Next action soonest, Stage. Column headers stay clickable and set the same `sort`.                                   |
| Views             | All leads (replaces "All records"), saved                                                                                                                                             |
| Removed / merged  | own Columns menu → shared `ColumnPicker`; empty-state "Clear filters" kept (it is the empty-state action) but uses "Clear all" text                                                   |
| Exact labels      | "Business line: Pagarbook", "Owner: Me", "Stage · 3"                                                                                                                                  |

### 4.3 Contacts

| Part             | Final                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| Tabs             | none                                                                                                           |
| Search           | "Search name, phone or email"                                                                                  |
| Primary          | **Owner** (Me, Unassigned, people) · **Client** (Existing client, Not a client yet) · **Tag** (multi combobox) |
| Filters panel    | none (no button shown)                                                                                         |
| Sort             | Newest first (default), Oldest first, Name A–Z, Name Z–A                                                       |
| Views            | All contacts, saved                                                                                            |
| Removed / merged | "Clients and prospects" option removed (unset = all) (P23)                                                     |

### 4.4 Companies

| Part             | Final                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Search           | "Search name or website"                                                                                                 |
| Primary          | **Contact owner** (Me, Unassigned, people) · **Client** (Has a client, No client yet) · **Contact tag** (multi combobox) |
| Sort             | Name A–Z (default), Name Z–A, Newest first, Oldest first                                                                 |
| Views            | All companies, saved                                                                                                     |
| Removed / merged | "Clients and prospects", "Has a prospect" wording removed (P23)                                                          |

### 4.5 Tasks

| Part             | Final                                                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabs             | Open _n_ · Overdue _n_ · Today _n_ · Upcoming _n_ · Done · All. The tabs write the existing params (`due`, `status`); the API adds counts.                                        |
| Search           | "Search task or contact"                                                                                                                                                          |
| Primary          | **Type** (multi) · **Assignee** (managers: Me (default), Anyone, people) · **Due** (date range, `dueFrom`/`dueTo`; presets Today, Tomorrow, Next 7 days, This week, Custom range) |
| Filters panel    | none                                                                                                                                                                              |
| Sort             | Due soonest (default), Due latest, Recently completed (default on Done), Newest first, Title A–Z                                                                                  |
| Views            | saved views only (the 5 built-ins duplicated the tabs)                                                                                                                            |
| Removed / merged | Status select and Due select removed (the tabs cover them; "Open and done" becomes the All tab) (P3). Built-in views removed.                                                     |
| Exact labels     | "Assignee: Anyone", "Due: Next 7 days", "Type · 2"                                                                                                                                |

### 4.6 Calls and recordings

| Part             | Final                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabs             | none (Team/AI is a filter; both are often wanted together)                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Search           | "Search transcripts"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Primary          | **Date** (date range `from`/`to`; presets Today, Yesterday, Last 7 days, Last 30 days, Custom range) · **Channel** (Team, AI) · **Agent** (Me, people) · **Outcome** (multi)                                                                                                                                                                                                                                                                                                                         |
| Filters panel    | **Call:** Direction (Outbound, Inbound), Result (Completed, No answer, Busy, Declined, DND blocked, Failed, Missed; field renamed from "Call result" to keep Outcome and Result distinct: Result is the line status, Outcome is what the agent logged), Dialled (Manually, From the dialer; renamed from "Manual calls"), Duration (1 minute or more, 5 minutes or more, 15 minutes or more), Recording (Yes, No), Language. **Related:** Call type, Campaign (permission), Lead stage (multi), Tag. |
| Sort             | moved out of the panel to the right: Newest first (default, new option), Oldest first, Longest first, Shortest first                                                                                                                                                                                                                                                                                                                                                                                 |
| Views            | My calls today, Unreviewed lead calls, Failed AI calls, Calls over 5 minutes (§12), saved                                                                                                                                                                                                                                                                                                                                                                                                            |
| Removed / merged | "Any sort" removed (P17). Agent moved to primary because the plan's built-in views are per person.                                                                                                                                                                                                                                                                                                                                                                                                   |

### 4.7 Team performance

| Part             | Final                                                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Search           | none                                                                                                                                         |
| Primary          | **Date** (date range, presets Today, Yesterday, Last 7 days, Last 30 days, This month, Custom range) · **Business line** · **Team** (admins) |
| Sort             | `Rank by: Interested` (same options as now), saved to the URL as `sort`                                                                      |
| Views / Columns  | none                                                                                                                                         |
| Removed / merged | "Every business line", "Every team" options removed (unset = all)                                                                            |

### 4.8 Inbox

| Part    | Final                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Layout  | 384px pane, so the toolbar has two lines: search (full width), then the filter                                                                                                       |
| Primary | **Show** select: Open (default), Waiting for a person, Assigned to me, AI handling, Team handling, Closed. Trigger `Show: Open`. Saved in the URL as `filter`, so a reload keeps it. |

### 4.9 Audit log

| Part    | Final                                                                                                                                                                                                                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Toolbar | moved from the page header into Row 3: **Event** select (Sign-ins, Invites, Users, Roles, Teams, Leads, Contacts, Companies, Tasks, Consent, Settings). Unset = all events. Trigger `Event: Sign-ins`. URL `type` unchanged. |

### 4.10 Settings › Users

| Part    | Final                                                                              |
| ------- | ---------------------------------------------------------------------------------- |
| Tabs    | People _n_ · Invites _n_ (count = pending, muted numeral; "(_n_ pending)" removed) |
| Filters | none                                                                               |

### 4.11 Website wording everywhere

| Place                                                                                   | Field       | Options                               |
| --------------------------------------------------------------------------------------- | ----------- | ------------------------------------- |
| Prospect list filter                                                                    | Own website | Yes, No                               |
| Saved search form (`searches-view.tsx:340-342`)                                         | Own website | Any, Yes, No                          |
| Line rule (`shared/src/sourcing.ts:140-144`, badge at `sourcing-settings-view.tsx:738`) | Own website | Any, Yes, No; badge "Own website: No" |

### 4.12 Order rule across pages

Primary filters follow this order: work state (Stage / Status / Type), then scope (Business line / Team), then person (Owner / Agent / Assignee), then the page's own data (Source / Category / Outcome / Client / Tag), then the date range. Date comes first only on Calls and Team performance, where every question starts with a period.

---

## 5. Not checked

- No live check. The dev server was not running (`localhost:3000` refused the connection, nothing listened on port 4000), and the task assumed an existing signed-in session, so I did not start servers. Not confirmed in a browser: row counts at 1440, wrapping, trigger text when a value is set or unset, panel behaviour when collapsed, and the counts on chips. No screenshots under `lb-filters/`.
- The prospect filter labels in the owner's screenshot match the code exactly, so the inventory for that page is confirmed by the screenshot.
