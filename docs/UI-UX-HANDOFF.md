# Leadbase UI/UX handoff

## Current objective

Finish the CRM UI/UX improvement to a high professional standard with live Playwright verification. The owner wants a consistent, usable, premium design across the entire CRM. Their latest request is to move Settings inside the header account menu on desktop and mobile, soften selected sidebar navigation, clarify module boundaries for CRM, lead sourcing, human and AI calling, and WhatsApp inbound/outbound, and fix typography/layout and scrolling in Settings. The attached screenshot showed a dense Work clock card in Lead Generation settings.

## Completed and verified before the latest changes

- Shared design tokens, control sizes, checkbox labels, list filters, tables, colors, responsive Prospect controls, and search form grouping.
- Role-aware dashboard with real API-driven activity, lead status, pipeline, plan and task counts. Six role previews tested using synthetic responses. AI call campaign progress and spend meters. Settings icons, disclosure and sidebar animations with reduced-motion support.
- Overview and Campaigns layouts, campaign plans default and draft discovery, compact cost summaries, responsive run history. Populated table checked using synthetic data.
- Moved profile to the header, removed the old sidebar footer. Standardized bordered filter triggers through shared controlOutline and Button variant filter, including menus and native selects. The neutral computed border was rgb(128,141,156), selected teal rgb(15,118,110). Checked Leads, Contacts, Companies, Tasks, Calls, Prospects, Searches, Campaigns, Team Performance, Templates, Users, Sourcing Settings, Audit.
- Prior to the latest navigation changes, production build, frontend lint/typecheck, unit tests (21), and eight targeted Playwright tests passed. A prior sweep checked 27 routes at 320–1440px. The full E2E suite had separate reproduced website-enquiry 401 and overdue-task API failures. Do not claim the entire suite is green.

## Latest improvements completed and verified

- Settings opens from the account menu at every viewport width. The standalone header button is removed. The desktop menu supports keyboard activation and returns focus to the account button on Escape. On phones, the menu uses 44px touch targets; the duty control appears in the account menu below 640px and in the header at wider widths.
- Main navigation groups Home, Sales CRM, Lead sourcing, Phone calls and WhatsApp. Call history and AI call campaigns now use the same titles in their pages and navigation. The selected item has a soft teal background (rgb(229,246,242)) with dark teal text (rgb(18,74,69)). Existing destination permissions are preserved.
- The Settings menu is independently scrollable on short desktop screens and reveals the current page when necessary. At 1440×460, Playwright MCP scrolled the Settings menu from 80px to 294px while document scroll remained 0, then opened Integrations.
- Lead Generation's Work clock displays the actual staff shift and effective prospect calling window in IST. It refreshes every minute, handles empty calling windows and exposes Business hours and Calling restrictions only to users holding the corresponding permissions.
- Live Playwright MCP checked a real admin and a real manager using a disposable local PostgreSQL fixture and mock Microsoft sign-in. The actual clock showed 09:00–17:00 staff shift, 10:00–17:00 effective calling hours, and Closed now. Additional intercepted clock responses verified Open now, Holiday, Non-working day and No calling window. Manager Settings opened Lead Generation and both restricted settings links were absent.
- The mobile account menu fits at 320px; the Work clock fits at widths 320, 390, 768, 1024, 1180 and 1440px. Screenshot review confirmed the desktop and mobile layout, including the updated type hierarchy and time values. Computed contrast ratios were 6.43:1 for Work clock labels, 15.46:1 for time values, and 8.99:1 for the selected main navigation item.
- Production build (including TypeScript), frontend lint, and all 12 frontend unit tests passed. All 17 targeted E2E tests passed: auth, layout, dialer and AI calls. The layout suite includes a regression for the independent Settings scroll and API-derived Work clock. The earlier full-suite issues remain outside this verification.

### Final Playwright screenshots

- [Desktop account menu](ui-overhaul/final-desktop-account.png)
- [Mobile account menu](ui-overhaul/final-mobile-account.png)
- [Settings menu on a short desktop viewport](ui-overhaul/final-settings-short-desktop.png)
- [Desktop Work clock](ui-overhaul/final-work-clock-desktop.png)
- [Mobile Work clock](ui-overhaul/final-work-clock-mobile.png)
- [Manager Work clock](ui-overhaul/final-manager-work-clock.png)

## Verification setup

Use local Playwright MCP with existing auth only if available. The previous MCP tab for localhost:3000 did not have a valid session. Prior visual review used the existing test harness and a freshly created disposable PostgreSQL database via scripts/verify-company-search.mjs; never reset the development DB. Build frontend using pnpm.cmd, with isolated NEXT_PUBLIC_API_URL as needed. The isolated test server uses 3308/4308 with mock IDP 4456; check for collisions before starting it. The fixture used for the final verification was stopped, its disposable database was removed, and the temporary harness files were cleaned. Use actual signed-in fixture, synthetic response data for populated charts if needed. Verify before claiming complete. Existing screenshots are under docs/archive/ui-overhaul, some contain older designs.

Working tree has prior unrelated in-progress backend and frontend changes. Preserve them. No commit/deploy was requested.
