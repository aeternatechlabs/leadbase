# Leadbase marketing website — QA report

Date: 19 December 2026. Branch in use: `phase-uiux-foundation` (no branch switch, no commits, no push).

## 1. Baseline and scope

- Baseline commit: `09006f7` (`test(e2e): make outbound days cover every weekday in the e2e server`).
- Working tree before this work: 204 entries in `git status --porcelain`, including 111 changed tracked files from earlier work. None of those were reset, staged or overwritten.
- After this work: `git status --porcelain` outside `marketing/` still shows **204 entries**. All new work is the untracked `marketing/` folder. No tracked file, workspace config, dependency, `frontend/`, `backend/`, `packages/` or test config of the CRM was changed.
- Baseline checks: the CRM and its tests were not re-run for this task; the CRM dev server was checked only for availability (`http://localhost:3000/login/` → 200) and its code paths were not touched.

## 2. Delivered inventory

| Item                                                                                                                                                                            | Status                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| 19 content routes + designed 404, trailing slashes                                                                                                                              | Delivered                                        |
| Shared header (Product two-column disclosure, Solutions four-link disclosure, Product tour, FAQs, Sign in, Request a demo), mobile modal menu                                   | Delivered                                        |
| Shared footer (Product, Teams, Explore, tagline, © 2026 Leadbase)                                                                                                               | Delivered                                        |
| Home: hero with inbox exhibit, three switchable scenes, handoff spread, four-row snapshot table, sourcing progression, forest band, 5 FAQs, closing CTA                         | Delivered                                        |
| Nine feature pages with distinct exhibits, two explanations each, related-feature link, demo CTA                                                                                | Delivered                                        |
| Four role pages with question, one primary exhibit, three ordered moments, related feature, demo CTA                                                                            | Delivered                                        |
| Tour: five scenes, progress list, Previous/Next, Step N of 5, Request a demo + Replay at step 5, hash state, back/forward, refresh, keyboard, live announcement, no-JS fallback | Delivered                                        |
| Controls, FAQs (8 exact answers), Demo (local fallback, email draft, endpoint mode), 404                                                                                        | Delivered                                        |
| Original AI voice SVG illustration (viewBox 0 0 600 440, handset 174×330 at 9°, waveform clusters, mic disk, “AI callback”, “4:15 pm”)                                          | Delivered                                        |
| Tokens, responsive type, reduced motion, visible focus, skip link, 44px touch targets                                                                                           | Delivered                                        |
| Release validation (`--release`) and publication metadata                                                                                                                       | Delivered and tested with fixtures; not deployed |
| `README.md`, `QA.md`, tests, screenshot evidence                                                                                                                                | Delivered                                        |

Routes: `/`, `/product/`, `/product/{leads,tasks,sourcing,performance,whatsapp,ai-receptionist,knowledge,calling,ai-calls}/`, `/solutions/{sales,managers,lead-generation,owners}/`, `/tour/`, `/controls/`, `/faq/`, `/demo/`, `/404.html`. `/demo/confirmed/` appears only in endpoint release builds.

## 3. Commands and actual results

| Check                                    | Command                                                             | Result                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deterministic build                      | `node marketing/build.mjs`, second build with `--out`, `diff -rq`   | Passed: identical output                                                                                                                                                                                                                                                                 |
| Build output                             | `node marketing/build.mjs`                                          | `Built 19 content routes + 404 in marketing\dist (local preview, noindex, demo mode: local)`                                                                                                                                                                                             |
| Local preview                            | `node marketing/serve.mjs`                                          | `http://127.0.0.1:4173/` → 200                                                                                                                                                                                                                                                           |
| Browser suite (final code)               | `pnpm exec playwright test --config marketing/playwright.config.ts` | **42 passed, 42 skipped, 0 failed** (4.6 m). Log: `marketing/qa/test-final.log`                                                                                                                                                                                                          |
| Chromium                                 | same, `--project=chromium`                                          | 28/28 passed: content/metadata/links, 404, banned language, exact copy, overflow at 1440/390/320 for all 20 pages, 8-viewport matrix, hero composition, axe, keyboard, menus, mobile modal, home steps, tour, demo fallback, release guard, release artifacts, endpoint mock, email mode |
| Firefox 159.0 (Playwright firefox v1572) | same, `--project=firefox`                                           | 7/7 executed passed (21 Chromium-only checks skipped by design)                                                                                                                                                                                                                          |
| WebKit 27.2 (Playwright webkit v2388)    | same, `--project=webkit`                                            | 7/7 executed passed (21 skipped by design)                                                                                                                                                                                                                                               |
| Browser install                          | `pnpm exec playwright install firefox webkit`                       | Installed matching builds; earlier installed builds did not match Playwright 1.65.1                                                                                                                                                                                                      |
| Local lab performance                    | `node marketing/qa/perf.mjs`                                        | See §6                                                                                                                                                                                                                                                                                   |
| Screenshot capture                       | `node marketing/qa/shots.mjs --matrix`                              | 152 PNGs in `marketing/qa/screenshots/`                                                                                                                                                                                                                                                  |

Note: the first test run had 8 failures; all were fixed (see §5). No test was deleted or weakened to pass; two failures were test bugs (missing `await`, wrong skip signature) and the rest were real product defects.

## 4. Tested viewports and browsers

- Every route + 404: **1440×900** and **390×844** (viewport and full-page screenshots).
- Home, Tour, Demo and one representative of each layout (`/product/leads/`, `/product/tasks/`, `/product/whatsapp/`, `/product/ai-calls/`, `/solutions/sales/`, `/controls/`, `/faq/`, `/404.html`): **320×700, 360×800, 768×1024, 1024×768, 1280×720, 1920×1080**.
- Overflow sweep at 1440, 390 and 320 on every page.
- Browsers: Chromium, Firefox 159.0, WebKit 27.2.

## 5. Issues found and fixed during QA

| Found by            | Issue                                                                          | Fix                                                                                  |
| ------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Visual review       | AI calls feature page skipped its request/transcript/outcome exhibits          | Render evidence blocks on split pages too                                            |
| Visual review       | Feature checkbox lists wrapped badge and text onto separate lines              | Inline badge layout                                                                  |
| Visual review       | WhatsApp scene preference list was cramped at 1024px                           | Two-column preference grid only from 1300px                                          |
| Visual review       | Queue in WhatsApp mobile scene scrolled sideways                               | Vertical queue below 560px                                                           |
| Visual review       | Tour mobile progress hid steps 3–5 in horizontal scroll                        | Five-column compact step grid                                                        |
| Visual review       | FAQ home heading broke into three short lines                                  | Adjusted heading measure                                                             |
| Visual review       | Role H1 broke at the hyphen in “follow-up”                                     | `nowrap` span around the word                                                        |
| Visual review       | Snapshot table captions crushed on mobile                                      | Block captions on mobile, excluding `.sr-only`                                       |
| Visual review       | Mark PNG was 299 KB for a 34px logo                                            | Resized copy to 144×144 (14 KB); first load 486 KB → 202 KB                          |
| Visual review       | Prepared demo textarea could sit under the sticky header                       | `scroll-margin-top` on form fields                                                   |
| Test: overflow      | 19px horizontal overflow on `/` and `/product/leads/` at 390px (15px at 320px) | Root cause: mobile caption rule overrode `.sr-only`; scoped rule to `:not(.sr-only)` |
| Test: header height | Header measured 65px instead of 64px                                           | Header row height accounts for the hairline                                          |
| Test: keyboard      | Focus was lost when reaching step 5 from Next/End                              | Tour moves focus to a visible control (`Request a demo` ↔ `Next`)                    |
| Test: copy          | H1 DOM text read “Every lead hasa next step.”                                  | Real whitespace after `<br>`                                                         |
| Test: release       | Every release build failed because the font check pushed an unconditional gap  | Font + licence checked only when missing                                             |
| Test: release       | Email mode still labelled the form `local`                                     | `data-demo-mode` follows the mode                                                    |
| Visual review       | Tour landed scrolled to `#step-1` on plain `/tour/` load                       | Do not write the hash on first load; pushState no longer scrolls                     |
| Visual review       | Demo form showed its error message on load                                     | Errors always start hidden                                                           |
| Visual review       | Tour evidence screenshot captured mid animation                                | Wait added in QA screenshot helper                                                   |

## 6. Measured performance (local lab only)

From `marketing/qa/perf.json` (`node marketing/qa/perf.mjs`, Chromium, desktop viewport, local loopback, no network latency):

| Metric                                        | Value                                                | Budget                                         |
| --------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| CSS                                           | 62,720 B raw / **11,363 B gzip**                     | < 45 KB compressed: pass                       |
| JS (module)                                   | 17,856 B raw / **5,018 B gzip**                      | < 45 KB compressed: pass                       |
| Inter WOFF2                                   | 72,920 B                                             | —                                              |
| Mark PNG                                      | 14,425 B                                             | —                                              |
| Home first-load transfer (uncompressed local) | **201,632 B** (HTML 33,711 + CSS + JS + font + mark) | < 500 KB: pass                                 |
| Lab LCP (home)                                | **500 ms**                                           | Field target ≤ 2.5 s: not certifiable locally  |
| Lab CLS (home)                                | **0**                                                | Field target ≤ 0.1: not certifiable locally    |
| INP                                           | Not measured locally                                 | Field target ≤ 200 ms: not certifiable locally |

These are lab figures on one machine. They do not certify field Core Web Vitals.

## 7. Accessibility findings

- axe (WCAG 2.0/2.1/2.2 A/AA tags) reported **0 violations** on all 20 pages at 390×844, on 11 pages at 1440×900 (Home, one representative of each layout, 404) and on `/faq/` with an answer expanded (`site.spec.ts`, Chromium).
- Automated checks run: one H1 per page, ordered headings, accessible label/name, contrast by axe, no empty buttons/links, landmarks, dialog label.
- Manual/test keyboard checks: skip link to `#main` with visible focus, desktop disclosure via keyboard + Escape restores focus + outside click closes, mobile menu traps focus, locks scroll, Escape and close button restore focus, tour arrows/Home/End/Enter, form validation focuses first invalid field, mobile menu is the only navigation exposed at phone width.
- Reduced motion: transitions are removed (tested); no carousel, autoplay, audio, parallax or scroll capture exists.
- Text reflow: 320px width tested for every page; 200% zoom was not tested as browser zoom, but the 320px reflow check covers the equivalent narrow layout. A screen reader was not run.

## 8. Screenshot evidence

Location: `marketing/qa/screenshots/` (152 files, outside the shipped `dist/`).

- `<route>-desktop-viewport.png` and `<route>-desktop-full.png` (1440×900) for all 20 pages.
- `<route>-mobile-viewport.png` and `<route>-mobile-full.png` (390×844) for all 20 pages.
- `home-320x700.png`, `home-360x800.png`, `home-768x1024.png`, `home-1024x768.png`, `home-1280x720.png`, `home-1920x1080.png` and the same matrix for Tour, Demo and layout representatives.
- State evidence: `state-desktop-product-menu.png`, `state-mobile-menu.png`, `state-home-step-owner.png`, `state-faq-open.png`, `state-tour-step5.png`, `state-demo-prepared.png`.
- Screenshots were inspected directly during the build; fixes from that review are listed in §5.

## 9. Untested, external or deferred

- **Deployment/publishing:** not done, as instructed. The site is not live.
- **Approved publication inputs:** no verified public marketing origin, approved Leadbase contact address, privacy URL or legal links were supplied. Release builds were therefore tested only with fixture values in a temporary folder and mock transport; the real endpoint contract is assumed to be `POST` JSON with `{accepted: true}` on 2xx. `.test` origins must be replaced by real approved values.
- **Company product legal pages:** footer legal links are omitted until approved documents exist.
- **CRM sign-in destination:** `https://leadbase.aeternatechlabs.com/login/` was verified against `frontend/wrangler.jsonc` (custom domain `leadbase.aeternatechlabs.com`) and the `/login/` route. The link was not requested or logged into.
- **External link reachability:** the sign-in URL was not fetched during QA.
- **Field Core Web Vitals, real devices, real screen readers:** not measured.
- **Analytics/trackers/storage:** none added.

## 10. Publication dependencies (remaining)

1. Approved HTTPS marketing origin, distinct from `leadbase.aeternatechlabs.com`.
2. Approved Leadbase product contact email (for email draft mode) and/or verified demo submission endpoint with its privacy link and accepted response contract.
3. Approved `MARKETING_PRIVACY_URL` and any approved product legal documents for the footer.
4. Licensed font confirmed (Inter WOFF2 + OFL licence present in `marketing/assets/fonts/`).
5. A hosting decision for `marketing/dist/` (no deployment was requested or done).

## 11. Confirmation of CRM preservation

- No file outside `marketing/` was added or edited.
- Existing uncommitted work (204 entries at baseline) is unchanged; tracked diff stat is identical to the baseline.
- CRM routes, auth, providers, metadata (`noindex`), backend, database schema, permissions and integrations were not modified.
- The CRM at `http://localhost:3000/login/` still returns 200; the marketing preview runs separately on `http://127.0.0.1:4173/`.
