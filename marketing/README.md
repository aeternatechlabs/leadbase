# Leadbase marketing website

The public marketing site for **Leadbase CRM**, built from `docs/LEADBASE-MARKETING-BLUEPRINT.md`.

The standalone preview stays independent. The frontend dev and build scripts also generate these pages at the CRM origin. There, a session check changes Sign in to Open dashboard for returning members. The sign-in link starts Microsoft automatically, while /login/ stays available for recovery.

## Run locally

From the repository root (`D:\leadbase-copy`):

```
node marketing/build.mjs
node marketing/serve.mjs
```

Open **http://127.0.0.1:4173/**.

- `node marketing/build.mjs` renders the static site into `marketing/dist/` (ignored by Git). The build is deterministic and needs only Node 24.
- `node marketing/serve.mjs` serves only `marketing/dist/` on loopback port 4173. Direct loads, refresh, clean paths and real 404 responses work. Options: `--port <n>`, `--dir <dist>`.
- `http://localhost:3000` serves the combined site with `pnpm --filter @leadbase/frontend dev`. Restart that command after marketing edits. The standalone preview links to the hosted CRM.

## Pages

19 content routes plus a designed 404:

| Route                         | Page                             |
| ----------------------------- | -------------------------------- |
| `/`                           | Home                             |
| `/product/`                   | Product overview                 |
| `/product/leads/`             | Leads                            |
| `/product/tasks/`             | Tasks and follow-ups             |
| `/product/sourcing/`          | Lead sourcing                    |
| `/product/performance/`       | Team performance                 |
| `/product/whatsapp/`          | WhatsApp inbox                   |
| `/product/ai-receptionist/`   | AI receptionist                  |
| `/product/knowledge/`         | Knowledge base                   |
| `/product/calling/`           | Calling and dialer               |
| `/product/ai-calls/`          | AI callbacks                     |
| `/solutions/sales/`           | For sales reps                   |
| `/solutions/managers/`        | For managers                     |
| `/solutions/lead-generation/` | For lead generation teams        |
| `/solutions/owners/`          | For business owners              |
| `/tour/`                      | Product tour (five steps)        |
| `/controls/`                  | Controls                         |
| `/faq/`                       | Questions about Leadbase         |
| `/demo/`                      | Request a demo (honest fallback) |
| `/404.html`                   | Not found                        |

`/demo/confirmed/` is generated only in a release build that uses a verified submission endpoint.

## Structure

| Path                             | Purpose                                                                                          |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/content/site.mjs`           | Single source for routes, menu, copy, FAQs, sample records and publication config.               |
| `src/components/`                | Document, header, footer, exhibit scenes, timeline, table, voice illustration, escaping helpers. |
| `src/pages/`                     | Home, product, nine feature pages, four role pages, tour, controls, FAQ, demo, confirmation.     |
| `styles/site.css`                | Scoped tokens, layout, product surfaces, responsive rules and reduced motion.                    |
| `scripts/site.js`                | Native progressive enhancements: menus, mobile dialog, home step scenes, tour, demo request.     |
| `assets/`                        | Supplied mark, Inter variable Latin WOFF2 + OFL licence, generated 1200×630 social card.         |
| `build.mjs`, `serve.mjs`         | Deterministic static build (with release gate) and loopback preview server.                      |
| `playwright.config.ts`, `tests/` | Dedicated browser tests. They do not use the CRM test setup.                                     |
| `qa/`                            | Screenshot evidence, QA helper scripts, performance measurement, final test log, `QA.md` report. |

## Demo request modes

The site never sends a real enquiry in local preview.

1. **Local preview (default).** Shows “Prepare a demo request here. Nothing is sent from this page.” Collects team size (optional), topic (required) and optional text (600 characters). Builds an editable plain-text summary with **Copy request**. Says “Copied” only after the clipboard call succeeds. No name, email, analytics or storage.
2. **Release with an approved contact email.** Keeps the summary and copy fallback, shows the approved address and **Open email app** with a `mailto:` draft (subject “Leadbase demo request”). Nothing is sent automatically.
3. **Release with a verified endpoint.** Shows the endpoint form (name, work email, team size, topic, message, privacy link) and sends `POST` JSON `{ name, email, teamSize, topic, cover }`. Success is shown only when the response is 2xx with `{ "accepted": true }`. Validation, pending state, duplicate-click guard, timeout (15 s), 429 handling and retry with preserved input are implemented. Mock transport is used in tests only.

Without JavaScript, the tour shows all five scenes in order with anchors, and the demo page explains the limit and links to the tour.

## Release build

```
MARKETING_ORIGIN=https://… \
MARKETING_CONTACT_EMAIL=… \
MARKETING_PRIVACY_URL=https://… \
node marketing/build.mjs --release
```

Optional: `MARKETING_DEMO_ENDPOINT=https://…` switches the demo page to endpoint mode.

Local builds are `noindex,nofollow` with no canonical. `--release` validates the launch inputs together (HTTPS origin distinct from the private CRM host, approved contact email, privacy URL, optional HTTPS endpoint, font + licence present) and stops with a list of every gap when anything is missing or looks like a placeholder. A release build adds per-route absolute canonicals, Open Graph metadata with the shared social card, `sitemap.xml` (19 public pages), `robots.txt` and, in endpoint mode, a neutral `noindex` confirmation route.

The site has not been deployed or published.

## Tests and QA tools

From the repository root:

```
pnpm exec playwright test --config marketing/playwright.config.ts
pnpm exec playwright test --config marketing/playwright.config.ts --project=chromium
node marketing/qa/shots.mjs --matrix
node marketing/qa/perf.mjs
```

The config starts the build and preview server itself (or reuses the running one on port 4173). Browsers used: Chromium, Firefox, WebKit (Playwright 1.65.1). Screenshots go to `marketing/qa/screenshots/` and are not shipped.

See **`qa/QA.md`** for the full QA report and evidence.

## Assets

- `assets/aeterna-mark.png` — resized copy (144×144) of the supplied mark in `frontend/public/brand/aeterna-mark.png`; the original is unchanged.
- `assets/fonts/inter-latin-var.woff2` — Inter variable Latin WOFF2 (v21) from Google Fonts, SIL Open Font License 1.1; licence in `assets/fonts/OFL.txt`.
- `assets/social-card.png` — generated 1200×630 brand card from `qa/social-card.html`.
