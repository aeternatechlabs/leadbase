# UI overhaul: final decisions

Audit date: 6 Dec 2026. This file and its appendices are the source of truth for the UI overhaul. Every session reads this file first. Where an appendix and this file disagree, this file wins (section 9 lists those cases).

## 1. Files

| File                                | What it holds                                                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `00-decisions.md`                   | This file: colour, tokens, components, layout, filters, house style, glossary, conflict resolutions, MASTER-PLAN changes |
| `01-sessions.md`                    | The 8 work sessions, their scope, done checks and the prompt to paste into each new chat                                 |
| `appendix-filters.md`               | Filter, toolbar, tab, view, sort, column and bulk-bar inventory, problems and per-page final spec                        |
| `appendix-copy-1-shared.md`         | Copy fixes in shared label maps, `frontend/src/lib`, shared components, page titles, backend messages                    |
| `appendix-copy-2-crm.md`            | Copy fixes for Home, Inbox, Leads, Contacts, Companies, Tasks, Templates, Knowledge, Import                              |
| `appendix-copy-3-calls-sourcing.md` | Copy fixes for Calls, Dialer, AI calls, Team performance, Audit, Saved searches, Prospects                               |
| `appendix-copy-4-settings-auth.md`  | Copy fixes for every Settings page and the sign-in pages                                                                 |

## 2. Colour

Teal stays the primary colour. Orange is rejected for these reasons:

- **Contrast.** White text on orange fails WCAG AA at the shades that read as orange: `#F97316` 2.80:1, `#EA580C` 3.56:1, `#FF4800` 3.40:1. Orange only passes at `#C2410C` (5.18:1), which reads as rust and sits next to the warning amber `#B45309` (5.02:1). Teal `#0F766E` is 5.47:1.
- **Status colours.** Atlassian, Ant Design, Workday Canvas and Material 3 all keep the primary colour apart from warning and danger.
- **Logo.** The logo is gold and yellow (`#FBC107` 25%, `#FFE309` 20%, sampled from `mark-72@3x.png`), so orange would look like a near miss of it.

Gold `#FBC107` becomes the `brand-gold` token, used for the logo, the sign-in screen and illustrations only. It has 1.6:1 contrast on white, so it never carries text, actions or status.

## 3. Tokens (`packages/ui/src/theme.css`)

| Group           | Final values                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primary ramp    | 50 `#F0FDFA`, 100 `#CCFBF1`, 200 `#99F6E4`, 700 `#0F766E` (primary), 800 `#115E59` (hover), 900 `#134E4A` (pressed). 300 to 600 are for charts only, never text.                                                                                                                                                                                                                                                                                                                                                                  |
| Neutrals        | Keep the existing ones. Add `text-subtle` `#78716C` (4.80:1; only on white and `bg`, never on `subtle`), `disabled-bg` `#F5F5F0`, `disabled-text` `#A8A29E` (disabled controls only), `overlay` `rgba(28,25,23,.40)`, `row-hover` = `subtle`, `row-selected` = primary-50. Input, select and checkbox outlines stay `#8C8580`.                                                                                                                                                                                                    |
| Status          | success, warning, danger and info each get `-text`, `-tint` and `-border`; add `on-danger`, `on-success`, `on-info` = `#FFFFFF` (these replace `text-white`)                                                                                                                                                                                                                                                                                                                                                                      |
| Brand           | `brand-gold` `#FBC107`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Elevation       | `shadow-xs` `0 1px 2px rgba(28,25,23,.04)` (cards, buttons), `shadow-popover` `0 4px 16px rgba(28,25,23,.08)`, `shadow-dialog` `0 16px 48px rgba(28,25,23,.14)`                                                                                                                                                                                                                                                                                                                                                                   |
| Radius          | `sm` 4, `input` 8, `card` 10, `dialog` 12, `pill` 9999                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Control heights | sm 32, md 36 (default), lg 40; icon button 36x36; every control inside a list toolbar is 32                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Table           | header 40, row 52, two-line row 56, cell padding 8x16; header sticky, sentence case, 13px weight 500, muted                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Spacing roles   | page padding 32/24/16 (desktop, tablet, phone); page header to content 24; between sections 32; card padding 24 (compact cards 16); between fields 20; label to control 6; title to description 4; inline gap 8                                                                                                                                                                                                                                                                                                                   |
| Widths          | content 1280; settings menu 208; settings form 720; settings pages that hold a table use the full column; detail pages 2fr/1fr with a side column of at least 360; dialogs 440/560/720; running text 65ch                                                                                                                                                                                                                                                                                                                         |
| Type roles      | page-title Inter 28/36 weight 600, tracking -0.022em (24 on phones), used for H1, sign-in and empty-state titles (Fraunces and Plus Jakarta Sans were dropped in the redesign; Inter and JetBrains Mono are the only fonts); section-title 16/24, weight 600; card-title 14/20, weight 600; body 14/20; label 13/18, weight 500; helper 13/18 muted; overline 12/16 uppercase, sidebar group labels only; figure 24/32, weight 600, tabular; badge 12/16, weight 500. `text-[10px]` is removed; the notification count uses 12px. |
| Motion          | fast 150ms, base 200ms, `ease-out`; popovers fade and scale from 0.98; reduced motion respected                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| z-index         | sticky 20, top bar 30, popover 40, dialog 50, toast 60                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Focus           | 2px primary ring, 2px offset; white ring on primary surfaces                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Touch targets   | every control at least 24x24 (WCAG 2.5.8); a 16px checkbox keeps a 24px hit area                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Every arbitrary value found in the audit moves onto a token or a utility: `mt-[26px]` x3, `size-[18px]` x3, `rounded-[4px]` x2, `shadow-[…]` x4, `text-[10px]`, `max-w-[400px]`, and the mixed `85vh`, `90vh`, `85dvh` (one value: `85dvh`). The four Microsoft logo colours in `auth-card.tsx:38-41` stay because they are a fixed brand mark.

## 4. Components

New or changed. Sessions 1 and 2 build these, and later sessions only use them.

1. **Dialog.** Focus returns to the element that opened it, including dialogs opened from state rather than from a `DialogTrigger` (7 of the 9 dialogs today). The header and footer are fixed and only the body scrolls. Cancel sits on the left of the primary action, and there is one close control.
2. **ConfirmDialog.** Title "Delete {thing}?"; body states the consequence and adds "This can't be undone." when that is true; buttons Cancel and the verb in danger style. It replaces `window.confirm` (`searches-view.tsx:375` and the run discard) and adds a confirm to every delete that has none today: tags, teams, roles, call types, opt-out removal.
3. **Button.** Icon-only buttons use `size="icon"`, the ghost variant and a tooltip. Raw `<button>` elements become `Button` (`crm.tsx:252`, `compliance-view.tsx:186`, `hours-view.tsx:173`). There is one disabled style.
4. **RowActions.** One visible action plus a 36px `⋯` menu: Edit and Duplicate, a separator, then Delete in danger colour, which opens ConfirmDialog.
5. **StatusBadge and Tag.** StatusBadge is tinted with a dot and holds 1 or 2 words. Tag is neutral and used for business line and category. A row has at most one of each. Badges never hold "Label: value" text or costs.
6. **DescriptionList.** Label above value (12px muted label, 14px value) in a 2 to 4 column grid. It replaces every inline "Label: value" run.
7. **Stat, StatGroup and Meter.** These replace numbers buried in sentences.
8. **Field.** Label, control, helper and error, with a row variant aligned to the bottom edge.
9. **SettingsSection.** A card with a title, a one-line description, stacked fields and an optional "Why this rule" disclosure. It uses a real `fieldset` and `legend`, and DOM order matches visual order.
10. **SettingsFooter.** A sticky bar holding one Save button on the left, always visible and never disabled (Primer). It shows "Unsaved changes" when there are some, holds the sign-in note, and warns before leaving with unsaved changes. Row-by-row tables keep saving per row.
11. **Switch.** A real switch control for on and off settings, On duty included.
12. **DateRangeField.** Presets plus a two-month calendar, shown as `6 Dec 2026`, IST. It accepts typed dates and keeps the existing URL params.
13. **Combobox.** A searchable single or multi select, used when there are more than 8 options or the values are known from data.
14. **FilterBar, ActiveFilters and BulkBar.** Specified in `appendix-filters.md` section 3, with the changes in section 6 below.
15. **ListError.** "Couldn't load {thing}" plus a plain message and "Try again". It never shows raw server text, and it matches the width of the content it replaces.
16. **Table.** Sentence-case headers and a sticky header; truncated cells show the full value in a tooltip.

## 5. Layout

- **Templates.** There are three page templates. List: header, optional tab row, toolbar, active filters, table. Detail: 2fr/1fr. Settings: SettingsSection stack at 720 plus SettingsFooter; table pages use the full column.
- **Settings menu.** A side list from 1280px up and a dropdown below that.
- **Top bar.** On duty switch, New, bell, avatar, all 32px tall in one style.
- **Accessibility.**
  - Inbox message list gets `tabindex="0"`; this fixes the only axe violation.
  - `<main>` gets `tabindex="-1"` so the skip link lands on it.
  - Global search shows its focus ring on the input itself.
  - Targets below 24px grow to at least 24px: the Team performance number links (8x18) and the Compliance Remove chips (22x22).

## 6. Filters (applies to every list page)

`appendix-filters.md` sections 3 and 4 hold the full spec. These rules are final:

- **Toolbar.** One line at 1440: search (240px), up to 4 primary filters, the "Filters" button, then Sort, Views and Columns on the right. All controls are 32px. Primary filters that don't fit move into the Filters popover, so nothing wraps.
- **Trigger text.** Unset shows the field name ("Status"). One value shows "Status: Retry". Several values show "Stage: New, Qualified", or "Stage · 3" when that doesn't fit in 220px. A set trigger has a × to clear it.
- **No "any" options.** No filter menu offers "Any …", "Every …" or "All …"; unset means all. The one exception is a field whose default is not "all". Prospects Phone number defaults to Yes and offers Yes, No and Any.
- **Option wording.**
  - Presence fields use Yes and No under a noun field name: "Own website: No", "Phone number: Yes".
  - Minimums use "4.0 and up" for ratings and "50 or more" for counts and durations.
- **Applying.** Changes apply at once, both in pinned filters and in the Filters popover (Primer: "Use immediate apply for dropdown filters"). No Apply button.
- **Active filters row.** Removable chips appear under the toolbar only when something is set. "Clear all" sits at the end and keeps the tab, business line scope, sort and view mode.
- **Filters popover.** Fields are grouped under headings: Contact details, Quality, Location, Source, Status, Call, Related, Details.
- **Dates.** One DateRangeField per range. No native date inputs.
- **Known values.** Fields with values known from data use a Combobox. Category is multi and needs a facets endpoint plus a comma list for `category`. Area is single because its values contain commas.
- **Tabs.** Tab counts follow the label in muted tabular numerals and never sit in brackets. "All" has a count too.
- **Sort.** A sort control sits on the right of every list, and its value lives in the URL. Calls and Team performance get the same treatment.
- **URL params.** Every URL param keeps its key and its values, so old links and saved views still work.
- **Shortcuts.** No new shortcut is added; MASTER-PLAN §9 lists the shortcuts.

## 7. House style for copy

The rules are R1 to R14, as used in the copy appendices.

| Rule | Final                                                                                                                                                                                                                                                                                                                             |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1   | Sentence case everywhere. Uppercase only for the sidebar group overline.                                                                                                                                                                                                                                                          |
| R2   | Buttons are a verb plus a noun, at most 3 words, with no article and no punctuation. Save, Cancel, Close, Done and Delete can stand alone. Settings forms use "Save".                                                                                                                                                             |
| R3   | Filter wording as in section 6.                                                                                                                                                                                                                                                                                                   |
| R4   | One term per concept (section 8).                                                                                                                                                                                                                                                                                                 |
| R5   | Labels are at most 3 words. Helper text is one sentence of at most 20 words. Page descriptions are one sentence of at most 15 words that says what the page is for. Legal detail goes in "Why this rule".                                                                                                                         |
| R6   | No internal jargon: no phase numbers, lawyers, environment variable names, raw keys, database IDs or "payload". Vendor names appear only where the user acts on that vendor or reads a vendor cost.                                                                                                                               |
| R7   | Dates `6 Dec 2026`; date and time `6 Dec 2026, 4:30 pm`; in running text `6 December 2026`; ranges `1 to 6 Dec 2026`. All times IST. Activity under 7 days old uses relative time ("2 hours ago"). ₹ for INR and $ only for real USD vendor costs. Digit grouping is en-IN (1,23,456). Plurals are correct ("1 lead", "2 leads"). |
| R8   | An error says what happened and what to do, in 1 or 2 sentences. No "please", "sorry", "Oops", "Error:" prefix or raw server text; the raw text goes to the log.                                                                                                                                                                  |
| R9   | Empty: "No {items} yet", a next step and one action. No results: "No {items} match these filters" and "Clear all".                                                                                                                                                                                                                |
| R10  | Confirm dialogs follow component 2 in section 4.                                                                                                                                                                                                                                                                                  |
| R11  | A toast is a noun plus a past-tense verb, about 4 words, with no full stop ("Lead saved"). Errors never appear only in a toast.                                                                                                                                                                                                   |
| R12  | No slash for "or" or "and", no "&", no em dash. "…" only for progress or truncation. No serial comma.                                                                                                                                                                                                                             |
| R13  | British spelling (colour, organise, cancelled, centre). Correct grammar and articles.                                                                                                                                                                                                                                             |
| R14  | Neutral and direct, "you" where needed, no exclamation marks.                                                                                                                                                                                                                                                                     |

Google Maps category values stay exactly as Apify sends them, because Apify accepts only its own values. Only the first letter is capitalised for display.

## 8. Glossary

| Concept                                   | Final term                                                   | Never                                                  |
| ----------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------ |
| Google Maps place not yet a lead          | Prospect                                                     | place, business (in labels)                            |
| Contact who is not a client               | Not a client yet                                             | prospect                                               |
| Business unit                             | Business line (in every label and header)                    | line (alone in a label)                                |
| Record owner                              | Owner                                                        | –                                                      |
| Task owner                                | Assignee                                                     | assigned to                                            |
| Person on a call                          | Agent                                                        | caller                                                 |
| No owner                                  | Unassigned                                                   | Nobody, Pool (as an owner value)                       |
| Unassigned prospects waiting for an agent | Prospect pool (first mention), pool                          | Unassigned pool                                        |
| An agent's list to call                   | Queue                                                        | –                                                      |
| Planned next contact                      | Follow-up (noun), follow up (verb)                           | next action                                            |
| Customer-requested call time              | Callback                                                     | Call back (as a noun)                                  |
| Unanswered call to try again              | Retry                                                        | –                                                      |
| Google Maps search setup                  | Saved search                                                 | Search, Searches                                       |
| Text box                                  | Search                                                       | –                                                      |
| Stored filter set                         | View; built-in first item "All {items}"; action "Save view"  | All records, Save current filters…                     |
| What the agent logged                     | Outcome                                                      | Result                                                 |
| Telephony line status                     | Result                                                       | Call result                                            |
| Lead stage                                | Do not contact                                               | –                                                      |
| Action that blocks contact                | Stop all contact                                             | –                                                      |
| Person who asked to stop                  | Opted out (status and consent badge)                         | Asked us to stop, Stopped, Withdrawn, Suppression list |
| Session                                   | Sign in, Sign out                                            | log in, log out                                        |
| Break-glass account                       | Emergency sign-in (page), Emergency admin (badge)            | break-glass (visible text)                             |
| People who use Leadbase                   | Team member; "user" in admin tables and the Users page       | colleague                                              |
| Business hours                            | Business hours; Calling hours                                | Support hours, Outbound calling hours                  |
| Lead source from sourcing                 | Google Maps prospect (label only; the enum key is unchanged) | Apify prospect                                         |
| Booked meeting outcome                    | Meeting booked                                               | Booked, Discovery call requested                       |
| DND outcome                               | Blocked by DND                                               | DND blocked                                            |
| Prospect tab for finished prospects       | Done                                                         | Closed / converted                                     |
| Phone                                     | Phone number (label); "Phone" as a column header is allowed  | number, mobile (unless it is the phone type)           |

## 9. Conflicts between appendices, resolved

| Topic                                  | Appendix says                                                                                  | Final                                                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prospects phone filter                 | filters: "Has a number, No number, Show all"; copy-3: "Phone number: Yes, No"                  | Field "Phone number", options Yes (default), No, Any                                                                                                               |
| Saved views menu                       | copy-1: "Saved views", "Default view", "Save view"; filters: "All leads", "Save current view…" | Trigger "Views"; first item "All {items}"; action "Save view"                                                                                                      |
| Prospects done tab                     | filters keeps "Closed / converted"; copy-3: "Done"                                             | "Done". Rows keep their own badge: "Closed · Not interested" or "Converted".                                                                                       |
| Consent badge for a person who stopped | copy-1: "Opted out"; copy-2: "Withdrawn"                                                       | "Opted out"                                                                                                                                                        |
| Next action                            | filters: "Next action soonest"; copy-2: "Next follow-up"                                       | "Next follow-up"; sort option "Next follow-up soonest"                                                                                                             |
| Users tabs                             | filters: "People n · Invites n"; copy-4: "Users"                                               | "Users n · Invites n"                                                                                                                                              |
| Settings sign-in note                  | copy-4: "Changes are audit logged."                                                            | "Changes are recorded in the audit log. You may be asked to sign in again."                                                                                        |
| Filters popover apply                  | research: batch apply with an Apply button (NN/g)                                              | Immediate apply, as in section 6                                                                                                                                   |
| `f` shortcut to open Filters           | filters appendix                                                                               | Not added (section 6)                                                                                                                                              |
| Leads "Created" date filter            | filters: only if the API has it                                                                | Not built in this overhaul; it needs a new API filter                                                                                                              |
| Role names ("Lead gen agent")          | copy-1: rename them                                                                            | Not renamed. They are data that admins can rename, and the code compares names as text.                                                                            |
| Service names                          | copy-1: sentence case with "and"                                                               | Sentence case with "and" in the CRM label map (`packages/shared/src/crm.ts`). If the database stores the names, a data migration updates them in the same session. |
| Permission labels with scope           | copy-4: unscoped labels                                                                        | Unscoped labels ("Edit leads"); the scope select's accessible name reads "Edit leads: scope"                                                                       |

## 10. MASTER-PLAN changes this overhaul makes

The owner approves these by approving this plan. Session 8 writes them into MASTER-PLAN.

- **§9 Design system.** Replace the token table with sections 3 to 5 of this file and add the house style (section 7) and glossary (section 8).
- **§12 Prospects.**
  - The "Closed / converted" tab becomes "Done".
  - Prospect tabs show an "All" count.
  - The built-in view "My follow-ups" is removed because it equals the Follow-ups tab.
  - "Unassigned pool" becomes "Prospect pool".
- **§12 Tasks.** The tabs are Open, Overdue, Today, Upcoming, Done and All, with counts. The Status and Due selects and the built-in task views are removed because the tabs cover them.
- **§12 Calls.** Sort moves out of More filters and gains "Newest first". Agent becomes a primary filter.
- **Lead source label** "Apify prospect" becomes "Google Maps prospect". The stored value is unchanged.
- **Break-glass** visible text becomes "Emergency sign-in". The mechanism is unchanged.

## 11. Out of scope

- Ctrl+K and a global search results popover (a new feature).
- A dark theme.
- The leads "Created" date filter.
- Renaming roles.
- Kanban drag-and-drop changes. Drag was not tested because it changes data. Session 4 tests it with test data only.
