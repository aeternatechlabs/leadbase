# UI redesign: handoff between chats

Branch: `fix/ui-redesign` (from `main`). Never push; the owner pushes and opens one PR at the end.
Reference look: `c:\tmp\leadbase-design-sample.html` (Leads list). Light only, teal primary, warm neutrals.
Fonts: Inter (all text, optical sizing) and JetBrains Mono (phones, IDs). Fraunces and Plus Jakarta Sans are gone.
Do not copy pages from `leadbase-ui-v7`: they are older than `main` and drop shipped features.

## Done (chat 1)

- `packages/ui/src/theme.css`: new tokens (`muted`, `border-strong`, `text-subtle`, `primary-ink`, `primary-soft`, status `-border`, `brand-gold`, `overlay`), shadows `xs/sm/popover/dialog`, radius `sm/input/card/dialog`, shadcn colour names, `animate-pop-in`.
- `frontend/src/app/fonts.ts`: Inter + JetBrains Mono.
- Restyled: Button, Checkbox (24 px hit area, partly-ticked state), Switch, Input, Select, Badge (tinted with ring), Tabs, Table (sentence-case header on `subtle`, 52 px rows, selected tint), Dialog, Dropdown, Popover, Tooltip, Toast, Empty state, Skeleton.
- Added from v7: `components.json`, Alert, Accordion, RadioGroup, Breadcrumb (exported from `@leadbase/ui`).
- Shell: white sidebar with a teal-tint active item, white top bar, white floating-card bulk bars (leads, prospects, tasks, list-tools).
- Passed: typecheck, lint, unit tests (backend 407, shared 9, ui 9, frontend 12) and `pnpm build`. Not yet run: Playwright, axe, page screenshots. `pnpm test` takes about 3 minutes and prints nothing until it ends: run it in the background with output to a log file and never interrupt it.

## Done (chat 2)

- Screenshots at 1440 px of home, leads, contacts, companies, tasks, inbox, calls, sourcing/prospects, team-performance, settings/users and settings/roles. None has horizontal overflow and all match the sample look.
- Fixed: raw colours (`text-white`, `shadow-[...]`) replaced with `text-on-primary` and `shadow-xs`; Leads sort headers no longer force uppercase, so they match the sentence-case table header.
- Not run on purpose: Playwright e2e, axe, `pnpm test`, `pnpm build`. Chat 3 still has to run e2e and axe.

## Done (chat 3)

- Added shared `Card`, `CardHeader`, `CardTitle`, `CardBody`, `FieldsetCard`, `StatCard` and `Detail` to `@leadbase/ui` (`packages/ui/src/components/card.tsx`).
- Relaid out with them: Home (stat cards, pipeline, today list, setup panel), Inbox (list, thread, bubbles, contact panel), lead, contact and company detail pages, prospect detail, and the Settings forms (AI, calls, hours, compliance, sourcing). No feature removed.
- Every hand-rolled card now has `shadow-xs`; `border-*/30` status borders use the `-border` tokens; the roles permission headers are sentence case.
- Updated the font and design lines in `docs/MASTER-PLAN.md` (§2 design row, §9) and `docs/ui-overhaul/00-decisions.md` (§3 tokens).

## Chat 2 prompt (kept for reference): verify and fix what is visibly broken

Paste this into a new chat:

> Read `docs/ui-redesign-handoff.md`. On branch `fix/ui-redesign`, run `pnpm test` and `pnpm build` and fix any failures. Then start `pnpm dev`, sign in, and screenshot every page under `frontend/src/app/(app)` at 1440 px with Playwright MCP. Fix only visible breakage (overflow, misaligned controls, raw colours like `text-white`, `bg-[#…]`, `shadow-[…]`). Use the existing tokens. Small commits. Update the "Done" list in this file at the end.

## Chat 3: checks and docs

> Read `docs/ui-redesign-handoff.md`. On branch `fix/ui-redesign`, run `pnpm test:e2e` (Playwright and axe) and fix failures. Update the fonts and design lines in `docs/MASTER-PLAN.md` §9 and `docs/ui-overhaul/00-decisions.md` to Inter + JetBrains Mono and the new tokens. Commit, then tell the owner to push the branch and open one PR.

## 13 Dec 2026: restyle to the owner's reference screens

Look matched: soft green-neutrals, 12 px cards, icon summary cards with a "See details" foot row, a white sidebar with a left-bar active item, initials avatars in lists, one card per list toolbar.

- `packages/ui/src/theme.css`: neutrals moved to a cooler green-grey (`bg #F6F8F7`, `subtle #F3F6F4`, `border #E4EAE6`), radius `sm 6 / input 10 / card 12 / dialog 16`, softer shadows. Teal primary and the §9 status colours are unchanged.
- `packages/ui/src/components/card.tsx`: `CardHeader` lost its divider; `CardFooter` added; `StatCard` gained `icon`, `trend` and `footer`.
- `packages/ui/src/components/avatar.tsx`: new initials `Avatar`, with a stable tint per name.
- Button, Badge, Table (56 px rows, no outer shadow), EmptyState: softened to match.
- `frontend/src/components/app-shell.tsx`: 264 px sidebar with a group overline, active item as a `subtle` pill with a primary bar (a filled teal tile in the 72 px icon rail), account card at the foot, 64 px top bar, larger page title. `PageHeader` takes an optional `leading` avatar.
- `frontend/src/app/(app)/home/home-view.tsx`: greeting header with the date, icon stat cards with footers, a pipeline panel with bars, and a today list with avatars and due badges.
- Lists: `ListToolbar` is one card; leads and contacts show an avatar beside the name; the lead and contact detail headers show one too.
- Checked: prettier, lint, typecheck, `next build`. Not checked in a browser: the signed-in pages, because a dev server from another copy already holds :3000 and its API holds :4000.

## Later, optional (one page group per chat)

Home and Inbox; lead, contact and company detail pages; Calls and Sourcing; Settings forms. Relayout only, using the shared components above.

## 13 Dec 2026 (second pass): settings kit, shell and remaining pages

- `packages/ui/src/components/settings.tsx`: new `SettingsCard` (titled card of hairline rows), `SettingsRow` (label and hint left, control right) and `ChipToggle` (an on/off chip, so a set of choices never looks like loose tick boxes).
- Shell: the sidebar brand row has a divider; the active item is a `primary-tint` pill with a `primary-soft` ring; Settings sits above a divider; the account card is a bordered tile. The top bar has a hairline shadow and a rule before the actions. "On duty" is now a status dot, a word ("On duty" / "Off duty") and a switch, not a lone checkbox.
- Settings pages rebuilt on the kit: Users (avatars, table card, `People` / `Invites`), Teams, Tags, Hours (day chips, one row per setting), AI (switches, chip topics, foot-aligned save), Calls (switches, status strip, foot-aligned saves), Compliance (switch rows, chip stages, suppression card), Sourcing (descriptions and switches), Integrations (icon chips, one row per provider), Roles (role rail as a card, editor header as a card).
- Other pages: Knowledge (version strip and editor are cards), Import (upload card, result table card, consent channels as chips), Team performance (tables are cards, avatars, filter strip is a card), lead/contact/prospect detail right columns stick and scroll on wide screens.
- Checked in the browser at 1440 px: `/settings/users`, `/settings/ai`, `/settings/hours`, `/settings/tags`, `/settings/compliance`, `/settings/sourcing`, `/team-performance`, `/knowledge`, `/import`. Prettier, lint, typecheck and `pnpm build` pass.

## 13 Dec 2026 (third pass): sidebar, inbox, filter bars

Owner asked for the sidebar first, then every page, with icons in the right places and filters arranged on purpose.

- Sidebar: the collapse control moved into the brand row (the rail gets an expand button at the foot). Each named group is now collapsible from its own header, with a chevron that turns; groups start open. The active item lost its ring and keeps the `primary-tint` pill and inner bar. Settings stays at the foot above the account tile.
- Icons: `Searches` now uses `Radar` in `frontend/src/lib/nav.ts` (it was `MapPinned`, the same icon as the Settings page).
- `ListToolbar` (`frontend/src/components/list-tools.tsx`) is now two tiers in one card: search left, views, sort and columns right; the filters, More filters and Clear filters on a second row by the list. Phones still open the filters on demand. Every table list gets the same order.
- Tasks: removed the duplicate Status and Due selects (the view strip above already sets both), and the saved-views menu no longer repeats the built-in views.
- Inbox (`frontend/src/app/(app)/inbox/inbox-view.tsx`): the list header is title, count, search and the filter strip; the thread header is one row (avatar, name, phone, status pills left; take over, contact and close right) with Close as an icon button and a tooltip; the contact panel is titled sections (Conversation, Consent, Leads, Assigned to) with the consent chips in a quiet block and a link to the full contact.
- Checked in the browser at 1440 px: `/inbox/` with and without a selected thread, `/leads/`, `/contacts/`, `/companies/`, `/tasks/`, `/sourcing/searches/`, `/sourcing/prospects/`, `/home/`. Prettier, lint, typecheck and `pnpm build` pass.
- Still rough: the Sourcing prospects and Searches pages keep their own filter bars; the pager still sits under the table card instead of inside a card footer; Companies and Tasks detail have had no close look.

## 13 Dec 2026 (fourth pass): no tick boxes left, one toolbar shape

- `Settings -> Roles`: each permission is a `Switch`, not a checkbox.
- `Settings -> Calls and dialer`: "Starts on" in the call-type table and the new-type row is a `Switch`.
- `Settings -> Lead sourcing`: an agent's business lines are `ChipToggle` chips; On duty and Pause sourcing are switches.
- `Settings -> Users` invite dialog: business lines are chips too. The only `Checkbox` left in the app is the row and select-all box in tables.
- `Settings -> Teams`, `Roles`, `Integrations`, `Calls and dialer` checked in the browser after the change.
- `ProspectFilterBar` now sits in the same bordered toolbar card as `ListToolbar`, so Sourcing Prospects matches Leads, Contacts, Companies and Tasks.
- Prettier, lint, typecheck and `pnpm build` pass.

## 13 Dec 2026 (fifth pass): new brand mark, dialer, table footers

- `frontend/src/components/brand.tsx`: the raster quill is replaced by an inline SVG mark (deep teal tile, three stacked layers) with a wordmark, a tighter tracking and the "by Aeterna Tech Labs" maker line. It is used in the sidebar header and on the sign-in card. `frontend/src/app/icon.svg` is the same mark as a favicon.
- The old files in `frontend/public/brand/` and `frontend/src/app/icon.png` / `apple-icon.png` are no longer used by the app. Remove them only after someone confirms the icon files are not wanted.
- Table lists now put the pager inside the card footer: Leads, Contacts, Companies and Tasks. `Pager` takes a `className`, so a caller can drop its top margin.
- Dialer: the "Can't be called now" list is a titled card with a count, a warning icon per row and the reason in muted text (it was a block of red text). The next lead card shows an avatar.
- Theme: thin, tinted scrollbars everywhere, so a wide table no longer draws a heavy grey bar.
- Checked at 1440 px: `/login/`, `/contacts/`, `/calls/`, `/templates/`, `/dialer/`, `/ai-calls/`. Prettier, lint, typecheck and `pnpm build` pass.

## 14 Dec 2026 (sixth pass): final review and last inconsistencies

- Icons: the old raster `frontend/src/app/icon.png` and `apple-icon.png`, and `frontend/public/brand/*.png`, are deleted. The tab icon is now only `icon.svg` (the new mark); iOS gets `frontend/src/app/apple-icon.tsx`, a 180 px PNG of the same mark drawn at build time. The app is a static export, so that route carries `export const dynamic = "force-static"`.
- Sourcing → Prospects: the pager moved inside the table card footer, the same as Leads, Contacts, Companies and Tasks (`<Table framed={false}>` plus a `border-t` foot row).
- Tick boxes outside tables are gone: Service interest on a lead and in the new-lead dialog, Tags and the two consent flags on a contact, "Share with everyone" in a saved view, and the include switch in Change line are now `ChipToggle` chips and `Switch` rows. The only `Checkbox` left is the table row and select-all box.
- Checked in the browser: `/leads/detail/` at 1440, `/sourcing/prospects/` at 390 and 1280 (footer pager inside the card), `/home/` at 390, `/inbox/` at 390 with a thread open, the invite dialog at `/settings/users/`, `/audit/`, `/sourcing/searches/` and its New search dialog. No page-level horizontal overflow (390 px viewport: 380 px content).
- Not seen: company, contact and prospect detail (no rows in this environment for the first two).
- Prettier, lint, typecheck and `pnpm build` pass (35 routes, `apple-icon` prerendered). `docs/ui-overhaul/*.png` are review shots and are untracked on purpose.

## 14 Dec 2026 (seventh pass): overflow, the prospects toolbar, the search card

Owner sent three screenshots: a timeline that ran under the right column, a search card whose foot did not line up, and a prospects filter bar that broke into loose lines.

- `frontend/src/components/activity.tsx`: a timeline entry breaks inside its column (`[overflow-wrap:anywhere]`, `min-w-0` on the list and each item). A consent record carries a long WhatsApp id, an unbroken word that used to push the card content under the sticky right column. Checked at 1440: the Timeline card's `scrollWidth` equals its `clientWidth`, so nothing spills.
- `Prospects` filter bar (`prospect-filters.tsx`): the bar is now two tiers that each hold one idea. Tier one is the work tabs, which scroll sideways on a narrow screen, with the business line select at their right. Tier two is search and the pinned filters on the left and the sort, saved views and columns on the right, so nothing floats on a line of its own. The line select moved out of the tool cluster because it is a set control, not a view tool. On phones the tabs take the full width and the line select joins the view tools below; `LinePicker` is one small component used at both places.
- `Searches` (`searches-view.tsx`): the foot of a search card is one row. The status badge, the time and the two links sit together on the left and the run's figures on the right, so the links no longer dangle on a second right-aligned line. The card title clamps to two lines instead of being cut to a stub beside the actions, the area value wraps instead of truncating, and the meta grid steps 2 / 3 / 5 columns.
- Swept every route at 390, 768 and 1440 with a script that walks each page and reports any element that reaches past the viewport and is not inside a sideways-scrolling box: Home, Inbox, Leads, Contacts, Companies, Tasks, Dialer, Calls, AI calls, Searches, Prospects, Team performance, Knowledge, Templates, Audit, Import and all ten Settings pages. No page-level horizontal overflow at any of the three widths. `/leads/detail/` and `/sourcing/prospects/detail/` checked too.
- Not seen: company and contact detail pages (no rows in this environment).
- Prettier, lint, typecheck and `pnpm build` pass.

## 14 Dec 2026 (eighth pass): the prospects bar keeps its shape at every width

The seventh pass put search, the pinned filters and the view tools on one row and let them wrap when the row was too narrow. At about 1280 the row was too narrow: the three view tools wrapped away from the filters and landed on a loose line under a rule, which read as a mistake. A fixed order is the only bar that never does that.

- `Prospects` filter bar (`prospect-filters.tsx`) now has four rows, each with one job and the same order at every width: the work tabs with the business line (row 1), search on the left with sort, saved views and columns on the right (row 2), the pinned filters with the Filters button (row 3), and the active filter chips (row 4). Search grows to 288 px and stops, so the tools always sit at the right edge under the line select, never on their own line between two rules.
- On a phone the order stays the same: search across the full width, then the tools in one sideways-scrolling line like the tabs (so they no longer break into a ragged two-row block), then the filters, which wrap.
- Search keeps a 160 px floor (`sm:min-w-40`). Before, it shrank to the bare icon when a user keeps the wide sidebar open on a small laptop, and the tools drew over it.
- Seen at 1280 (the width the owner sent), 1440, 1000, 768 and 390: cards 942 / 942 / 678 / 456 / 348 px wide, each row on one line, nothing overflowing. At 768 with the wide sidebar kept open on purpose the bar stacks, which is expected.
- Prettier, lint, typecheck and `pnpm build` pass.

## 14 Dec 2026 (ninth pass): the prospects bar follows its own width

The eighth pass still used window breakpoints (`sm:`) for the search and the view tools. But the sidebar takes 264 px out of the window, so at 900 px with the sidebar open the card is only 578 px wide: the three view tools wrapped and sat right-aligned on a line of their own with empty space beside them. That is the same ragged look the owner sent from 1280.

- The bar is now a CSS container (`@container`), and rows 2 and 3 switch on the card's own width, not the window's: `@min-[600px]` for the search-and-tools line, `@min-[544px]` for the business line beside the tabs. Below 600 px the search takes the full width and the tools follow, left-aligned in one line, exactly like the phone layout. No control is ever right-aligned alone under a rule.
- Row 3 gap is 6 px under 544 px and 8 px above, so Own website, Category, Owner and Filters stay on one line down to a 446 px card.
- Measured after the change (card width / behaviour): 1280 one line, 1000 one line, 900 one line, 640 stacked with the tools flush left, 390 stacked with the filters wrapping to two lines. No element overflows its parent and no page scrolls sideways.
- Note for the next check: the Tailwind dev watcher does not pick up a newly added `@min-[…]` variant until `globals.css` is touched; the production build has the rules.
- Prettier, lint, typecheck and `pnpm build` pass.
