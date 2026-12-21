# UI overhaul: work sessions

Eight sessions, one new chat each, run in order. Each session builds on the one before it, so don't start a session until the previous one's done check passes.

All sessions use one branch, `fix/ui-overhaul`, created from `main` in session 1. Each session makes small Conventional Commits on that branch. After session 8 the owner pushes the branch, opens one PR and squash-merges it. Splitting the work into separate PRs would leave `main` half restyled between merges.

## Why these groups

- **Shared code first.** Tokens and components (sessions 1 and 2) come before any page, so every page session only uses finished parts and never edits them.
- **Copy travels with the page.** Each page session also applies the copy fixes for its own pages, so every file is opened once.
- **Shared label maps go early.** They feed many pages, so they are fixed in session 2.
- **Each session fits one chat.** No session reads more than about 15 view files plus its appendix sections.

| #   | Session                                      | Main files                                                                                                          | Appendix sections it reads                                                                                                                                             |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Tokens, safety and accessibility fixes       | `packages/ui/src/theme.css`, `packages/ui/src/components/*`, dialogs, deletes                                       | 00-decisions §2 to §4, §5 accessibility                                                                                                                                |
| 2   | Shared components, label maps and shell      | `frontend/src/components/*`, `frontend/src/lib/*`, `packages/shared/src/*` labels, backend user messages, app shell | 00-decisions §4 to §9; appendix-copy-1 in full; appendix-filters §3                                                                                                    |
| 3   | Prospects, saved searches and sourcing flow  | `sourcing/**`, `dialer`, prospect call components                                                                   | appendix-filters §1.1, §4.1, §4.11; appendix-copy-3 sections Searches, Search run, Prospects, Prospect detail, Dialer, Call components                                 |
| 4   | Leads, contacts and companies                | `leads/**`, `contacts/**`, `companies/**`, `import`                                                                 | appendix-filters §1.2 to §1.4, §4.2 to §4.4; appendix-copy-2 sections Leads, Lead detail, New lead dialog, Contacts, Contact detail, Companies, Company detail, Import |
| 5   | Home, inbox, tasks, templates and knowledge  | `home`, `inbox/**`, `tasks`, `templates`, `knowledge`                                                               | appendix-filters §1.5, §1.8, §4.5, §4.8; appendix-copy-2 sections Home, Inbox, Tasks, Templates, Knowledge                                                             |
| 6   | Calls, AI calls, team performance and audit  | `calls`, `ai-calls`, `team-performance`, `audit`                                                                    | appendix-filters §1.6, §1.7, §4.6, §4.7, §4.9; appendix-copy-3 sections Calls, AI calls, Team performance, Audit                                                       |
| 7   | Settings and sign-in pages                   | `settings/**`, `(auth)/**`                                                                                          | appendix-filters §1.8 (Users), §4.10; appendix-copy-4 in full                                                                                                          |
| 8   | Final check, MASTER-PLAN update and clean-up | whole app                                                                                                           | 00-decisions §10, §11                                                                                                                                                  |

## Rules for every session

- Read `CLAUDE.md`, `docs/MASTER-PLAN.md` §9 and §12, `docs/ui-overhaul/00-decisions.md`, then only the appendix sections listed for the session.
- `00-decisions.md` wins over the appendices. If something is still undecided, or the code no longer matches an appendix line (the line number moved, or the text changed), apply the rule from `00-decisions.md` §6 to §8 and list it in the session report. Don't stop for it.
- Read `node_modules/next/dist/docs/` before writing Next.js code that touches routing or data loading.
- Keep URL params, API contracts and permissions unchanged unless `00-decisions.md` says otherwise.
- Tests follow MASTER-PLAN §16: update existing tests whose text or roles changed, and add tests only for behaviour (confirm before delete, focus return, filter state in the URL, Clear all keeping the tab and scope). No snapshot or styling tests.
- Before each commit, run `pnpm lint`, `pnpm typecheck` and `pnpm test`, and never hide their exit codes.
- At the end of the session, run the done check for that session, look at its pages in the browser at 1440, 1024 and 390, and report what changed, what was left and why.
- Never push. No AI attribution in commits.

---

## Session 1: tokens, safety and accessibility fixes

**Scope**

1. Create the branch `fix/ui-overhaul` from `main`.
2. Delete the review screenshot folders `.playwright-mcp/`, `lb-ref/` and `lb-ref2/` if they exist, and add `.playwright-mcp/` to `.gitignore`.
3. Add every token in 00-decisions §3 to `packages/ui/src/theme.css`, and replace the arbitrary values listed there.
4. Update the base components in `packages/ui`:
   - Dialog: focus return, fixed header and footer, one close control.
   - ConfirmDialog (new).
   - Button: the icon size rule and one disabled style.
   - Table: sentence-case sticky header, 40px header, 44px rows.
   - Checkbox: 24px hit area.
   - Badge: split into StatusBadge and Tag.
   - Switch (new).
5. Use ConfirmDialog for every delete: saved search (replacing `window.confirm`), search run discard, tags, teams, roles, call types and opt-out removal.
6. Accessibility fixes:
   - The inbox message list gets `tabindex="0"`.
   - `<main>` gets `tabindex="-1"`.
   - The global search shows its focus ring on the input.
   - The Team performance number links and the Compliance Remove chips get at least 24px targets.
   - The New lead dialog footer always stays in view.

**Done check:** lint, typecheck, unit and build pass. Every dialog returns focus to its trigger when it closes, every delete asks first, and axe reports 0 violations on `/inbox/`.

**Prompt to paste:**

```
Run session 1 of the UI overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §9, docs/ui-overhaul/00-decisions.md and the session 1 section of docs/ui-overhaul/01-sessions.md. Follow that section exactly: create branch fix/ui-overhaul from main, clean the review screenshot folders, add the tokens from 00-decisions §3, update the packages/ui components (Dialog, ConfirmDialog, Button, Table, Checkbox, StatusBadge and Tag, Switch), put a confirm on every delete, and make the accessibility fixes. The plan is decided: don't re-decide anything, and don't ask me questions it already answers. Commit in small conventional commits, run lint, typecheck and test before each commit, and finish with the session 1 done check and a short report.
```

---

## Session 2: shared components, label maps and shell

**Scope**

1. Build the remaining shared components from 00-decisions §4: RowActions, DescriptionList, Stat, StatGroup, Meter, Field, SettingsSection, SettingsFooter, DateRangeField, Combobox, ListError and the empty and no-results states.
2. Build FilterBar, ActiveFilters and BulkBar from appendix-filters §3, with the changes in 00-decisions §6 (immediate apply, no `f` shortcut). Keep the old `ListToolbar` exported until sessions 3 to 7 have moved every page, then session 8 deletes it.
3. Add the en-IN date, number, plural and relative-time helpers to `frontend/src/lib/format.ts`, following R7.
4. Apply appendix-copy-1 in full: shared label maps in `packages/shared/src`, `frontend/src/lib`, `frontend/src/components`, page titles and user-facing backend messages. Raw vendor text goes to the log only. Use the glossary in 00-decisions §8, and resolve any conflict with 00-decisions §9.
5. Shell:
   - The top bar in one style, with the On duty switch.
   - PageHeader with the page-title role, which Inbox also uses.
   - The settings menu as a side list from 1280px up.
   - Content widths from 00-decisions §3.

**Done check:** lint, typecheck, unit, integration and build pass. The shell looks right at 1440, 1024 and 390. No page breaks: pages may still use the old toolbar.

**Prompt to paste:**

```
Run session 2 of the UI overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §9 and §12, docs/ui-overhaul/00-decisions.md, the session 2 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §3 and all of docs/ui-overhaul/appendix-copy-1-shared.md. Session 1 is merged into the branch fix/ui-overhaul; continue on it. Build the shared components, the FilterBar, ActiveFilters and BulkBar, and the format helpers, apply every copy fix in appendix-copy-1 (00-decisions wins over the appendix), and update the shell. Don't re-decide anything. Commit in small conventional commits with checks before each, and finish with the session 2 done check and a short report.
```

---

## Session 3: prospects, saved searches and sourcing flow

**Scope**

1. Prospects list:
   - The Done tab, plus an All count.
   - The business line control kept only in the tab row; the select is removed.
   - FilterBar with Phone number, Own website, Category (multi Combobox) and Owner.
   - The Filters popover groups.
   - DateRangeField for Imported.
   - Sort, Views and Columns.
   - BulkBar.
   - Sentence-case headers.

   Add the category facets endpoint and comma-list `category` on the backend, with a test.

2. Saved searches:
   - Each card becomes a header row (title, one Tag, Run now, RowActions).
   - Then a DescriptionList.
   - Then a footer strip with StatusBadge, last run and stat chips (New, Duplicates, Existing, Closed, Cost), plus the prospects link.
   - The search form uses Own website Any, Yes or No.
3. Search run review, prospect detail, change business line and refer dialogs, the dialer and the prospect call components: layout and copy.
4. Apply appendix-copy-3 for Searches, Search run, Prospects, Prospect detail, Dialer and Call components.

**Done check:** lint, typecheck, unit, integration and build pass. Playwright for prospects and the dialer passes. Prospects toolbar is one line at 1440. Clear all keeps the tab and business line. axe is clean on these pages.

**Prompt to paste:**

```
Run session 3 of the UI overhaul on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §11.5 and §12, docs/ui-overhaul/00-decisions.md, the session 3 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §1.1, §4.1 and §4.11, and the Searches, Search run, Prospects, Prospect detail, Dialer and Call components sections of docs/ui-overhaul/appendix-copy-3-calls-sourcing.md. Use only the shared components built in sessions 1 and 2. Rebuild the prospects list, saved searches, search run, prospect detail and dialer as specified, with the category facets endpoint. 00-decisions wins over the appendices. Don't re-decide anything. Commit in small conventional commits with checks, and finish with the session 3 done check and a short report.
```

---

## Session 4: leads, contacts and companies

**Scope**

1. Leads:
   - FilterBar with Stage, Business line, Owner and Source; Service and Tag in the Filters popover.
   - A sort menu; column headers keep setting the same `sort`.
   - The shared ColumnPicker.
   - Export and Import in a `⋯` menu next to New lead.
   - BulkBar.
   - The board view styling.
   - Test kanban drag with test data only.
2. Lead detail:
   - One label style.
   - Consent as a status list.
   - Readable timeline with no IDs.
   - The task form in a dialog.
   - md buttons.
3. Contacts and companies: FilterBar with Owner, Client (Yes or No) and Tag; the shared detail layout; and the `mt-[26px]` hacks replaced by Field.
4. Import: "Check the file" as the primary button, the warning tone, and no repeated row limit.
5. Apply appendix-copy-2 for Leads, Lead detail, New lead dialog, Contacts, Contact detail, Companies, Company detail and Import.

**Done check:** all checks pass, including Playwright for leads and contacts. axe is clean on these pages, and they look right at 1440, 1024 and 390.

**Prompt to paste:**

```
Run session 4 of the UI overhaul on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §10 and §12, docs/ui-overhaul/00-decisions.md, the session 4 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §1.2 to §1.4 and §4.2 to §4.4, and the Leads, Lead detail, New lead dialog, Contacts, Contact detail, Companies, Company detail and Import sections of docs/ui-overhaul/appendix-copy-2-crm.md. Use only the shared components from sessions 1 and 2. Rebuild these pages as specified; test kanban drag only with test data. 00-decisions wins over the appendices. Don't re-decide anything. Commit in small conventional commits with checks, and finish with the session 4 done check and a short report.
```

---

## Session 5: home, inbox, tasks, templates and knowledge

**Scope**

1. Home:
   - KPIs as a StatGroup in Jakarta.
   - The pipeline split by business line.
   - Tasks sized to their content.
   - A dismissible setup card shown first.
   - The round-robin note as a helper line.
2. Inbox:
   - The standard header.
   - Search and the Show filter on one row, with Show stored in the URL as `filter`.
   - One badge style.
   - The reply-window copy.
3. Tasks:
   - Tabs Open, Overdue, Today, Upcoming, Done and All, with counts; add the counts to the API.
   - The Status and Due selects and the built-in views removed.
   - FilterBar with Type, Assignee and Due (DateRangeField).
   - BulkBar.
4. Templates: message bodies cut to one line with a preview drawer, display labels instead of raw names, and a shorter notice.
5. Knowledge: sentence-case labels, and no badges holding "Label: value" text.
6. Apply appendix-copy-2 for Home, Inbox, Tasks, Templates and Knowledge.

**Done check:** all checks pass, including Playwright for inbox and tasks. axe is clean, and the pages look right at the three widths.

**Prompt to paste:**

```
Run session 5 of the UI overhaul on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §9 and §12, docs/ui-overhaul/00-decisions.md, the session 5 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §1.5, §1.8, §4.5 and §4.8, and the Home, Inbox, Tasks, Templates and Knowledge sections of docs/ui-overhaul/appendix-copy-2-crm.md. Use only the shared components from sessions 1 and 2. Rebuild these pages as specified, including the task tab counts in the API. 00-decisions wins over the appendices. Don't re-decide anything. Commit in small conventional commits with checks, and finish with the session 5 done check and a short report.
```

---

## Session 6: calls, AI calls, team performance and audit

**Scope**

1. Calls:
   - FilterBar with Date, Channel, Agent and Outcome; the Filters popover groups Call and Related, with Result and Dialled renamed.
   - Sort on the right, with Newest first.
   - Views from MASTER-PLAN §12.
2. AI calls:
   - Spend as a Meter.
   - The form and table at one width.
   - Distinct badge tones for Cancelled and Ready.
   - The Result column renamed Outcome.
3. Team performance:
   - DateRangeField.
   - Rank by stored in the URL as `sort`.
   - "Needs attention" tinted only when something needs attention.
   - 7 default columns, with the rest in the column picker.
   - The Today panel as a StatGroup.
   - "Why closed" as a small table.
   - Date ranges shown as `1 to 6 Dec 2026`.
4. Audit:
   - The Event filter moved into the toolbar.
   - Every event key mapped to a label in `packages/shared`.
   - Neutral badges except failures.
   - Details truncated and expandable, with no raw JSON or IDs.
5. Apply appendix-copy-3 for Calls, AI calls, Team performance and Audit.

**Done check:** all checks pass, including Playwright for calls and team performance. axe is clean, and the pages look right at the three widths.

**Prompt to paste:**

```
Run session 6 of the UI overhaul on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §12, docs/ui-overhaul/00-decisions.md, the session 6 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §1.6, §1.7, §4.6, §4.7 and §4.9, and the Calls, AI calls, Team performance and Audit sections of docs/ui-overhaul/appendix-copy-3-calls-sourcing.md. Use only the shared components from sessions 1 and 2. Rebuild these pages as specified. 00-decisions wins over the appendices. Don't re-decide anything. Commit in small conventional commits with checks, and finish with the session 6 done check and a short report.
```

---

## Session 7: settings and sign-in pages

**Scope**

1. Every settings page moves to SettingsSection plus SettingsFooter at 720, and table pages use the full column.
2. Compliance:
   - The two stage checkbox groups become one table: stages as rows, with the columns "Starts application basis" and "Starts existing relationship".
   - Day fields get a "days" suffix.
   - "Why this rule" disclosures.
   - One-line switch hints.
   - The opt-out list as its own section.
   - No phase or lawyer copy.
3. Lead sourcing settings: three sections (Distribution, Costs and budget, Schedule).
4. Users:
   - Tabs Users and Invites, with counts.
   - Role shown as text and changed from RowActions.
   - Only non-default statuses shown.
   - No sideways scroll.
5. Roles: a sticky header on the permission matrix, and permission labels from appendix-copy-4. AI settings: sections with an anchor list. Hours, Calls, Teams, Tags and Integrations: the same section and footer pattern.
6. Sign-in pages: Emergency sign-in wording, and the card shadow and width on tokens.
7. Apply appendix-copy-4 in full.

**Done check:** all checks pass, including Playwright for settings and sign-in. axe is clean, and the pages look right at the three widths.

**Prompt to paste:**

```
Run session 7 of the UI overhaul on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md §8, §9 and §11, docs/ui-overhaul/00-decisions.md, the session 7 section of docs/ui-overhaul/01-sessions.md, docs/ui-overhaul/appendix-filters.md §1.8 (Users) and §4.10, and all of docs/ui-overhaul/appendix-copy-4-settings-auth.md. Use only the shared components from sessions 1 and 2. Rebuild every settings page and the sign-in pages as specified. 00-decisions wins over the appendices. Don't re-decide anything. Commit in small conventional commits with checks, and finish with the session 7 done check and a short report.
```

---

## Session 8: final check, MASTER-PLAN update and clean-up

**Scope**

1. Delete `ListToolbar`, `FilterMenu` and any other old component nothing uses now.
2. Grep the whole frontend for leftovers:
   - arbitrary values (`-[`), `text-white` and `uppercase`
   - "Any ", "Every ", " / ", "&", "Please" and "Oops"
   - raw keys shown to users
   - native `type="date"` inputs
   - `window.confirm`

   Fix what remains.

3. Visit every route and every dialog at 1440, 1024 and 390, and run axe on all of them. Compare with 00-decisions §3 to §8.
4. Write 00-decisions §10 into MASTER-PLAN §9 and §12, and add an entry to the §21 status tracker.
5. Run the full done check: format, lint, typecheck, unit, integration, build, Playwright and axe. Fix a flaky e2e test once; delete it if it stays flaky.
6. Tell the owner to push `fix/ui-overhaul`, open one PR and squash-merge it.

**Prompt to paste:**

```
Run session 8, the last session of the UI overhaul, on branch fix/ui-overhaul. Read CLAUDE.md, docs/MASTER-PLAN.md, docs/ui-overhaul/00-decisions.md and the session 8 section of docs/ui-overhaul/01-sessions.md. Remove the old toolbar components, grep for and fix every leftover listed in the session scope, check every route and dialog at 1440, 1024 and 390 with axe, write 00-decisions §10 into MASTER-PLAN and its status tracker, and run the full done check. Don't re-decide anything. Commit in small conventional commits. When everything passes, tell me to push the branch, open one PR and squash-merge it.
```
