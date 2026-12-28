# Leadbase: Master Plan

Leadbase is the internal AI CRM for **Aeterna Tech Labs** (aeternatechlabs.com, Koramangala, Bengaluru). This document is the single source of truth for the whole build. Every decision in it was made and confirmed with the project owner on 27 November 2026. A new chat must read this file completely before doing anything, and must not re-decide anything in it.

"AeternaOne" is a different, unrelated CRM. Never touch it, import from it, or mention it.

---

## 0. How to use this document

1. Each phase in §20 runs in its **own new Claude Code chat**, started with the prompt in §22.
2. At the start of a phase, Claude stops and asks for that phase's inputs, in the listed order. The owner provides them. Claude then builds the whole phase, tests it and reports.
3. When a phase is done, Claude updates the status tracker in §21 and commits the change.
4. If something in this plan turns out to be impossible or wrong, Claude stops, explains why with sources, and waits for the owner's decision before changing the plan.

---

## 1. What we are building

An internal CRM for the company's sales and lead-generation team. It contains:

- **WhatsApp AI receptionist.** Replies to customers in their own language using the approved company knowledge, and hands the conversation to a person when needed.
- **AI voice calls (Sarvam).** Calls people who asked for a callback, and existing clients, then records the outcome in the CRM.
- **Team dialer.** Click-to-call from the CRM. The agent's own mobile rings first, then the customer, who sees the company number. Recording is configurable.
- **Lead pipeline.** Contacts, companies, leads, tasks, notes, a timeline, filters, saved views and reports.
- **Lead sourcing (Apify).** Scraped prospects for manual outreach only.
- **Appointment booking** in Outlook calendars, with Teams links.
- **Automation (n8n).** Schedules and alerts only.

Users are the company's own staff. The CEO and the owner are the first admins.

---

## 2. Settled decisions

| Area | Decision |
|---|---|
| Repo | pnpm + Turborepo monorepo in `c:\Workspace\LEADBASE-PROJECT\leadbase` |
| Backend | Node.js 24 LTS, Express 5, TypeScript (strict), Prisma, Zod |
| Database | PostgreSQL 17. Locally: installed directly on Windows (EDB installer). Production: Docker on the server. Not MongoDB, not Supabase. |
| Jobs | pg-boss (job queue inside PostgreSQL). No Redis. |
| CRM frontend | Next.js 16 (App Router, `output: "export"` static build), React 19, Tailwind CSS 4, shadcn/ui on Radix, TanStack Query, TanStack Table, Lucide icons |
| CRM hosting | Cloudflare Workers static assets (free) at `leadbase.aeternatechlabs.com` |
| API hosting | New dedicated AWS Lightsail instance, named `aeterna-prod-server` in Lightsail (Lightsail cannot rename instances) with hostname `leadbase-backend` (owner decision, 1 Dec 2026): Mumbai Zone A, Ubuntu 24.04 LTS, $24 plan (4 GB RAM, 2 vCPU, 80 GB SSD), static IP `13.234.2.38`. Docker Engine from Docker's apt repository + Compose. It runs Caddy, the API, the worker and PostgreSQL, and n8n from Phase 7. Nothing else runs on it, and it never shares a server with the company's other backends (never touch `aeterna-prod-api-01`). |
| Domains | `leadbase.aeternatechlabs.com` (CRM), `leadbase-api.aeternatechlabs.com` (API and webhooks), `leadbase-n8n.aeternatechlabs.com` (n8n, Phase 7) (owner decision, 30 Nov 2026). All are first-level subdomains, so Cloudflare Universal SSL covers them. `dev-api.aeternatechlabs.com` stays for local work only. DNS in Cloudflare, proxied. TLS between Cloudflare and the server uses a Cloudflare Origin CA certificate with SSL mode "Full (strict)". Ports 80/443 accept only Cloudflare's IP ranges (ufw on the server; Caddy uses host networking so ufw applies to it). |
| Environments | Fully separate (owner decision, 1 Dec 2026). Development: laptop, database `leadbase_dev`, R2 bucket `leadbase-files`, `backend/.env`. Test: `leadbase_test` and CI. Production: the server, database `leadbase`, `/opt/leadbase/.env`, R2 buckets `leadbase-prod-files` and `leadbase-prod-backups`, each with its own scoped token. No development or test data goes to production. |
| File storage | Cloudflare R2, private buckets. Production: `leadbase-prod-backups` (encrypted DB dumps) and `leadbase-prod-files` (WhatsApp media, call recordings, imports). Development: `leadbase-files`. |
| Login | Better Auth. "Sign in with Microsoft" restricted to the company's Microsoft 365 tenant and `@aeternatechlabs.com`. Invite-only, no public sign-up. Microsoft handles passwords and MFA (security defaults on). One break-glass local admin account with password and TOTP, for Microsoft outages only. |
| Email | Microsoft Graph `sendMail` from the shared mailbox `no-reply@aeternatechlabs.com`, scoped to that one mailbox with Exchange "RBAC for Applications". No SMTP. |
| AI chat | Google Gemini `gemini-3.1-flash-lite`, paid tier only (free-tier data is used by Google). Model name is a setting (`GEMINI_MODEL`). |
| WhatsApp | Meta WhatsApp Cloud API directly, no reseller. Development and testing use Meta's free test number. Production uses a new number, business verification and a payment method (Phase 9). |
| AI voice | Sarvam Voice Agents, pay as you go (₹3.50/min + ₹0.20 per 30 s pulse telephony), on the number already rented from Sarvam (11/79/80 series). |
| Team dialer | The company's own Vobiz account (Sarvam's underlying carrier): click-to-call bridge, server-side recording with start/stop, HMAC-signed callbacks. No separate dialer software and no per-agent licence. |
| Lead sourcing | Apify, Google Maps Scraper (`compass/crawler-google-places`), free plan ($5 usage, about 1,250 places a month), then Starter ($19) when needed. Built so a second actor can be added later. Saved searches run now or on a schedule in the worker (pg-boss); prospects are distributed to human lead-generation agents by business line and called by them only (owner decision, 1 Dec 2026, §11.5) |
| Business lines | "Tech Labs services" and "Aeterna Overseas" (study abroad; renamed from "Study abroad (UniCompass)" by the owner on 1 Dec 2026, because UniCompass is only one of the study-abroad websites), each with its own pipeline stages, managed by admins in Settings. A required field on saved searches, prospects and leads; each agent is assigned one or more lines (owner decision, 1 Dec 2026) |
| Vobiz on production | Kept for now, nothing bought (owner decision, 2 Dec 2026). The account is still the free trial: 3 concurrent calls, 1 CPS, a shared trial number (read from the Vobiz API on 2 Dec 2026). Extra concurrency is ₹499 per channel per month, flat, in blocks of 10 (Vobiz pricing preview for this account), and each team call uses 2 channels (agent leg and prospect leg). Vobiz keys stay in `backend/.env` only until the provider decision below is carried out. |
| Team calls provider, later | Plivo replaces Vobiz for team calls once its KYC is approved (owner decision, 2 Dec 2026): India data region organisation (cannot be changed later), KYC with one sealed and signed GST certificate, certificate of incorporation or Udyam certificate, an 080 number for testing, ₹0.38/min per leg in 30-second pulses, ₹200/month per number, free recording kept 90 days, 50 concurrent calls and 2 CPS included on the Professional plan. 140-series numbers come through Tata Tele's DLT platform for entities registered in Mumbai or Karnataka, with their own concurrency allocation set by Plivo (ask for 2 per agent calling at once). The switch is about half a day: the Vobiz client, the signed-callback check and the few Vobiz-specific values in the dialer. Not part of Phase 8A.1. |
| AI calls provider | Stays on Sarvam on its own rented line (owner decision, 2 Dec 2026); Plivo does not replace it. Development only until Phase 9. |
| Booking | Microsoft Graph calendar API (Outlook), not the Bookings API |
| Automation | n8n Community, self-hosted, version 2.13 or later (2.13 is the first version where its MCP server can build workflows). Schedules and alerts only, no business rules. Workflows exported as JSON to `n8n/workflows/`. |
| Design | Light theme only (tokens allow a dark theme later). Fonts: Inter (all text, optical sizing on) and JetBrains Mono (phone numbers and IDs). Teal primary on warm neutrals (§9). |
| Languages | CRM interface in English. AI replies in the customer's language among Sarvam's 12: English, Hindi, Kannada, Tamil, Telugu, Bengali, Marathi, Gujarati, Malayalam, Punjabi, Odia, Assamese. WhatsApp templates in English, Hindi, Kannada, Tamil and Telugu (Tamil and Telugu added by the owner on 29 Nov 2026; Bengaluru Census 2011 mother tongues: Kannada 42%, Tamil 16%, Telugu 14%, Hindi 5%). |
| Hours | Support/business: Monday–Sunday 09:30–22:00 IST. Outbound calls (AI and team): Monday–Saturday 10:00–19:00 IST. Both are settings. |
| Naming | Repo `leadbase`, with top-level folders `frontend/` (CRM, the existing Next.js folder kept in place) and `backend/` (API). No `apps/` folder. Deployed names: Cloudflare Worker `leadbase-frontend` (in `frontend/wrangler.jsonc`), Lightsail instance `aeterna-prod-server` (hostname `leadbase-backend`), Docker containers `leadbase-api`, `leadbase-worker`, `leadbase-postgres`, `leadbase-n8n`, `leadbase-caddy`. CI jobs "Deploy frontend (Cloudflare)" and "Deploy backend (Lightsail)". |
| Git | `main` protected. One branch and one PR per phase. Small Conventional Commits. The owner pushes and squash-merges. No AI attribution in commits (§17). |

---

## 3. Compliance rules (built into the system)

These rules are enforced in code, not left to the team. The owner's lawyer reviews them before real customers go live (Phase 9).

### 3.1 Telecom (TRAI TCCCPR: February 2025 and September 2026 amendments)
- Promotional or sales calls to people who have not consented must come from a **140-series** number through a DLT-registered sender. Penalty: complaints from 5 different people within 10 days bar all of the company's telecom resources for 15 days. A second violation disconnects them for 1 year and blacklists the company.
- **Relationship bases (TCCCPR §2(bb), as amended 18 Sep 2026).** Every call or message to a customer needs a valid basis. Each consent stores its basis, the time the basis started and its expiry.

  | Basis | Starts | Lasts | Source |
  |---|---|---|---|
  | Enquiry | The latest written or digital enquiry | 7 days | §2(bb)(ii) |
  | Application | The lead reaches "Proposal sent" | 3 months | §2(bb)(iii); TRAI Direction 27 Nov 2026, Annexure-II (d) |
  | Existing relationship | The contact is an existing client, or a lead is Won | No fixed expiry, until the customer says stop | §2(bb)(i) |

  The durations and the stage-to-basis mapping are admin settings, pending the Phase 9 lawyer, so the lawyer's answer changes settings, not code. A stop request on any channel ends every basis (§3.2).
- **Renewal.** Only a written or digital message from the customer renews an enquiry basis. Verbal agreement on a call never does. Each consent stores the event that started or last renewed it.
  - An inbound WhatsApp message or an email from the customer extends only the enquiry consents they already have. It never adds a channel they didn't choose.
  - A new website form is a new choice. It creates consents for the channel chosen and renews their existing enquiry consents.
  - An inbound WhatsApp message always opens the 24-hour WhatsApp reply window (§3.3), whatever its effect on consent.
- **Consent Register readiness.** Every enquiry choice is stored with its exact wording, wording version, time and source, so it can be registered in TRAI's Consent Register later if required.
- **AI calls.** Every AI-initiated call is an A2P call (§2(ea)). Under Regulation 4 as amended on 18 Sep 2026, Aeterna must declare its A2P use and the CLI ranges to the originating access provider in advance, and the declaration is recorded on DLT. Undeclared A2P calls are treated as unsolicited commercial communication (UCC). AI calls go only to (a) contacts who chose "Phone call" on an enquiry, while their basis is valid, and (b) existing clients, about their own project. No promotional robocalls.
- **AI calls to real customers stay disabled** (compliance setting "AI calls to real customers", off) until two things are done: the A2P declaration is made and confirmed in writing by Vobiz/Sarvam, and the Phase 9 lawyer and telco check answers whether enquiry consents must be registered in TRAI's Consent Register (§2(y) counts consent captured outside the register as explicit only once registered). Until then AI calls go only to test numbers listed in Settings.
- **Team calls.** Human service calls to existing clients about their own project need no explicit consent (§2(bh)(i)). Any promotional content makes it a promotional call (§2(av)), which needs a 140-series number. Enquiry follow-ups need a valid basis. The dialer enforces bases from Phase 5.
- **Team calls to real customers stay disabled** (compliance setting "Team calls to real customers", off, next to the AI-calls switch) until Vobiz confirms in writing which of its number series may be used for enquiry follow-ups and existing-client calls. Until then team calls go only to test numbers listed in Settings. WhatsApp is not affected.
- **Prospect calls (owner decision, 1 Dec 2026).** Human calls by an agent to an Apify prospect, through the Phase 5 dialer. Compliance setting "Prospect calls", off by default, next to the two existing switches and separate from "Team calls to real customers". An admin can turn it on only when the 140-series caller ID is set. A prospect call skips the consent-basis check and needs instead: the switch on, the 140-series caller ID, the number not suppressed, the overlap of the configured outbound hours and staff shift, the attempt limit and the agent's permission. Listed test numbers can always be called. The caller ID is always the 140-series number from Settings, never the ordinary Vobiz number; it must start with `+91140` and be owned by the Vobiz account. Vobiz hangup causes are recorded and DND-blocked calls are marked "DND blocked". No email, WhatsApp or AI calls go to prospects.
- **Manual prospect calls (owner decision, 2 Dec 2026).** Management has decided the lead-generation team also calls prospects from their own phones. Compliance setting "Manual prospect calls", admin-only, off by default, every change audited and recorded as management's decision. While it is off, Manual mode cannot be used for prospects. Calls in Manual mode go out from the agent's own number, so the 140-series and "Prospect calls" checks cannot apply to them; suppression, calling hours, the attempt limit and the owner check still apply. Flagged for the Phase 9 lawyer review.
- **Cold leads** (purchased lists, and Apify prospects outside the "Prospect calls" rule above) stay blocked, and the CRM shows why. A 140-series number does not by itself authorise cold calling: promotional calls also need DND scrubbing or explicit consent. Vobiz 140 numbers need a Tata DLT entity, allow calls 9 AM–9 PM only, have no DND bypass, are outbound only, and carry a 30-channel minimum and a 12-month lock-in. Getting one: Tata DLT principal-entity registration (about 24 working hours), signed LOI, GST, certificate of incorporation, signatory KYC. This is the company's decision (Phase 9 input).
- **1601-series** numbers are not available to Aeterna Tech Labs. IT services is not an eligible sector, and eligible entities also need an annual turnover of ₹500 crore or more in at least one of the last three financial years (TRAI press release 164/2026).
- No more than 2 attempts per number per campaign, at least 24 hours apart. Calls only within the outbound hours.
- **One connected call per phone per day (owner decision, 5 Dec 2026).** A business that is a prospect in several lines gets at most one connected prospect call per IST day across lines, in Manual and Automatic. A call is blocked with "Called today for <line> by <name>" when another line's prospect with the same number had a connected call today; calls in the same line are allowed and listed test numbers are exempt (§11.5 step 13).
- Listed test numbers (the team's own phones) are exempt from the outbound hours, so test calls can be made on any day (owner decision, 29 Nov 2026). Real customers stay limited to the outbound hours, and every other check still applies to test numbers.

### 3.2 Privacy (DPDP Act 2023, main obligations from 13 May 2027)
- Every consent is stored with its channel, purpose, exact wording, wording version, source and time.
- Withdrawing consent is as easy as giving it. STOP on WhatsApp, "stop calling" on a call, or the CRM button suppresses the contact on every channel at once.
- Data requests are supported: access/export and erasure, logged in a data-request log.
- Personal-data breaches are logged. Application logs are kept for 1 year. No secrets or OTPs are ever logged.
- Scraped (Apify) prospects are for manual human outreach only. They never receive automated WhatsApp messages or AI calls. Reasons: Google's terms forbid scraping, and the DPDP "publicly available data" exemption (section 3(c)(ii)) has an unsettled scope.

### 3.3 WhatsApp (Meta)
- Business-initiated messages only go to contacts with WhatsApp opt-in.
- Outside the 24-hour customer service window, only approved templates can be sent. The CRM enforces this.
- The AI says it is an AI assistant and always offers a route to a person.
- WhatsApp data is never used to train AI models.

### 3.4 Call recording
- A business may record calls it is a party to. When recording starts, the customer hears a notice (text set per language in Settings): *"This call is recorded for quality and our records."*
- Only permitted roles can listen. Every playback and download is written to the audit log.
- Recordings are deleted automatically after the retention period (default 90 days) unless marked Keep.
- Customers who object are marked "Do not record", which overrides every other rule.

### 3.5 Website privacy policy
The current policy at aeternatechlabs.com/privacy only covers replying to quote-form enquiries. In Phase 9 Claude drafts an updated policy that names Meta, Google, Sarvam, Vobiz and Microsoft as processors and covers WhatsApp AI, AI calls and recording.

Phase 2 changes the quote form:
1. A required choice, **"How should we reply?"**: Phone call / WhatsApp / Email, as radio buttons with none pre-selected, so exactly one is chosen (owner decision, 11 Dec 2026: one channel gives one owner and one conversation; the customer can still call, message or email us, and a written request on another channel is recorded as a new consent by the owner). A phone number is required for Phone call and WhatsApp.
2. This notice under it, as plain text, not a checkbox: *"Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time. [Privacy policy]"*
3. An optional, unticked checkbox: *"Also email me occasional news about Aeterna Tech Labs services. I can unsubscribe at any time."* (wording of 11 Dec 2026; it names the one channel it covers, as DPDP s.6 requires consent to be specific). Marketing goes by email only, never on WhatsApp or by phone. No marketing email is sent until a mailing tool puts an unsubscribe link in every email and records each unsubscribe in Leadbase by withdrawing the promotional consent.
4. A "Chat on WhatsApp" `wa.me` button. It reads `NEXT_PUBLIC_WHATSAPP_NUMBER` and stays hidden until that is set (Phase 9, with the production number).

What each choice allows:

| Choice | Allows | Consent stored |
|---|---|---|
| Phone call | Team call and AI callback about this enquiry, while the relationship basis is valid (§3.1) | `call` and `ai_call`, purpose `enquiry`, basis `enquiry` |
| WhatsApp | WhatsApp opt-in for this enquiry | `whatsapp`, purpose `enquiry` |
| Email | Email reply only | `email`, purpose `enquiry` |
| Updates box ticked | Promotional email | `email`, purpose `promotional`, until withdrawn |

Each consent row stores the exact notice and label wording, the wording version, the time and the source.

---

## 4. System architecture

```
                 ┌────────────────────────── Cloudflare ───────────────────────────┐
Staff browser ─► │ leadbase.aeternatechlabs.com  (static Next.js CRM, Workers assets)│
                 │ DNS · proxy · Origin CA TLS · R2 (leadbase-prod-backups, -files)  │
                 └───────────────┬──────────────────────────────────────────────────┘
                                 │ HTTPS, cookie session (credentials: include)
                 ┌───────────────▼──── leadbase-api.aeternatechlabs.com (Docker) ──────┐
Meta ──────────► │ Caddy ─► api (Express)                                          │
Sarvam ────────► │          ├─ /webhooks/*  verify → store raw → 200 → enqueue       │
Vobiz ─────────► │          ├─ /api/*       business rules, consent, permissions     │
Website form ──► │          ├─ /api/events  SSE live updates                         │
                 │          └─ worker (pg-boss jobs: AI replies, downloads, sends)   │
                 │ postgres:17  (single source of truth)                             │
                 │ n8n  (leadbase-n8n.…, Phase 7, schedules + alerts, admins only)   │
                 └───────────────┬──────────────────────────────────────────────────┘
                                 │ outbound HTTPS
         Gemini · Meta Graph · Sarvam · Vobiz · Microsoft Graph · Apify · R2
```

### 4.1 Rules that hold everywhere
1. **Business rules live only in the API.** The CRM and n8n call the API.
2. **Webhook pipeline:** verify the signature or token → insert into `webhook_events` (raw payload, provider, unique event key) → reply 200 → process in a pg-boss job. A duplicate event key is ignored, so retried events don't repeat actions.
3. **Before any outbound message or call:** check the suppression list, consent, hours and attempt limits.
4. **Audit:** every write by a person, and every sensitive read (recording playback, export), creates an `audit_log` row.
5. **If n8n is down,** inbound WhatsApp, the dialer and the CRM keep working.
6. **Cost caps:** each paid provider has a daily cap in Settings, tracked in `budget_ledger`. At 80% admins get an alert. At 100% that provider's automated actions stop, the alert repeats, and human-initiated actions continue.

### 4.2 Sessions across subdomains
The API at `leadbase-api.` sets a host-only `__Host-` session cookie (Secure, HttpOnly, SameSite=Lax, Path=/). `leadbase.` and `leadbase-api.` are the same site (`aeternatechlabs.com`), so the CRM's `fetch` with `credentials: "include"` sends the cookie. CORS allows only `https://leadbase.aeternatechlabs.com` (and `http://localhost:3000` in development). State-changing requests also need a CSRF token header.

### 4.3 Webhook endpoints

| Endpoint | Caller | Verification |
|---|---|---|
| `GET/POST /webhooks/meta` | Meta | Verify token on GET. `X-Hub-Signature-256` HMAC with the app secret on POST. |
| `POST /webhooks/vobiz/{answer,hangup,recording,status}` | Vobiz | `X-Vobiz-Signature` (V1, covers parameters) and `X-Vobiz-Signature-V3` + nonce. Seen nonces cached for 5 minutes. Constant-time compare. |
| `POST /webhooks/sarvam/{token}/on-start` and `/on-end` | Sarvam | Secret token in the path, plus the call/interaction ID checked against our records |
| `POST /webhooks/website-form` | Company website | HMAC-SHA256 of timestamp + body with `WEBSITE_FORM_SECRET`. Rejected if older than 5 minutes. |
| `POST /internal/jobs/{name}` | n8n | Bearer `N8N_INTERNAL_TOKEN`. Rejected unless the request comes through the internal Docker network. |

---

## 5. Tech stack and tooling

- **Runtime:** Node 24 LTS (already installed: v24.14.1). pnpm (latest, installed with `npm install -g pnpm@latest`; Corepack is not used because Node 25+ drops it). Turborepo.
- **Language and checks:** TypeScript strict, ESLint (flat config), Prettier.
- **Tests:** Vitest (unit), Supertest (API integration against a real test database), Playwright (CRM end-to-end), axe-core accessibility checks in Playwright.
- **Server code:** Express 5, Zod for validation and config, pino structured logs, helmet, rate limiting, Better Auth (Prisma adapter, Microsoft provider, admin and two-factor plugins), Prisma Migrate, pg-boss.
- **Provider SDKs:** `@vobiz/sdk` for Vobiz. The official Google Gen AI SDK for Gemini. Plain HTTPS (fetch) for Meta, Sarvam, Apify and Microsoft Graph, unless an official SDK is clearly better. AWS S3 SDK for R2.
- **Web:** Next.js 16 static export, Tailwind 4, shadcn/ui, TanStack Query and Table, `next/font` self-hosted fonts.
- **Next.js 16 rule:** this version has breaking changes. Before writing Next.js code, read the guides in `node_modules/next/dist/docs/` and follow its deprecation notices.
- **CI:** GitHub Actions on every PR: format, lint, typecheck, unit, integration (Postgres 17 service container) and build. No second run on `main` after the merge. Playwright e2e and axe run locally in each phase's done check, not in CI. Merges to `main` deploy (from Phase 6).

---

## 6. Repository structure

```
leadbase/
  CLAUDE.md                 Session rules for Claude Code (auto-loaded)
  docs/
    MASTER-PLAN.md          This file
    runbooks/               deploy, rollback, restore, rotate-secrets, incident
  pnpm-workspace.yaml       packages: frontend, backend, packages/*
  frontend/                 Next.js CRM (the existing folder, kept in place)
    src/app/                routes: (auth)/login, (app)/home, inbox, leads, contacts,
                            dialer, calls, ai-calls, tasks, campaigns, sourcing,
                            knowledge, reports, settings/*, audit
    src/components/         app components (built on packages/ui)
    src/lib/                api client, auth hooks, permissions, formatting
  backend/
    src/
      config/               env schema (zod), constants
      http/                 app, middleware (auth, csrf, rate limit, errors), routes
      modules/              auth, users, roles, teams, contacts, companies, leads,
                            tasks, notes, consent, suppression, conversations,
                            whatsapp, ai, knowledge, handoffs, calls, dialer,
                            recordings, voice-ai, campaigns, sourcing, bookings,
                            reports, settings, audit, budget, files, notifications
        <module>/           routes.ts, service.ts, repo.ts, schema.ts, *.test.ts
      webhooks/             meta, vobiz, sarvam, website-form
      jobs/                 pg-boss workers and job definitions
      integrations/         gemini, meta, sarvam, vobiz, graph, apify, r2
    .env.example
  packages/
    db/                     prisma/schema.prisma, migrations, seed
    shared/                 zod schemas, permission keys, types shared by frontend + backend
    ui/                     design tokens, Tailwind theme, base components
    config/                 tsconfig, eslint, prettier presets
  n8n/workflows/            exported workflow JSON
  infra/
    Dockerfile              one image for leadbase-api and leadbase-worker
    docker-compose.prod.yml caddy, postgres, api, worker (n8n added in Phase 7)
    Caddyfile
    scripts/                bootstrap-server.sh, backup.sh, restore.sh, deploy.sh
  tests/e2e/                Playwright specs
  .github/workflows/        ci.yml, deploy.yml
```

---

## 7. Data model

All tables have `id` (cuid), `createdAt` and `updatedAt`. Phone numbers are stored in E.164 format. Money is stored in paise or micro-USD integers.

| Area | Tables and key fields |
|---|---|
| Access | `users` (name, email, roleId, teamId, status, onDuty, mobileE164), `roles` (name, system flag), `role_permissions` (permission key, scope own/team/all), `teams`, `invites` (email, roleId, token hash, expiresAt, acceptedAt), Better Auth tables (`session`, `account`, `verification`, `twoFactor`) |
| People | `contacts` (name, email, language, doNotRecord, existingClient, ownerId, source), `contact_phones` (e164, label, primary), `companies`, `tags`, `contact_tags` |
| Pipeline | `leads` (contactId, stage, ownerId, source, serviceInterest (list of service slugs), preferredChannel, valueEstimate, nextActionAt, lostReason), `lead_stage_history`, `notes`, `tasks` (type, dueAt, assigneeId, status, related record) |
| Consent | `consents` (contactId, leadId, channel whatsapp/ai_call/call/email, purpose enquiry/promotional, basis enquiry/application/relationship, basisStartedAt, expiresAt, renewedAt, renewedBy (event), wordingVersion, wordingText, source, sourceRef, grantedAt, withdrawnAt), `consent_wordings` (versioned), `suppressions` (e164 or email, channels, reason, createdById) |
| WhatsApp | `conversations` (contactId, windowExpiresAt, status ai/human/closed, assigneeId), `messages` (direction, type, body, mediaFileId, waMessageId unique, status, sentBy ai/user/system), `templates` (name, language, category, status, body, variables) |
| AI | `knowledge_versions` (content, status draft/approved/live, approvedById), `ai_runs` (model, inputTokens, outputTokens, costMicroUsd, intent, confidence, decision), `handoffs` (conversationId, reason, assigneeId, status, escalatedAt) |
| Calls | `calls` (channel ai/human, direction, callType, agentId, contactId, leadId, numberSeries, providerCallId unique, status, outcome, startedAt, answeredAt, endedAt, durationSec, recordingDecision), `call_recordings` (callId, segment no, fileId, durationSec, keep, deleteAfter), `call_transcripts`, `call_types` (name, recordingRule always/never/agent, defaultOn) |
| Campaigns | `campaigns` (kind whatsapp_template/ai_call, status, settings), `campaign_members` (contactId, status, attempts, lastAttemptAt, rejectionReason), `call_lists` (fileId, rowCount, acceptedCount, rejectedCount) |
| Sourcing | `import_jobs` (provider, query, status, cost), `prospects` (business name, phone, website, address, category, convertedContactId) |
| Booking | `bookings` (contactId, staffUserId, startAt, endAt, graphEventId, teamsUrl, status) |
| Files | `files` (bucket, key, mime, size, sha256, purpose) |
| System | `webhook_events` (provider, eventKey unique, payload json, status, error), `audit_log` (actorId, action, entity, entityId, before, after, ip), `settings` (key, value json), `budget_ledger` (provider, date, amount), `saved_views` (userId, module, filters json, shared), `notifications`, `data_requests` |

---

## 8. Access control

### 8.1 Users
- No public registration. An admin invites a colleague by office email and picks a role. The colleague gets a link (single use, expires in 48 hours) and signs in with Microsoft.
- Only Microsoft accounts from the company tenant with an `@aeternatechlabs.com` address are accepted. The invited email must match the Microsoft account.
- Deactivating a user ends all of their sessions immediately. Users are never hard-deleted. Disabling someone in Microsoft also blocks them.
- The first admins (CEO and owner) are seeded by a server command. At least one admin must always exist.
- Sessions: 12 hours idle, 7 days maximum. Changing roles or sensitive settings requires a recent sign-in.
- Break-glass admin: one local account with a password and TOTP, used only during Microsoft outages. Each use is audited and emails the other admins.

### 8.2 Permissions
Each permission has a scope: **own**, **team** or **all**. Roles are editable in Settings. These are the default roles:

| Permission | Admin | Manager | Lead gen agent | Support agent | Viewer |
|---|---|---|---|---|---|
| leads / contacts read | all | all | own | own | all (read) |
| leads / contacts write, assign | all | all | own (no assign) | own | no |
| inbox read / reply | all | all | own | all | no |
| dialer.use | yes | yes | yes | no | no |
| calls.read | all | all | own | no | no |
| recordings.listen | all | all | own | no | no |
| recordings.download | yes | yes | no | no | no |
| recordings.control (start/stop on "agent decides") | yes | yes | yes | no | no |
| recordings.delete | yes | no | no | no | no |
| campaigns.manage, ai_calls.manage | yes | yes | no | no | no |
| sourcing.manage (create, edit and run saved searches; assign and reassign prospects) | yes | yes | no | no | no |
| sourcing.work (receive prospects and work them; owner decision, 2 Dec 2026: only lead-generation agents receive prospects, admins and managers supervise; the Admin role holds every permission, so the code leaves it out of distribution) | no | no | yes | no | no |
| sourcing.settings (edit the Lead sourcing settings) | yes | no | no | no | no |
| Lead gen team lead (owner decision, 2 Dec 2026): a player-coach role. sourcing.work (limit 10 a day), and sourcing.manage, leads, contacts, calls, recordings and reports with scope team: searches, assigning, pausing and agents' duty, lines and limits for their own team, plus the unassigned pool in their team's lines. Inviting people, the budget, Apify prices, the 140 number and the compliance switches stay with admins. sourcing.manage is a scoped permission: Manager all, Team lead team. | | | | | |
| Call mode (owner decision, 2 Dec 2026): each agent's mode, Manual or Automatic. The admin turns Automatic on and sets the default (sourcing.settings); managers set any agent's mode, team leads the agents in their own team but not their own (sourcing.manage, scoped); agents cannot change their own. Every change is audited. | | | | | |
| knowledge.edit / knowledge.approve | yes / yes | yes / yes | no | no | no |
| templates.manage | yes | yes | no | no | no |
| reports.read | all | team | own | own | all |
| data.export | yes | yes | no | no | no |
| Admin-only: users.manage, roles.manage, integrations.manage, budgets.manage, recording_policy.manage, audit.read, compliance.manage | yes | no | no | no | no |

The n8n web interface has its own login, which only admins have.

---

## 9. Design system

**Theme:** light only. Calm, premium and clean. White space on a 4 px grid. Hairline borders rather than heavy shadows. Corner radius 10 px on cards and 8 px on inputs. Lucide icons. Motion is limited to short transitions of 150–200 ms, and respects `prefers-reduced-motion`.

**Fonts:** all free under the SIL Open Font License, self-hosted with `next/font`, Latin subset only.

| Font | Use |
|---|---|
| Inter (variable, 400 to 700, optical size on) | All text, including page titles, the sign-in screen and empty states. Page titles use weight 600 with tight tracking. Use `font-variant-numeric: tabular-nums` in tables and figures. |
| JetBrains Mono (400/500) | Phone numbers, IDs, payloads |

Fraunces and Plus Jakarta Sans are no longer used.

**Type scale (px):** 12, 13, 14 (body), 16, 18, 20, 24, 30, 36.

**Colour tokens:**

| Token | Value | Use |
|---|---|---|
| `bg` | `#FAFAF7` | App background |
| `surface` | `#FFFFFF` | Cards, panels, tables |
| `subtle` | `#F5F5F0` | Table header, hovered rows, quiet fills |
| `muted` | `#EEEDE8` | Progress tracks, pressed fills |
| `border` | `#E7E5E0` | Dividers and card outlines (decorative only) |
| `border-strong` | `#D6D3CD` | Secondary button outline |
| `border-control` | `#8C8580` | Input, select and checkbox outlines (3.6:1) |
| `text` | `#1C1917` | Main text (about 17:1) |
| `text-muted` | `#57534E` | Labels, timestamps (about 7.3:1) |
| `text-subtle` | `#78716C` | Placeholders and notes (4.8:1; only on white and `bg`) |
| `primary` / `primary-hover` / `primary-tint` / `on-primary` | `#0F766E` / `#115E59` / `#F0FDFA` / `#FFFFFF` | Buttons, links, active items, focus ring |
| `primary-ink` / `primary-soft` | `#134E4A` / `#CCFBF1` | Text on a primary tint; tint rings and focus halo |
| `brand-gold` | `#FBC107` | Logo mark only |
| `success` | `#15803D` | Consented, booked, delivered |
| `warning` | `#B45309` | Pending, window closing, budget at 80% |
| `danger` | `#B91C1C` | Opted out, failed, errors |
| `info` | `#1D4ED8` | AI-handled, notices |

Each status colour also has a pale tint and a `-border` token. Badges are a tint with a hairline ring in the matching border colour. Colours are never the only signal, so status badges also carry an icon or text.

**Page layout:** every page group uses the shared `Card`, `CardHeader`, `CardTitle`, `CardBody`, `FieldsetCard`, `StatCard` and `Detail` from `@leadbase/ui`, so panels, summary figures and label/value pairs look the same on Home, the detail pages, Sourcing and Settings. Cards are white with a 1 px `border` and `shadow-xs`. Tables use a sentence-case header on `subtle` and 52 px rows. Detail labels are sentence case, never uppercase. Only the sidebar group labels use an uppercase overline.

**Accessibility:** WCAG 2.2 AA. Full keyboard use and a visible focus ring. axe-core runs in Playwright on every page. Every list and view has designed loading, empty and error states.

**Layout:** left sidebar navigation, top bar (global search, notifications, user menu). The inbox has three panes: list, thread and contact panel. Keyboard shortcuts: `/` search, `j/k` move through lists, `e` close conversation, `c` call.

---

## 10. CRM modules

| Module | Contents |
|---|---|
| Home | Today's tasks and callbacks, waiting handoffs, calls today, funnel counts, budget usage |
| Inbox | WhatsApp conversations showing AI and human messages together, the 24-hour window indicator, template picker, assignment, handoff banner |
| Leads | Board and table views, stages, owner, next action, duplicate merge |
| Contacts and companies | Profile, phones, consent status per channel, Do-not-record flag, full timeline of messages, calls, notes, tasks, bookings and consent changes |
| Dialer | Click-to-call, a power queue that loads the next lead's details (it never dials; the agent clicks Call for every call, TCCCPR §2(ea)), live call panel, mandatory outcome |
| AI calls | Upload or select a call list, see validation results, run the campaign, see results |
| Calls and recordings | Every AI and human call, filters, player with transcript, keep/delete controls |
| Tasks and calendar | Follow-ups, callbacks, Outlook bookings |
| Campaigns | WhatsApp template sends and AI call campaigns |
| Lead sourcing | Saved searches (Apify), the prospect list, distribution to agents, prospect calls, conversion to lead after "Interested" or "Booked" (§11.5) |
| Team performance | Per-agent sourcing and calling figures, team ranking, today's progress and "Needs attention" (§11.5) |
| Knowledge base | Versioned content with draft → approve → live, and a test console |
| Reports | Funnel, agent performance, call outcomes, AI quality, costs |
| Settings | Users, roles, teams, hours, call types and recording, dialer, AI, WhatsApp, knowledge, integrations, budgets, compliance |
| Audit log | Admins only |

**Lead stages:** each business line has its own stages (owner decision, 1 Dec 2026). Tech Labs services: New → Contacted → Qualified → Discovery booked → Proposal sent → Won / Lost (lost reason required), with two extra states, Nurture and Do not contact. Aeterna Overseas (study abroad): New → Contacted → Counselling booked → Application → Offer → Visa → Enrolled / Lost. Admins manage lines and stages in Settings.

**Lead sources and what they allow:**

| Source | Consent | Allowed |
|---|---|---|
| Website quote form | Required reply choice, plus optional email updates (§3.5); a new form renews existing enquiry consents (§3.1) | Phone call: team call and AI callback while the relationship basis is valid (§3.1). WhatsApp: WhatsApp for this enquiry. Email: email reply only. Updates: promotional email. |
| Inbound WhatsApp | The customer opened the 24-hour window; the message also extends the enquiry consents they already have, never adding a channel (§3.1) | AI and human replies |
| Inbound call to the Vobiz number | The customer called | Team call back |
| Manual entry / CSV import | The entering user must give the consent source | According to that consent |
| Apify | None | Human prospect calls only, under the "Prospect calls" rule (§3.1), from the 140-series number. No email, WhatsApp or AI calls. A converted lead is still called only as a prospect call until a consent basis is recorded |

**Assignment:** round-robin among on-duty agents with the right permission. Managers can reassign one by one or in bulk.

**Duplicates:** detected by normalised E.164 phone or email. The CRM suggests a merge.

**Service interest** is a multi-select field holding the website's 8 services, with the same slugs as the website (`web-development`, `mobile-app-development`, `business-automation`, `crm-solutions`, `lms-development`, `e-commerce`, `it-cloud-services`, `ai-data-solutions`), plus `not-sure`. **Existing client** is a yes/no field on the contact, set automatically when a lead is Won and editable by managers. Source, stage, owner, service interest and existing client are fields, never tags. **Tags** are short labels that can apply together. They start as `priority`, `referral` and `partner`, and admins manage the list in Settings.

---

## 11. Main flows

### 11.1 Website quote form → lead (Phase 2)
1. The website form's Server Action posts to `/webhooks/website-form` (HMAC-signed by the website's server) with name, email, phone, services, message, the reply choice, the updates box, and the wording version of the notice and labels shown.
2. The API creates or matches the contact, creates a lead (source "website") and stores consent records as in §3.5, each with the exact wording, its version, the time, the source and its relationship basis. A repeat enquiry is a new choice: it adds consents for the channel chosen and renews the contact's existing enquiry consents (§3.1).
3. The lead is assigned round-robin, and the assignee is notified.
4. The website keeps sending its existing enquiry and confirmation emails. If the post to the API fails, the enquiry email still goes out, so no lead is lost. The post is enabled only when `LEADBASE_FORM_URL` and `WEBSITE_FORM_SECRET` are set on the website's host.

**Reply flow (owner decision, 11 Dec 2026).** Built on `fix/whatsapp-auto-reply` (18 Dec 2026); the website half is on the website's `feat/leadbase-reply-form`. All three channels (Email, WhatsApp, Phone call) stay visible on the form (owner decision, 18 Dec 2026).
5. **One confirmation, by email, for every form.** It is a receipt of the customer's own enquiry (DPDP s.7(a)), sent from the website with reply-to set to the team mailbox. It names the chosen channel and number: WhatsApp, "We'll message you on WhatsApp at … in a moment. If nothing arrives, reply to this email."; Phone call, "Our team will call you at … within one working day. If that number is wrong, reply to this email."; Email, "Our team will reply to this email address within one working day." No second confirmation is sent on any channel. The chosen channel is for the follow-up only.
6. **WhatsApp chosen.** Leadbase sends `enquiry_whatsapp_reply` automatically, at any hour, as the first reply. Checks: not suppressed, an active `whatsapp` consent, the template approved, the WhatsApp budget not used up, and no automatic reply to this number in the last 24 hours. While the customer's window is open the same text goes as a free message instead. If a check fails, nothing is sent and the owner gets a task. Variables: `customer_name` is the first word of the name with line breaks and repeated spaces removed; `service` is the service's name for one service, and "your project" for several or "Not sure yet". The first template is English, because the form gives no language; the AI then replies in the customer's language (§11.2). If there is no reply, one `enquiry_follow_up` goes 24 hours after the first reply (owner decision, 18 Dec 2026, replacing "after 2 days"), and nothing more. Suppression, the active consent, the template approval and the budget are checked again just before it is sent. Both messages are sent as `system` and keep the conversation in `ai` mode, so the customer's reply gets the AI's answer at once. A website form never lifts a suppression.
7. **Phone call chosen.** The owner calls within one working day inside the outbound hours, at most 2 attempts at least 24 hours apart (§3.1). After the configured number of unanswered calls (Settings → Calls and dialer, default 2), the owner gets one task to send an email.
8. **Email chosen.** The owner replies from the team mailbox within one working day. No calls, no WhatsApp.
9. **Fallbacks come from a person.** A WhatsApp delivery failure (error 131026 in the status webhook), an automatic reply or follow-up that a check blocked or that failed after every queue retry, the configured unanswered-call threshold on a website Phone-call lead, a phone number Leadbase cannot read, or a suppressed contact creates one task for the lead's owner, who emails from the team mailbox. Leadbase's own mail is no-reply, so it never sends these.
10. **A suppressed contact who submits a new form** gets the website's confirmation email, and Leadbase sends nothing automatically. The owner gets a task to confirm by email before lifting the suppression by hand (audited). A form never lifts a suppression by itself, because anyone can type another person's number.

### 11.2 Inbound WhatsApp (Phase 3)
1. The webhook is verified, stored and queued.
2. The job finds or creates the contact and conversation, and sets `windowExpiresAt` to now + 24 h.
3. An opt-out keyword suppresses the contact on every channel, sends a confirmation and stops. Keywords: STOP, UNSUBSCRIBE, बंद करो, रोको, ನಿಲ್ಲಿಸಿ (editable).
4. If the conversation is in human mode, the message goes to the assignee with no AI reply.
5. Otherwise Gemini gets the system rules, the live knowledge version (cached context) and the recent thread. The customer's text is treated as untrusted input. Gemini returns structured JSON: `{reply, points, nextStep, language, intent, confidence, handoff, handoffReason}`. Leadbase lays out the message itself: the short answer, then one list item per line, then one next step, at most about 50 words, so replies are easy to scan on a phone (owner request, 24 Dec 2026).
6. **Handoff** happens if the topic is price, negotiation, a complaint or legal; if the customer asks for a human; if confidence is below the threshold (default 0.7); or if the AI budget is used up. The AI tells the customer that a person will reply. The handoff goes round-robin to on-duty users, and escalates to admins if not picked up in 30 minutes during business hours. Outside hours, the customer is told the team replies from 09:30.
7. Otherwise the reply is sent, `ai_runs` records the cost, and the inbox updates live over SSE.
8. The AI never states prices. It explains that the team sends a written scope and quote after a discovery call.
9. Media (images, documents, voice notes) is downloaded right away to R2, because Meta media links expire.

### 11.3 AI calls (Phase 4)
1. A manager uploads a CSV/XLSX file or selects contacts from a filtered view.
2. Validation rejects a row, with the reason shown, if: the number is invalid; it is suppressed; there is no valid consent (the contact has no `ai_call` consent whose relationship basis is still valid, §3.1); it is a prospect from scraping; it is outside the calling hours; the attempt limit is reached; or AI calls to real customers are still disabled (§3.1) and the number is not a listed test number.
3. Accepted rows are sent as a Sarvam campaign with variables: name, service interest, language, lead ID.
4. The **on-start hook** returns context to Sarvam.
5. **Script:** the agent says it is the Aeterna Tech Labs automated assistant, gives the recording notice and the reason for the call, and checks it is a good time (if not, it takes a callback time). It asks up to four qualifying questions (what they want, business or institution, timeline, existing system). It offers a discovery call and records the preferred time. On price: "our team sends a written scope and quote after the discovery call". On not interested: it asks whether they want no further calls. If the person asks for a human during business hours, it transfers to the staff number; otherwise it offers a callback. It closes with a summary and a WhatsApp confirmation if WhatsApp consent exists. Maximum 5 minutes per call. Written in English, Hindi and Kannada.
6. **Output variables:** outcome (booked, callback, not_interested, wrong_number, opted_out, transferred, voicemail), service_interest, timeline, preferred_time, language, summary.
7. The **on-end hook** updates the call, lead and tasks. A job downloads the WAV recording and transcript through Sarvam's Analytics API to R2. "opted_out" suppresses the contact on every channel.
8. Sarvam records every connected AI call. The Settings switch "Store AI call recordings" controls whether Leadbase downloads, stores and shows those recordings. Transcripts and outcomes are stored either way.

### 11.4 Team dialer and recording (Phase 5)
1. The agent clicks **Call** and picks a call type. The power queue only loads the next lead's details. It never dials automatically, so every call starts with the agent's click, which keeps team calls human-dialled rather than A2P (TCCCPR §2(ea)).
2. The API checks: the number is not suppressed; team calls to real customers are enabled, or the number is a listed test number (§3.1); the contact has a valid relationship basis (§3.1); the right number series is used (cold leads stay blocked); the hours are allowed; the agent has permission for this record. Prospect calls (§3.1, §11.5) use their own checks instead of the relationship basis and always use the 140-series caller ID. In Manual call mode (§11.5 step 11) Leadbase does not place the call: it shows the number and records the outcome.
3. The recording decision, in order:
   1. Contact is "Do not record" → never record.
   2. "Record all calls" is on → record.
   3. Otherwise the call type's rule: Always / Never / Agent decides (with its default).
4. Vobiz calls the agent's mobile. When the agent answers, Vobiz dials the customer, who sees the company caller ID. The `answer_url` XML flow plays the recording notice when recording is on.
5. The live call panel shows the timer, the recording state, Record/Stop (only on "Agent decides" call types, and only with `recordings.control`), notes and lead details. Each start/stop creates a separate segment through the Vobiz Record API.
6. Signed callbacks (hangup, recording) are verified. The audio is downloaded to R2 and the call is saved to the timeline.
7. The agent must choose an outcome before the next call: Interested, Not interested, Callback (creates a task), Booked, No answer, Busy, Wrong number, Do not contact (suppresses the contact).
8. **Inbound calls** to the Vobiz number ring on-duty agents (simultaneously or in order, as a setting). They are recorded under the "Inbound" call type rule. A missed call creates a callback task. A call from a prospect's phone is matched to the prospect and rings its owner first (140-series numbers cannot receive calls).
9. Calls dialled directly from a personal phone are never captured (Android has blocked third-party call recording since May 2022). Placing calls through the CRM is a team rule.

**Default call types:**

| Call type | Recording rule |
|---|---|
| Lead call | Always |
| Follow-up | Agent decides, default on |
| Confirmation | Never |
| Client support | Agent decides, default off |
| Inbound | Always |

Admins can add, rename or remove call types.

### 11.5 Lead sourcing (Phase 8A, owner decision 1 Dec 2026)
Human-only: no email, WhatsApp or AI calls to prospects. Everything scheduled runs in the worker on pg-boss.

1. **Saved searches** (`sourcing.manage`): business line, search terms (required) and Google categories (optional since 4 Dec 2026, step 12), a list of areas (default "Bengaluru, India"), website all / with / without, max places per search term per run, skip closed places, minimum rating, and company-size enrichment (admin switch, off and hidden until the Phase 9 lawyer review; its input is 0 while off). "Run now" and a schedule (off / daily / weekly at a set time; new searches start off). Each run uses the next area and wraps around.
2. **Cost.** Estimate = search terms × max places × (price per 1,000 places + filter price per 1,000 × filters used) ÷ 1,000, shown before every run; Apify charges $1 per 1,000 places for each filter (category, rating, website, skip closed) (owner decision, 1 Dec 2026). Every run starts with Apify's `maxTotalChargeUsd` set to the per-run charge cap and counts against the monthly Apify budget, with in-app alerts at 80% and 100%. No run starts once the budget is reached. Apify refuses a cap below $0.50 for this actor (`minimalMaxTotalChargeUsd`), so the per-run cap setting cannot go lower. Google categories must be Google's own names (the actor's list of 4,036, checked when a search is saved).
3. **Run flow.** The run starts through the Apify API with an ad-hoc webhook to `{API_URL}/webhooks/apify/{APIFY_WEBHOOK_SECRET}`. The body is never trusted: the worker fetches the run and its dataset from the Apify API with `APIFY_TOKEN`. Phones are normalised to E.164, closed places dropped, and places de-duplicated on Google place ID, E.164 phone and website domain against prospects and contacts. A place matching a contact is skipped and counted as "existing contact". A suppressed phone is stored closed as "Do not contact". Each new place is stored as a prospect, linked to its search and run.
4. **Prospect list.** All §12 list features. Places with no phone are skipped at import and listed on the run's review page (owner decision, 11 Dec 2026). Filters: has website, rating, review count, category, area or pincode, business line, search, import date, owner, status.
5. **Distribution** after each import and at the daily distribution time. Each lead-generation agent (a role with `sourcing.work`, never Admin; admins and managers supervise, owner decision 2 Dec 2026), on duty and not paused, is topped up to their daily limit with prospects from their lines; untouched prospects (assigned, no outcome) count toward it. Recycled prospects go first, never to their previous owner; new ones then go round-robin. Outcomes: Callback (task) and Interested stay with the agent as follow-ups; No answer and Busy stay for a retry and close as "Unreachable" after the set number of unanswered attempts; Not interested, Wrong number and Do not contact close for good (Do not contact also suppresses the phone). Follow-ups and retries don't count toward the limit. A prospect with no activity for the set number of days returns to the pool. "Get more" lets an agent with no untouched prospects pull extra up to a daily maximum. Managers assign, bulk reassign and pause sourcing for a person.
6. **Convert to lead** only after "Interested" or "Booked": a contact and a lead in the same line, owned by the same agent, source "Apify prospect", with no consent basis (called only as a prospect call until one is recorded).
7. **Calling** uses the Phase 5 dialer, recording rules, mandatory outcomes and power queue ("My prospects"), under the "Prospect calls" rule (§3.1). Until the switch is on, the Call button is blocked and shows the reason.
8. **Team performance** (admin all, manager team, agent own): per agent, for a date range and line, assigned, worked, carried over, lost to recycling, closed by reason, interested, callbacks, unreachable, converted, calls made, connected, no answer, busy, DND blocked, talk time (total and average), recorded calls, call outcomes, average time from assignment to first call. Team view: sortable ranking, today's progress ("12 of 20 worked") and "Needs attention" (no activity by the set time, prospects older than the set age with no outcome, prospects lost to recycling this week), each with an in-app alert to the manager. Every number links to its list, with bulk reassign.
9. **Automatic refill (owner decision, 2 Dec 2026).** It replaces the per-search Off/Daily/Weekly schedule. At the refill time (07:00 IST) on working days (the outbound days, not holidays), and only while "Prospect calls" or "Manual prospect calls" is on (owner decision, 2 Dec 2026: Manual calling needs no 140-series number, so the refill runs for it too), each business line's pool is topped up to the set days of supply (2) for the team: every lead-generation agent and team lead with the line who is not paused, on duty or not, an agent with two lines counting half toward each. Only pool prospects with a phone count. A line with a run in progress waits for it; each run is sized so its estimate fits under the per-run cap; each area of a search marked "Use for automatic refill" is searched again only after the cooldown (90 days), and an area whose run stopped at the cap is searched again. Admins and team leads get an in-app alert when a line has no area left or the budget is used up. Turning on "Prospect calls" or "Manual prospect calls" runs the refill at once, and coming on duty tops the agent up at once (09:30 is a catch-up).
10. **Decisions of 2 Dec 2026.** Only lead-generation agents and team leads receive prospects; admins and managers supervise. Agents with no line get the default line, "Aeterna Overseas" (a setting); website, WhatsApp and inbound-call leads stay on Tech Labs services. "On duty" is the daily availability switch. A DND-blocked call closes the prospect as "DND blocked", never recycled. Recycling skips prospects with a callback booked later. The queue order is due callbacks, untouched, retries, then other follow-ups. A lead converted from a prospect is called as a prospect call until a consent basis is recorded. A prospect calling in rings its owner first only while on duty; a missed one creates the owner's callback task. Deactivating someone, or moving them to a role without prospects, returns their open prospects to the pool; removing a line from an agent returns their untouched prospects in it. "Skip closed places" is off by default, because the import drops closed places for free. Lead screens use each line's own stages, and "Booked" moves a lead to its line's booked stage.
11. **Call modes, Phase 8A.1 (owner decision, 2 Dec 2026).** Each agent works prospects in one of two modes.
    - **Manual.** The Call button shows the prospect's number: on a phone it opens the dialer (`tel:`), on a laptop it shows the number with a Copy button. The agent calls from their own phone, then picks the outcome and taps Save. The outcome moves the prospect on exactly as a dialer call does (follow-up, callback task, retry, Unreachable, closing, Do not contact with suppression, Convert after Interested or Booked). Each saved outcome creates a call entry marked "Manual, not recorded" (channel human, outbound, the agent, the prospect, the outcome, no talk time, no recording). No answer and Busy entries count toward the attempt limit; any other outcome counts as connected. Calls and recordings lists show the label; Team performance counts these calls and outcomes, with no talk time.
    - **Automatic.** The existing Phase 5 dialer: the provider rings the agent's mobile, then the prospect, with recording under the call-type rules. Real prospects still need the 140-series caller ID and "Prospect calls" on (§3.1).
    - **Controls.** See §8. The default comes from Settings → Lead sourcing; a per-agent mode set by a manager or team lead overrides it.
    - **Lock.** Automatic can be chosen only when a calling provider is connected on the server (its keys and the webhook base URL set); otherwise it is greyed out with the reason "Automatic calling isn't set up on this server". On production today that is the case, so every agent is in Manual.
    - **Fallback.** Admin setting "Allow manual calls when automatic calling is unavailable", on by default: when the provider is not configured or a call cannot be placed, an Automatic agent can use Manual for that call.
    - **Checks in both modes.** The number is not suppressed, the time is within the prospect calling hours (the overlap of the configured outbound hours and staff shift), the attempt limit holds, and only the prospect's owner can call or save an outcome. Manual for prospects also needs "Manual prospect calls" on (§3.1). Vobiz 140-series calls additionally enforce the provider's published 09:00–21:00 IST window, with a separate reason shown when it blocks a call.
    - **Scope.** Prospects and leads converted from prospects. Ordinary leads keep the existing dialer.
    - **Not in 8A.1.** Plivo, the 140-series number, and changing Sarvam.
12. **Sourcing and calling flow (owner decisions, 4 Dec 2026).** These override the steps above where they differ.
    - **Searches.** Google categories are optional, picked from Google's own list (4,036 names) with suggestions from the search terms; nothing is added on its own, because a category is a paid filter that drops places filed under a synonym. "Places to search for, per run" is one number split evenly across the terms (`totalPlaces`; `maxPlaces` stays per term). The Run dialog shows places asked for, the estimate, the cap and how many places it pays for, Apify's real usage this billing cycle, caps held by runs in progress, what is left, the past share of places that became callable prospects, and a warning when the area was searched recently.
    - **Review.** A "Run now" waits for review on its results page: every place with what the import did (new, duplicate with what it matched and who owns it, existing contact, closed, failed the website filter). Release to the pool, Assign to one person, or Discard. Apify charges while it searches, so discarding saves nothing; discarded places are kept and never imported again. The automatic refill skips the review.
    - **Import.** Duplicates are checked within the run's business line, so a place can be a prospect for two lines; the prospect page shows "Also a prospect in …". Do not contact and the attempt limit still cover every line. A "without website" (or "with website") search drops places that fail it at import. Each phone is stored with its type (mobile, landline, toll-free) and the list filters on it.
    - **Budget.** The budget check uses Apify's real usage (`GET /v2/users/me/limits`) plus caps held by runs in progress, with Leadbase's own ledger as the floor and the fallback when Apify cannot be reached. Each run's charge is read again a few minutes after it finishes.
    - **Outcomes.** Interested (with a next step: Call back, Send info or Meeting, and a date), Not interested (with a reason from the line's list, editable by admins; defaults: Not required, Company too small, Uses another product, Price, Other), Callback (presets: Later today, Tomorrow, In 2 days, Next week, or a time), Send info (WhatsApp or Email, prospects only), Booked, No answer, Busy, Wrong number, Do not contact. Every outcome except No answer and Busy closes the prospect's open tasks and, when it keeps the prospect, opens one task with the next step, so a prospect has at most one next step. An unanswered call on a follow-up keeps it a follow-up.
    - **Send info.** The agent sends it from their own WhatsApp or email and marks the task done; Leadbase sends nothing to prospects (§3.1, §3.2). Marking it done books a call back 2 days later. Flagged for the Phase 9 lawyer review with Manual prospect calls.
    - **Follow-ups.** A prospect with an open task is never recycled, even when the task is overdue; next steps overdue since before today show in Needs attention. A prospect's call back or meeting is finished by saving the call's outcome, not by ticking it in Tasks.
    - **Manual calls.** Tapping Call records the attempt (status "manual_pending", hidden from call lists and counts). The outcome is saved on that attempt within 2 hours; the checks use the tap time, a second save returns the first, and another prospect cannot be started until it is saved or marked "Didn't call". Unsaved attempts expire after 2 hours. A tab opened before this change still saves without an attempt, checked at the save. Talk time shows "Not tracked" for Manual calls.
    - **Queue.** Prospects → Start calling opens the Dialer's prospect queue: due and overdue next steps first (oldest first), then untouched, retries and follow-ups with no task; next steps due later wait in Tasks. Save & next moves on; the call widget resets for each prospect, so an outcome never lands on the next one. It never dials.
    - **People.** An invite can carry business lines. Deactivating someone, or moving them to a role without prospects, returns untouched prospects and retries to the pool and hands follow-ups and their tasks to the person chosen, else their team lead, else the pool. Rebalance (Settings → Lead sourcing → Agents) moves untouched prospects in the person's lines from others, up to their daily limit, leaving each donor at least half. Someone with several lines sees one list with a tab per line. Business lines are what a person sells; the team only decides which team lead manages them. PagarBook is added as a business line when the team sources leads for it.
    - **Calls through the dialer.** A dialer call to an open prospect uses the same outcome form, with next steps and reasons. Role changes that stop someone working prospects hand over follow-ups to the person chosen, as on deactivation. Prospects imported before phone types existed get theirs from the worker, a batch each minute.
    - **Team performance.** New assigned, Worked, Interested, Callbacks, Closed, Unreachable and Converted count each prospect once and link to exactly those prospects for the same dates and business line; Carried over links to the open prospects assigned before the dates; Calls, Connected, No answer, Busy and Recorded link to the same outbound prospect calls. Calls counts every attempt. Ranked by Interested by default. Admins filter by team. Needs attention shows only when something needs attention, counts "no activity" only for agents who had prospects to call, and links to exactly what it counts.
13. **Business lines, queues and phone rules (owner decisions, 5 Dec 2026).** These override the steps above where they differ.
    - **Website rule per line.** Each business line has a website rule: any, without or with, edited by admins in Settings → Business lines. The migration sets "Tech Labs services" to without and every other line to any. A prospect has its own website when its domain is set. The rule is part of the database query in distribution, Get more, the refill pool count and Rebalance. A new saved search starts with its website option set to the line's rule. In the prospect list, picking a line sets the Website filter to the line's rule, and the user can change it. Managers can still assign or split prospects that don't match. Prospects agents already hold are not moved.
    - **Shared hosts.** A website on facebook.com, m.facebook.com, instagram.com, wa.me, api.whatsapp.com, linktr.ee, justdial.com, sites.google.com, g.page or business.site (a list in shared code) gives domain = null: it is not used for duplicate checks against prospects or contact company websites, and counts as no own website, also for a search's website filter at import. The website text is kept. A migration backfills existing prospects.
    - **Refill** counts only pool prospects with a phone that match the line's website rule.
    - **Change business line** (bulk action on the prospect list, `sourcing.manage`). A team lead moves only prospects in their scope, and only to lines their team works. Up to 500 per action, under the distribution lock. Keep in the pool, assign to one person, or split round-robin. Skipped and reported: closed, converted, waiting for review, discarded, already in the target line, in a call now (an open Manual attempt or a live call), or a duplicate in the target line (the same place ID, phone or domain there at any status, or in an earlier selected prospect). Each moved prospect is reset to the pool (or assigned, with its owner): owner, assigned time, last outcome, closed and lost reasons, qualified time and first call time are cleared; unanswered attempts are kept; open tasks close; a "line changed" event records the from line, the to line and the tasks closed. Prospects with no phone move but stay in the pool. Round-robin members are active, work prospects, have the target line, are not paused and, for a team lead, are in their team; the dialog lists them all ticked, with an on-duty badge, and anyone can be unticked. The split is even, fewest untouched first, ignores daily limits and leaves the distribution turn unchanged. Afterwards distribution runs when kept in the pool, new owners are notified and the action is audited. The summary shows moved, assigned per person, skipped per reason, and how many won't be handed out automatically because of the target line's website rule.
    - **Refer to another line.** From the prospect page or the outcome form, by the owner or a manager or team lead in scope; not for prospects closed as Wrong number, DND blocked or Do not contact. It creates a new prospect in the target line's pool from the same place data, with a "referred from" event; the original keeps its status and gets a "referred to" event. If the place is already a prospect in the target line, that prospect gets a note event and opens instead.
    - **Line check on every assignment.** The person must have the prospect's line in Assign, the review's "Assign to one person", round-robin, Rebalance and hand-over.
    - **Phone-level rules.** Wrong number and DND blocked close every open prospect with that phone in every line, with an event and their tasks closed. At most one connected call per phone per IST day across lines (§3.1): a call is blocked with "Called today for <line> by <name>" when a prospect in another line had a connected call to the number today, in both modes; listed test numbers are exempt and calls in the same line are allowed. Connected means answered, or a Manual outcome other than No answer, Busy or Declined.
    - **Declined** is an outcome for prospects and leads. It behaves like Busy: a retry, counted toward the unanswered-attempt limit, and a follow-up stays a follow-up. Calls get a "declined" status, counted in the dialer's unanswered attempts and shown in the Calls filters and as a Team performance column. The Vobiz dial-result mapping is unchanged (the Plivo switch maps it later).
    - **Convert onto an existing contact.** If a contact already has the prospect's phone, the lead is added to that contact, in the prospect's line, owned by the agent, source "Apify prospect", no consent basis. If that contact already has an open lead in the same line, the prospect is linked to it instead.
    - **Inbound matching.** A call from a prospect's phone matches only prospects that are in the pool, untouched, retry, follow-up or closed: open ones with an owner first, then the most recent activity. The live call panel lists every line the phone is a prospect in.
    - **Moving owners during a call.** Assign, the split, Change line, Rebalance, hand-over and recycling skip prospects with an open Manual attempt or a live call and report them as "In a call now". Deactivating someone on a live call is refused ("Wait until their call ends"); on deactivation their open Manual attempt is cancelled as "Didn't call" does.
    - **Hand-over** (deactivation or role change). Each follow-up goes to the chosen person if they have its line, else to a team lead in the same team who has it, else to the pool. The confirm dialog shows the count for each.
    - **Removing a line** from someone returns their untouched prospects and retries in it to the pool. Their follow-ups stay with them, with a "Not your line any more" badge.
    - **Prospect list tabs** with counts: To call (untouched), Retry, Follow-ups (with a Next step column of type and due date, sorted by due date) and Closed / converted, next to the per-line tabs.
    - **Start calling queue.** Prospects with a due or overdue open task load in their own query first, then the rest fill it. Each row shows its block reason, including the one-call-a-day rule.
    - **Team performance "Pending now":** Untouched, Retry, Next step due (an open task due today or earlier), Next step later and Total, per person. Live, not tied to the date range, following the line and team filters; each number links to exactly those prospects.
    - **Lead call outcomes (engineering decision, 5 Dec 2026, from the owner's callback question).** A lead now moves on its call outcome as a prospect does. Every outcome except No answer, Busy and Declined closes the lead's open callbacks, so a lead has at most one. Not interested moves it to its line's Lost stage with a reason picked from the line's list (§10: a lost lead needs a reason); Wrong number moves it to Lost with "Wrong number"; Do not contact moves it to the line's "Do not contact" stage, else Lost, and suppresses the contact as before. A lead already won or lost is left as it is. Prospects already worked this way (§11.5 step 12).
    - **Team performance layout and counts (engineering decision, 5 Dec 2026, from the owner's report of wrong numbers).** The page has Needs attention, Today, then four tables: Pending now (live), Results and Calls (for the dates), and Why closed. Each table says what its columns mean in the page. Every number opens exactly what it counts, using the same query: Needs attention covers everyone who works prospects in the team (on duty or not) and counts each prospect once; Lost to recycling, DND blocked and Manual calls gained links; Calls links filter by call status, so Declined and DND blocked open their calls; a team lead's Calls list includes their team's prospect calls, which have no contact. Wide tables can be reached by keyboard. The development data (20 prospects, 1 assignment, 0 prospect calls) could not reproduce high numbers, and production was not reachable from this work, so the owner checks production after the merge: any number that still looks wrong now matches the list it opens.
    - **Code paths and their rules.**

      | Path | Rules |
      |---|---|
      | Import (`importPlaces`) | Shared hosts give no domain; the search's website filter uses the own-website test; duplicates within the line on place ID, phone and domain |
      | Review (`reviewRun`) | "Assign to one person" needs someone with the search's line |
      | Distribution (`distribute`) | Line and website rule in the query; round-robin only to people with the line |
      | Get more (`getMore`) | The agent's lines and each line's website rule in the query |
      | Assign (`assign`) | The owner must have each prospect's line; in a call now skipped; website mismatches allowed |
      | Change line (new) | As above |
      | Refer (new) | As above |
      | Rebalance (`rebalance`) | Target's lines and website rule in the query; in a call now skipped |
      | Recycle (`recycle`) | Open tasks keep the prospect; in a call now skipped |
      | Refill (`refill`) | Pool count with a phone and the line's website rule |
      | Hand-over (`handOver`) | Untouched and retries to the pool; follow-ups by line to the chosen person, a team lead with the line, else the pool; in a call now skipped; live call refuses deactivation; open Manual attempt cancelled |
      | Line removal (`updateAgent`) | Untouched and retries in the line to the pool; follow-ups stay, badged |
      | Queue (`prospectQueue`) | Due next steps in their own query first, then the rest; each row's block reason |
      | Pre-call checks (`prospectFacts`, `manualFacts`) | Suppression, switches, hours, attempt limit (No answer, Busy, Declined), one connected call per phone per day across lines |
      | Manual attempts (`startManualProspect`, `saveManualProspect`) | The same checks at the tap; Declined is unanswered |
      | Outcomes (`applyProspectOutcome`, `onHangup`) | Declined like Busy; Wrong number and DND blocked close the phone in every line |
      | Convert (`convert`) | Existing contact with the phone gets the lead, or its open lead in the line is linked |
      | Inbound matching (`answer`) | Pool, untouched, retry, follow-up or closed; open with an owner first, then latest activity; the panel lists every line |

### 11.6 Booking (Phase 8, after 8A)
The CRM reads free/busy for staff who take meetings through Graph `getSchedule`, inside working hours, with buffers. Booking creates an Outlook event on the staff calendar with a Teams link and the customer as attendee, and sends a WhatsApp utility-template confirmation when consent exists. The AI offers times on WhatsApp. On voice calls the AI records a preferred time and a staff member confirms it.

---

## 12. Filters and views (every list)

Every list has: field filters, full-text search, sorting, a column picker, saved views (personal, or shared by an admin), bulk actions (assign, tag, change stage, add to campaign, export), and CSV export (permission-gated and audited). Filter state is part of the URL, so a view can be shared as a link.

**Prospect filters:** has phone (on in every default view, so places with no phone are stored but hidden), phone type (mobile, landline, toll-free; 4 Dec 2026), has website, rating, review count, category, area or pincode, business line, search, import date, owner, status. **Built-in views:** My prospects, Unassigned pool, Follow-ups. **Tabs (5 Dec 2026):** To call (untouched), Retry, Follow-ups (Next step column with type and due date, sorted by due date) and Closed / converted, each with its count, next to the per-line tabs. Picking a business line sets "has website" to that line's website rule (any, without, with), which the user can change (§11.5 step 13).

**Calls and recordings filters:** date range, channel (AI/human), direction, call type, agent, campaign, outcome, lead stage, duration, recorded or not, language, tag, and transcript text search. **Built-in views:** My calls today, Unreviewed lead calls, Failed AI calls, Calls over 5 minutes. **Player:** 1×/1.5×/2× speed, jump to a transcript line, download (permission), mark Keep, delete early (admin).

---

## 13. Settings (admin)

| Section | Contents |
|---|---|
| Users, roles, teams | Invite, assign roles, edit permissions with scope, deactivate, on-duty status |
| Business hours | Support hours, outbound calling hours, holidays |
| Calls and recording | Call types and their rules, Record all calls, recording notice in EN/HI/KN, retention (default 90 days), who can listen and download, "Store AI call recordings" (Sarvam records every connected AI call; the switch controls whether Leadbase stores and shows them, §11.3) |
| Dialer | Agent mobiles, caller ID per number series, maximum attempts, time between attempts, time an agent gets after each call, inbound ring strategy |
| AI | Model, tone, handoff topics, confidence threshold, daily caps |
| WhatsApp | Templates and their approval status, opt-out keywords, out-of-hours reply |
| Knowledge base | Versions, approval, live version |
| Integrations | Status and a "test" button for Meta, Gemini, Sarvam, Vobiz, Microsoft, Apify and R2. Secrets stay in server env and are never shown. |
| Budgets | Daily caps per provider, current spend |
| Compliance | Consent wording versions, suppression list, relationship basis durations (enquiry 7 days, application 3 months) and the stage-to-basis mapping, "AI calls to real customers" (off), "Team calls to real customers" (off) and "Prospect calls" (off, can be turned on only once the 140-series caller ID is set), "Manual prospect calls" (off, admin only, Phase 8A.1) with their test numbers, data-request log, breach log |
| Business lines | Lines and their pipeline stages; each agent's lines |
| Lead sourcing (`sourcing.settings`, audited) | Daily limit per agent (20), per-agent override (none), Get-more daily maximum (20), days before recycling (7), unanswered attempts before close (3), distribution time (09:30 IST), scheduled-search time (07:00 IST), needs-attention time (14:00 IST), needs-attention age (3 days), default max places per run (100), price per 1,000 places ($4), per-run charge cap ($1), monthly Apify budget ($5), 140-series caller ID (empty), company-size enrichment (off); default business line for agents (Aeterna Overseas), team lead daily limit (10), days of prospects to keep ready (2), days before an area is searched again (90); default call mode (Manual), "Allow manual calls when automatic calling is unavailable" (on); each agent's call mode, on-duty status and sourcing pause, also editable by managers (all) and team leads (their team) |

---

## 14. Notifications and n8n

> **Superseded (25 Dec 2026):** n8n is not used. Every scheduled job below runs in the pg-boss worker, as set out in `docs/OUTREACH-BLUEPRINT.md` §6.4 and §9.2. Where this section differs, the blueprint wins.

- **In-app, live over SSE:** handoff assigned, callback due in 15 minutes, lead assigned, booking made, call recording ready.
- **Email from `no-reply@`:** invites, handoff escalation, daily summary, budget 80%/100%, integration failure, backup failure.
- **n8n workflows** (Phase 7). Each calls a `/internal/jobs/*` endpoint:
  - daily summary at 09:00
  - overdue task digest
  - handoff escalation sweep every 5 minutes
  - retention clean-up nightly (WhatsApp media; call recordings are deleted by the worker's nightly pg-boss job from Phase 5, owner decision 29 Nov 2026)
  - budget check hourly
  - integration health check every 15 minutes
  - backup verification each morning
  - Meta template status sync hourly

  An n8n error workflow emails the admins.

---

## 15. Security and operations

- Secrets only in env files: `backend/.env` locally and `/opt/leadbase/.env` on the server, never committed. `.env.example` lists every variable with no values. Claude never asks for secrets in chat and never prints them.
- Server: SSH keys only, no root login, ufw firewall, unattended security upgrades, Docker log rotation, Postgres not exposed publicly.
- HTTP: helmet security headers, strict CORS, CSRF tokens, rate limits on auth and webhooks, request body size limits, Zod validation on every input.
- Server (owner decision, 1 Dec 2026): 2 GB swap file with `vm.swappiness=10`; SSH keys only and no root login (Lightsail's browser terminal keeps working); unattended security upgrades; ufw allows 22, and 80/443 only from Cloudflare's IP ranges; Docker Engine from Docker's official apt repository (not snap). Postgres publishes no host port, and the API is reachable only through Caddy. GitHub Actions uses its own key for a limited `deploy` user that can only run the deploy script.
- Backups: nightly `pg_dump`, encrypted with `age` (the private key is held offline by the owner, not on the server), uploaded to R2 `leadbase-prod-backups`. Kept for 30 daily and 12 monthly copies (R2 lifecycle rules by prefix). A monthly restore test runs into a scratch database; the owner types the private key into a hidden prompt and it is never written to disk.
- Deploys (owner decision, 1 Dec 2026): every merge to `main` deploys automatically, and nothing else does; pushing a phase branch never changes the live site. `deploy.yml` runs after the merge only when the merged PR's CI passed on exactly the merged code (no second CI run on `main`, §5), one deploy at a time. Path filters: `backend/**` or `packages/**` deploy the backend; `frontend/**` or `packages/**` deploy the frontend; docs-only changes deploy nothing. Backend: images built in CI and pushed to GHCR (private), then over SSH as `deploy`: `pg_dump` to `leadbase-prod-backups`, pull, `prisma migrate deploy`, restart, check `/ready`, and roll back to the previous image tag if it fails. Because rollback restores only the image, migrations must stay backward compatible with the previous release. Frontend: `wrangler deploy` of the static build to `leadbase-frontend`. A failed deploy emails the admins from the server.
- Monitoring: `/health` (liveness) and `/ready` (database, queue) endpoints. An external uptime monitor (UptimeRobot free plan, which allows business use since its 26 May 2026 terms) checks `leadbase-api.` and `leadbase.` and emails admins. Alerts also come from n8n and the API.
- Runbooks in `docs/runbooks/`: deploy, rollback, restore, rotate secrets, incident response.

---

## 16. Quality standards (every phase)

- Every feature ships with meaningful tests, scoped to where a bug costs money, breaks the law, loses data or opens a security hole. Not a test file for every source file.
- **Test:**
  - Business rules (unit): consent, suppression, recording decision, permissions with own/team/all scope, handoff, number-series and calling-hours guards, budget caps, the 24-hour WhatsApp window.
  - Security (integration): webhook signature checks, sign-in and invites, permission checks on API routes, CSRF.
  - Integrations (integration): replay recorded provider payloads, duplicate events processed once, provider failures.
  - Main user flows (a few Playwright specs per phase, from the phase done check), plus one axe check per page.
- **Don't test:** simple presentational components, styling or layout, pass-through code, framework or provider behaviour (Next.js, Prisma, Express, SDKs), snapshots. No code-coverage percentage target. Prefer API-level tests over browser tests when both can check the same thing.
- A phase is done only when lint, typecheck, all tests, the build and the phase's done check pass.
- **Demo phases (3–5) speed rules:** unit/integration tests for consent, suppression, webhook signatures, the 24-hour window and handoff (plus the phase's own guards); at most 2 Playwright specs per phase; no mid-phase reviews.
- No `any` without a comment explaining it. No unused code. Errors are typed and every API error returns a consistent shape `{error: {code, message}}`.
- UI: every screen has loading, empty and error states, works by keyboard, and passes axe.

---

## 17. Git workflow

- The owner creates the GitHub repo, adds the remote and pushes. Claude commits locally and never pushes.
- `main` is protected and always deployable. **One branch per phase**, created from `main` and named `phase-<n>-<topic>`, for example `phase-2-core-crm`. Small changes between phases use a single `fix/<topic>` or `docs/<topic>` branch.
- Commits on that branch are small, one logical change each, in Conventional Commits style, lowercase and imperative: `feat(api): add whatsapp webhook signature check`. They make it easy to undo one change without losing the rest.
- **Never add `Co-Authored-By`, "Generated with Claude Code" or any AI attribution** to commits or PRs.
- When the phase is done, Claude says so. The owner pushes the branch, opens **one PR** titled `Phase <n>: <name>`, squash-merges it after CI passes, and deletes the branch. `main` gets one commit per phase.
- CI blocks the merge only on fast, reliable checks (format, lint, typecheck, unit/integration tests, build). Playwright e2e and axe run locally at the end of the phase. A flaky e2e test (fails on working code) is fixed once; if it stays flaky, it is deleted.

---

## 18. Environment variables (`backend/.env.example`)

```
# Core
NODE_ENV=
PORT=4000
APP_URL=                  # https://leadbase.aeternatechlabs.com | http://localhost:3000
API_URL=                  # https://leadbase-api.aeternatechlabs.com | http://localhost:4000
DATABASE_URL=
DATABASE_URL_TEST=
BETTER_AUTH_SECRET=       # generated by Claude locally with a CSPRNG, written straight to .env
# Microsoft 365
MS_TENANT_ID=
MS_CLIENT_ID=
MS_CLIENT_SECRET=
MAIL_SENDER=no-reply@aeternatechlabs.com
ALLOWED_EMAIL_DOMAIN=aeternatechlabs.com
# Development and tests only; production refuses any other values (added in Phase 1)
MS_AUTHORITY=https://login.microsoftonline.com
MAIL_TRANSPORT=graph      # graph | outbox
MAIL_OUTBOX_DIR=.outbox
LOG_LEVEL=info
# Meta WhatsApp
META_APP_SECRET=
META_VERIFY_TOKEN=
META_ACCESS_TOKEN=
META_PHONE_NUMBER_ID=
META_WABA_ID=
META_GRAPH_VERSION=
# Gemini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.1-flash-lite
# Sarvam
SARVAM_API_KEY=
SARVAM_ORG_ID=
SARVAM_WORKSPACE_ID=
SARVAM_APP_ID=
SARVAM_APP_VERSION=       # committed agent version for outbound campaigns
SARVAM_AGENT_NUMBER=      # ordinary caller number in E.164
SARVAM_CONNECTION_ID=     # telephony connection for the ordinary number
SARVAM_WEBHOOK_TOKEN=
SARVAM_WEBHOOK_ID=        # saved signed webhook configuration
SARVAM_WEBHOOK_SECRET=    # signing secret from that configuration
# Vobiz
VOBIZ_AUTH_ID=
VOBIZ_AUTH_TOKEN=
VOBIZ_CALLER_ID=          # ordinary DID
WEBHOOK_BASE_URL=         # public base Vobiz calls back: https://dev-api.aeternatechlabs.com locally, https://leadbase-api.aeternatechlabs.com in production
SARVAM_TTS_API_KEY=       # Sarvam Model API key for the recording notice audio (EN/HI/KN), added in Phase 5
# Apify
APIFY_TOKEN=
APIFY_WEBHOOK_SECRET=     # generated on each server with a CSPRNG; path secret of /webhooks/apify/{secret}
# Cloudflare R2
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_FILES=leadbase-files          # production: leadbase-prod-files
R2_BUCKET_BACKUPS=leadbase-backups      # production only: leadbase-prod-backups, with its own token
BACKUP_AGE_PUBLIC_KEY=
# Website and n8n
WEBSITE_FORM_SECRET=
N8N_INTERNAL_TOKEN=
ALERT_EMAILS=
```

The CRM needs only `NEXT_PUBLIC_API_URL`.

---

## 19. Costs (verified 27 Nov 2026, excluding 18% GST)

| Item | Cost |
|---|---|
| Lightsail `aeterna-prod-server` (`leadbase-backend`) | $24/month |
| Cloudflare (Workers assets, DNS, R2 ≤ 10 GB) | ₹0 |
| n8n Community, GitHub private repo, Microsoft 365 (already paid), UptimeRobot free | ₹0 |
| Gemini 3.1 Flash-Lite | $0.25 / 1M input tokens, $1.50 / 1M output tokens. About $0.0015 per reply. Default cap $1/day. |
| WhatsApp (India) | Messages from users free. Service replies: first 1,000/month free, then ₹0.115. Utility/authentication templates ₹0.115, marketing ₹0.8631. Default cap ₹100/day. |
| Sarvam | ₹3.50/min agent + ₹0.20 per 30 s pulse. Number ₹59 per 30 days (keep at least ₹500 credit or the number is released). Unanswered calls are free. Default cap ₹500/day. |
| Vobiz | Pay as you go, India rates by quote (Phase 5 input). Recording about $0.0012/min, storage free. |
| Apify | Free ($5/month) → Starter $19/month |

---

## 20. Phases

> **Outreach phases (25 Dec 2026):** sourcing, assignment, calling numbers, AI calls, cold email, WhatsApp, website enquiries and scheduled jobs are built in phases O1–O6 of `docs/OUTREACH-BLUEPRINT.md` §10, which come before Phase 8 (Outlook booking) and Phase 9 (go-live). Phase 7 (n8n) is cancelled.

**Demo plan (decided 28 Nov 2026).** Phases 3–5 build a complete working demo for Monday 30 November 2026, running locally. Production deployment, n8n, sourcing/booking/reports and go-live (Phases 6–9) follow after the demo. Until Phase 6, a Cloudflare named tunnel `leadbase-dev` exposes the local API at `https://dev-api.aeternatechlabs.com` → `http://localhost:4000`, and the Meta, Sarvam and Vobiz webhooks point there. Keys live only in `backend/.env`. The real-customer switches stay off, so demo calls and messages go only to the team's own phones, listed as test numbers. Anything a demo phase leaves out is recorded in the "Deferred until after demo" list in §21 with the phase it belongs to.

Each phase lists its **inputs** in the order Claude asks for them. "(.env)" means the owner writes the value into the env file; "(chat)" means a non-secret answer in chat. Claude gives exact click-by-click steps for every input.

### Phase 1: Foundation and sign-in
**Goal:** a working monorepo, design system and secure invite-only Microsoft sign-in, running locally.

**Inputs:**
1. `pnpm -v` works, PostgreSQL 17 is installed and running on port 5432, and the owner has put `DATABASE_URL` and `DATABASE_URL_TEST` in `backend/.env` (Claude creates the file with placeholders and the two databases' names). (.env)
2. `git init` done in the repo folder. A private GitHub repo named `leadbase` created and added as `origin`. (chat: confirm)
3. Microsoft 365, done by the global admin from Claude's steps:
   - security defaults enabled
   - app registration "Leadbase CRM" (single tenant), with redirect URIs `http://localhost:4000/api/auth/callback/microsoft` and `https://leadbase-api.aeternatechlabs.com/api/auth/callback/microsoft`, delegated `User.Read` only
   - client secret (24 months)
   - shared mailbox `no-reply@aeternatechlabs.com`
   - the Exchange Online PowerShell commands Claude gives for RBAC for Applications (`Application Mail.Send` scoped to `no-reply@`)

   Then `MS_TENANT_ID`, `MS_CLIENT_ID` and `MS_CLIENT_SECRET` go in .env. (.env)
4. Office emails of the two first admins (CEO and owner). (chat)
5. Logo as SVG or high-resolution PNG, if available. Otherwise the wordmark is used until Phase 2. (file in `frontend/public/brand/`)

**Deliverables:**
- `frontend/` kept in place and converted to a workspace package; `backend/` created; pnpm workspace (`frontend`, `backend`, `packages/*`); Turborepo; shared configs; `packages/{db,shared,ui,config}`.
- Design tokens, fonts and base components (button, input, select, checkbox, dialog, dropdown, table, badge, toast, tabs, tooltip, skeleton, empty state) in `packages/ui`.
- Prisma schema for access, audit, settings and Better Auth tables, with migrations and a seed.
- API skeleton: config validation, logging, error handling, `/health`, `/ready`, security middleware, CSRF.
- Better Auth with Microsoft, tenant and domain restriction, invite-only, invite flow with Graph email, break-glass admin with TOTP, session rules.
- Roles, permissions with scope, teams. Users & roles admin screens. Audit log (writes and a basic admin view).
- CRM app shell: sidebar, top bar, login page, home placeholder, permission-aware navigation.
- `docs/runbooks/` skeleton. CI workflow `ci.yml`.

**Done check:** locally, the seeded admin invites a colleague → the colleague receives the email from `no-reply@`, signs in with Microsoft and sees only what their role allows → a non-company or uninvited account is refused → the audit log shows these events → all checks and Playwright pass → CI passes on GitHub after the owner pushes.

### Phase 2: Core CRM
**Goal:** the everyday CRM: contacts, leads, tasks, timeline, consent, filters and the website form intake.

**Inputs:**
1. Confirm Phase 1 is merged to `main`. (chat)
2. Access to the company website's source repo, or a developer who will apply Claude's form change (signed server-side post to the CRM plus the two consent checkboxes). (chat)
3. Logo, if not given in Phase 1. (file)
4. Optional: initial tags and the list of services shown as "service interest" (default: the 8 services on the website). (chat)

**Deliverables:**
- Contacts, phones (E.164 via libphonenumber), companies, tags.
- Leads with board and table views, stage history, lost reason, owner, next action. Round-robin assignment among on-duty users. Duplicate detection and merge.
- Notes, tasks, unified timeline.
- Consent records with versioned wordings, suppression list, consent badges on contacts, Do-not-record flag.
- Filters, search, sort, column picker, saved views, bulk actions, permission-gated CSV export, all with URL state.
- CSV import with a required consent source.
- Settings: business hours, outbound hours, holidays, on-duty.
- In-app notifications over SSE. Home dashboard.
- `/webhooks/website-form` (HMAC), plus a ready-to-apply patch and instructions for the website repo (reply choice, notice, email-updates box and wa.me button, §3.5). `WEBSITE_FORM_SECRET` is generated by Claude straight into .env.
- Relationship bases, expiry and renewal on every consent (§3.1), with the durations, the stage-to-basis mapping and the "AI calls to real customers" and "Team calls to real customers" switches as compliance settings. The quill mark re-exported from the 1024 px master at 1×/2×/3×.

**Done check:** a signed test submission creates a contact, lead and consents and notifies the assignee → filters and saved views work and survive a reload → bulk assign and export are permission-checked and audited → Playwright and axe pass.

### Phase 3: WhatsApp AI receptionist
**Goal:** customers on WhatsApp get correct AI replies in their language, with handoff to the team. Runs locally behind the `leadbase-dev` tunnel for the demo.

**Inputs:**
1. Meta test setup, following Claude's steps: an app with the "Connect with customers through WhatsApp" use case; Phone number ID; WhatsApp Business Account ID; App secret; permanent system-user token (`business_management`, `whatsapp_business_messaging`, `whatsapp_business_management`). Values go in `backend/.env` (no server yet). (.env)
2. Up to 5 tester WhatsApp numbers added and verified in the Meta dashboard. (chat: confirm)
3. Gemini: API key from AI Studio on the paid tier, restricted to the Generative Language API, $20 budget alert. (.env)
4. Webhook: Claude generates `META_VERIFY_TOKEN` into .env. Claude creates the `leadbase-dev` tunnel, its `dev-api` DNS record and a run command. The owner sets the callback URL `https://dev-api.aeternatechlabs.com/webhooks/meta` and the verify token in the Meta dashboard and subscribes to `messages`. (chat: confirm)
5. Knowledge base approval: Claude drafts it from www.aeternatechlabs.com (all service pages and both product sites) and the owner approves or corrects it. Optional extras: typical timelines, client names allowed, support terms. (chat)
6. Template approval: Claude drafts greeting, follow-up, booking confirmation and reminder templates in EN/HI/KN. The owner approves them before they're submitted to Meta. (chat)
7. At least one on-duty user to receive handoffs during testing. (chat)

**Deliverables:** Meta webhook with signature check and idempotency; contact and conversation creation; media to R2; three-pane inbox with live updates; 24-hour window enforcement; template management (create, submit, status sync, send with variables); opt-out keywords; Gemini integration with structured output, prompt-injection-safe system rules, cached knowledge, the price rule and AI disclosure; knowledge versioning and approval, plus a test console; handoff rules, round-robin assignment and 30-minute escalation; out-of-hours reply; budget ledger and caps; `ai_runs` logging.

**Done check:** a tester's message in English, Hindi or Kannada gets a correct reply in the same language → a price question hands off to the on-duty user with an in-app alert → STOP suppresses the contact and confirms → a template sends and its status updates → a free-form send outside the 24-hour window is blocked in the UI and the API.

### Phase 4: AI voice calls (Sarvam)
**Goal:** AI callback campaigns with results, recordings and transcripts in the CRM. Runs locally; Sarvam hooks point at `https://dev-api.aeternatechlabs.com`.

**Inputs:**
1. Sarvam: KYC complete, credit of at least ₹500. `SARVAM_API_KEY`, `SARVAM_ORG_ID` and `SARVAM_WORKSPACE_ID` in `backend/.env`. (.env)
2. **Vobiz written confirmation** (the same document as Phase 5 input 2), required before AI calls to real customers are enabled (§3.1): the number series for enquiry follow-ups and existing-client calls, whether CRM click-to-call counts as A2P under Regulation 4, the A2P declaration and CLI registration for AI calls, and the written price quote. Until it arrives, Phase 4 is built and tested on listed test numbers only. (chat)
3. Staff transfer number for "speak to a person". (chat)
4. Script approval: Claude drafts it from §11.3 in EN/HI/KN. (chat)
5. Agent setup: the owner creates the agent in the Sarvam dashboard using Claude's field-by-field configuration (prompt, variables, output variables, hooks with `SARVAM_WEBHOOK_TOKEN`, language switching, transfer, 5-minute limit, rented number), chooses one of the 3 voices Claude shortlists, and gives the agent ID (`SARVAM_APP_ID` in .env). (.env + chat)
6. One person available to answer test calls. (chat)

**Deliverables:** call-list upload (CSV/XLSX) with the validation report; campaign creation through the Sarvam API; on-start and on-end hooks; outcome mapping to leads, tasks and suppression; recording and transcript fetch to R2; attempt limits and hours; the AI calls module; cost tracking and caps.

**Done check:** a test campaign calls the tester → the outcome, summary, recording and transcript appear on the lead → "stop calling" suppresses the number on every channel → rejected rows show reasons → the cap stops campaigns at 100%.

### Phase 5: Team dialer and call recording (Vobiz)
**Goal:** click-to-call from the CRM, with configurable recording, and inbound calls. Runs locally; Vobiz callbacks point at `https://dev-api.aeternatechlabs.com`.

**Inputs:**
1. Vobiz account with KYC complete (company PAN, GST, certificate of incorporation, signatory Aadhaar). (chat: confirm)
2. **Vobiz written confirmation**, required before team calls to real customers are enabled (§3.1). It must cover: which number series (91 or 92) may be used for enquiry follow-ups and existing-client calls; whether CRM click-to-call (the agent clicks, Vobiz dials) counts as an A2P call under Regulation 4; the A2P declaration and CLI registration for AI calls; and the written India price quote (per minute per leg, number rental, recording). (chat)
3. One ordinary Vobiz India number. `VOBIZ_AUTH_ID`, `VOBIZ_AUTH_TOKEN` and `VOBIZ_CALLER_ID` in .env. (.env)
4. Agents: name, office email, mobile number and role (they are invited through the CRM). (chat)
5. Confirm or edit the default call types and recording rules (§11.4), the recording notice wording in EN/HI/KN, retention (default 90 days) and the inbound ring strategy. (chat)
6. 140-series status: none yet / in progress / number available (then `VOBIZ_CALLER_ID_140`). (chat)

**Deliverables:** Vobiz integration (`@vobiz/sdk`); click-to-call bridge with `answer_url` XML flow; recording decision engine; notice playback; mid-call start/stop segments; signed callback verification (V1 + V3, nonce replay cache); recording download to R2; playback through 5-minute presigned URLs after a permission check, with audit; dialer UI with power queue, live call panel and mandatory outcomes; inbound routing and missed-call tasks; number-series guard and calling hours; Calls & recordings module with every filter and view in §12; retention job; settings screens.

**Done check:** an agent clicks Call → their mobile rings → the customer (a tester) sees the company number → recording follows each rule (Always / Never / Agent decides / Record all / Do not record) → the recording plays in the CRM within 5 minutes and the playback is audited → a cold prospect call is blocked with the reason shown → an inbound call rings the on-duty agents, and a missed one creates a task.

### Phase 6: Production deployment and operations
**Goal:** the CRM and API live at their domains, deployed automatically on every merge to `main`, backed up and monitored. n8n moves to Phase 7 (owner decision, 1 Dec 2026): nothing uses it before then.

**Inputs** (owner decisions, 30 Nov and 1 Dec 2026):
1. Lightsail: the dedicated instance (named `aeterna-prod-server` in Lightsail, hostname `leadbase-backend`), Mumbai, Ubuntu 24.04, $24 plan, static IP `13.234.2.38`, firewall ports 22, 80, 443. (done)
2. SSH: the owner adds a dedicated admin key for Claude through the Lightsail browser terminal, and Claude runs `infra/scripts/bootstrap-server.sh` over SSH (swap, SSH hardening, unattended upgrades, Docker Engine, ufw limited to Cloudflare ranges, the `deploy` user). Claude removes its admin key at the end of the phase. The owner never shares a private key.
3. Cloudflare:
   - DNS record `leadbase-api` (proxied A record to the static IP). `leadbase` is created by `wrangler deploy` as the Worker's custom domain.
   - Origin CA certificate for `leadbase-api.aeternatechlabs.com`, installed on the server by Claude from the owner's paste in the browser terminal
   - SSL mode Full (strict) for `leadbase-api` (a Configuration Rule if the zone uses another mode)
   - R2 buckets `leadbase-prod-files` and `leadbase-prod-backups`, one Object Read & Write token per bucket, lifecycle rules on the backups bucket
   - API token for Workers deploys (Account · Workers Scripts · Edit, Zone · Workers Routes · Edit, Zone · Zone · Read on `aeternatechlabs.com`)
   - Cloudflare account ID
4. Entra: redirect URI `https://leadbase-api.aeternatechlabs.com/api/auth/callback/microsoft`, and a new client secret for production.
5. Backup: the owner generates an `age` key pair offline, keeps two offline copies of the private key, and sends the public key.
6. GitHub repository secrets: `DEPLOY_SSH_KEY` (generated by Claude for the `deploy` user, private half copied by the owner, then deleted), `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. The server's IP, the `deploy` user and the server's SSH host key are not secret and live in `deploy.yml`. Branch protection on `main` only if the account has GitHub Pro; the deploy gate works either way.
7. Server `/opt/leadbase/.env`: Claude generates the internal secrets on the server; the owner places the Microsoft, R2 and backup values. Meta, Gemini, Sarvam and Vobiz keys go in at Phase 9 (owner decision, 1 Dec 2026, below).
8. UptimeRobot free account with the monitors Claude lists. (chat: confirm)

**Production starts empty:** migrations, role seed, the two first admins, default settings (hours, call types, recording rules, both "real customers" switches off), knowledge v1 and the template drafts (`seed-whatsapp`).

**Production holds real records only (owner decision, 1 Dec 2026).** No test numbers, test calls, test WhatsApp conversations or test customer records ever go into production. Provider testing stays in development (`leadbase_dev`, `backend/.env`, the `leadbase-dev` tunnel), where the team's own phones are the listed test numbers. Meta's current number is its free test number, so Meta, Sarvam and Vobiz stay pointed at the dev tunnel, and their keys, the template sync and the recording-notice clips move to production in Phase 9 with the production WhatsApp number. Website enquiries go to production once the website patch is live, because they are real.

**Deliverables:** Dockerfile (one image for `leadbase-api` and `leadbase-worker`); `docker-compose.prod.yml` (caddy, postgres 512m, api 512m, worker 384m); Caddyfile with the origin certificate; `deploy.yml` (deploy the backend over SSH with backup → migrate → restart → `/ready` → rollback; deploy the CRM with `wrangler deploy`; path filters; one deploy at a time; failure email); nightly encrypted backup to R2, `restore.sh`; Docker log rotation; runbooks for deploy, rollback, restore, rotate secrets and incidents; production admin seed.

**Done check:** sign-in works on `https://leadbase.aeternatechlabs.com` with Microsoft → `/ready` is green → a backup lands in `leadbase-prod-backups` and a restore into a scratch database passes → merging a trivial backend change and a trivial frontend change to `main` puts both live within 10 minutes with no manual step → UptimeRobot monitors both sites. (The WhatsApp reply and team test call were dropped from this check by the owner on 1 Dec 2026: they passed in development in Phases 3 and 5, and the first real ones are checked in Phase 9.)

**After this phase, before Phase 7:** n8n is added to the server at `leadbase-n8n.aeternatechlabs.com` (container `leadbase-n8n`, 1 GB, through Caddy). The owner then creates the n8n owner account with 2FA, turns on Settings → Instance-level MCP, creates an n8n API key, and adds the n8n MCP server to Claude Code using the command given at the end of Phase 6.

### Phase 7: Automation with n8n
**Goal:** scheduled jobs and alerts running from n8n.

**Inputs:**
1. n8n MCP tools are available in this chat (set up after Phase 6). If they are not, Claude stops and gives the setup steps. (chat: confirm)
2. n8n API key, as a fallback. (.env)
3. Alert recipient emails. (chat)
4. Claude generates `N8N_INTERNAL_TOKEN` into the server .env and stores it as an n8n credential. (no owner action)

**Deliverables:** the `/internal/jobs/*` endpoints; every workflow in §14 built through the n8n MCP, validated and published; an error workflow; exported JSON in `n8n/workflows/`; a runbook entry.

**Done check:** each workflow runs on schedule and when run manually → a forced failure sends an alert email → the exported JSON matches the live workflows.

### Phase 8A: Lead sourcing for the lead-generation team
**Owner decision, 1 Dec 2026:** Phase 8 is split. 8A is lead sourcing, distribution, human calling of prospects and the team dashboard (§11.5). Later Phase 8 parts, all before Phase 7: connecting prospects to WhatsApp and AI calls; Outlook booking; reports. Human-only: no email, WhatsApp or AI calls to prospects.

**Inputs:**
1. `APIFY_TOKEN` in `backend/.env` and `/opt/leadbase/.env`; `APIFY_WEBHOOK_SECRET` generated on each server. (.env)
2. The first saved searches for each line: search terms and Bengaluru areas. (chat)
3. The 140-series number, or "not yet". (chat)

**Deliverables:** business lines and their stages; the three sourcing permissions; saved searches with Run now, schedules, area rotation, cost estimate, per-run charge cap and monthly budget; the Apify webhook (fetch, never trust the body); import with E.164 normalisation, de-duplication and suppression; the prospect list; distribution, outcomes, recycling, "Get more", assign, reassign and pause; convert to lead; prospect calls with the "Prospect calls" switch and 140-series caller ID; inbound match to the owner; Team performance; Settings → Lead sourcing and Business lines.

**Done check:** locally, then on production after the merge for the checks that create no test records: a 20-place Bengaluru run creates prospects → an identical run adds no duplicates → the default view shows only places with a phone → prospects are split by line within each agent's limit → "Get more" works → calling a prospect is blocked until the 140 caller ID is set and the switch is on → a test number can be called from a prospect → a run stops at its charge cap → every setting saves and takes effect → the dashboard counts are correct for each scope.

### Phase 8A.1: Call modes
**Owner decision, 2 Dec 2026.** Adds Manual and Automatic call modes for prospect calls (§11.5 step 11), the "Manual prospect calls" compliance switch (§3.1) and the mode controls (§8). Vobiz stays as it is; Plivo and the 140-series number are later. Branch `phase-8a1-call-modes`.

**Inputs:** none.

**Deliverables:** the per-agent call mode with its controls and audit; the Automatic lock and the Manual fallback setting; the "Manual prospect calls" switch; the Manual Call button (dialer link on phones, Copy on laptops) with the outcome form; Manual call entries counted in Team performance and labelled in Calls and recordings; the checks in both modes; tests for these rules, plus one mobile-size Playwright test of the Manual steps with axe.

**Done check:** with "Manual prospect calls" off, a prospect cannot be called in Manual → turned on, an agent in Manual sees the number and Copy, saves an outcome and the prospect moves on → No answer twice counts toward the attempt limit → a suppressed number and a call outside the hours are blocked → an agent cannot change their own mode; a team lead changes an agent in their team but not one outside it or themselves → Automatic is greyed out with the reason when no provider is connected → Team performance counts the Manual calls → every check passes, including Playwright with axe.

### Phase 8: Booking and reports (after 8A)
**Goal:** Outlook booking and reports (sourcing moved to 8A).

**Inputs:**
1. Apify free account; personal API token `leadbase` in .env (no card on the account). (.env)
2. First searches to run: business categories and cities. (chat)
3. Staff who take meetings: their office emails, meeting length and buffer. (chat)
4. The owner runs Claude's Exchange commands that grant `Application Calendars.ReadWrite` scoped to those staff mailboxes. (chat: confirm)

**Deliverables:** Apify actor runs with a maximum charge per run; prospects with de-duplication; manual outreach pipeline and conversion after consent; availability through `getSchedule`; booking with an Outlook event and Teams link; WhatsApp confirmation and reminder templates; AI slot offers on WhatsApp; reports (funnel, agent performance, call outcomes, AI quality, costs) with export.

**Done check:** an import creates prospects without duplicates → a prospect cannot be AI-called or auto-messaged → a booking appears in the staff Outlook calendar with a Teams link and a confirmation is sent → reports match the test data.

### Phase 9: Go-live
**Goal:** real customers on production, with every check passed.

**Inputs:**
1. Meta business verification completed. A new phone number not used on WhatsApp (not the Sarvam or Vobiz number). A payment method added in Meta billing. (chat: confirm)
2. Lawyer review completed of: the privacy policy draft, consent wordings, call classification and the recording notice. The lawyer and telco also confirm whether enquiry consents must be registered in TRAI's Consent Register, that the A2P declaration is complete, and the relationship basis durations and stage mapping (§3.1). (chat: confirm + any changes)
3. The updated privacy policy published on the website (Claude provides the text and patch). (chat: confirm)
4. 140-series decision: proceed (DLT registration with Vobiz) or not now. (chat)
5. Final list of users to invite, with roles. (chat)
6. Go-live date and time. (chat)

**Deliverables:** registration of the production number and switch in config; templates re-submitted on the production WhatsApp account; security review (OWASP ASVS level 2 checklist, dependency audit, headers, rate limits, secrets scan); full accessibility pass; performance and load smoke test; data-request (export/erase) drill; backup restore drill; final runbooks; a short user guide for each role; handover notes.

**Done check:** a real customer message is handled end to end → all checklists are green → users are invited → monitoring and alerts are verified.

---

## 21. Phase status tracker

| Phase | Status | Completed on | Notes |
|---|---|---|---|
| 1. Foundation and sign-in | Done | 2026-11-28 | Merged to `main` (PRs #1–#11), confirmed by the owner. |
| 2. Core CRM | Done | 2026-11-28 | Merged to `main` (PR #13), confirmed by the owner. Website patch in `docs/website-form/` not yet applied to the website repo. |
| 3. WhatsApp AI receptionist | Done (one live check pending) | 2026-11-29 | Merged to `main` (PR #15). Demo, local, behind the `leadbase-dev` tunnel. Passed live on 29 Nov with +91 96762 23939: AI replies in English, Hindi and Kannada; a price question handed off to the on-duty user with an in-app alert; a reply from the CRM; STOP suppressed all 4 channels and confirmed. Checks pass: lint, typecheck, 188 unit/integration tests, build, 30 Playwright specs including axe. Pending: the live template send and status update, once Meta approves a template (deferred list). |
| 4. AI voice calls (Sarvam) | Done (live call pending) | 2026-11-29 | Merged to `main` (PR #16). Demo, local. Built: call-list upload (CSV/XLSX) and lead selection with a per-row validation report; Sarvam campaigns through the API with the signed stored webhook config; on-start and on-end hooks; outcome mapping to lead, note, tasks and suppression; recording and transcript fetch to R2 under "Store AI call recordings"; 2 attempts 24 h apart placed by Leadbase; outbound hours (listed test numbers exempt, §3.1); Sarvam daily cap (₹500). Checks pass: lint, typecheck, 233 unit/integration tests, build, 31 Playwright specs including axe. Verified live on 29 Nov: Sarvam accepted the campaigns, agent v2, variables and signed webhook, and its signed results were recorded. Pending: a connected call. Every outbound call from this Sarvam account, including Sarvam's own dashboard test, rings 2–4 s and ends as no_answer with no reason, so the cause is on Sarvam's side (deferred list). Input 2 (Vobiz written confirmation) is pending, so "AI calls to real customers" stays off and only listed test numbers are called. |
| 5. Team dialer and recording (Vobiz) | Done (live call pending) | 2026-11-30 | Merged to `main` (PR #17), confirmed by the owner. Demo, local. Built: click-to-call through Vobiz (`@vobiz/sdk`): the agent's mobile rings first, then the customer from `+918064264631`; every check on the server at the click (suppression, relationship basis, real-customers switch with test numbers, number series with cold leads blocked and the reason shown, outbound hours with test numbers exempt, 2 unanswered attempts per 24 h, `dialer.use` and record scope); recording decision (Do not record → Record all → Always / Never / Agent decides); notice in EN/HI/KN generated with Sarvam text-to-speech and stored in R2, Vobiz voice as fallback; Record/Stop segments; signed callbacks (V1 + V3, nonce replay cache in the database); segment download to R2, then Vobiz's copy deleted; 5-minute presigned playback and download after a permission check, audited; mandatory outcomes (Callback task, Do not contact suppresses); inbound ringing (simultaneous or in order) and missed-call tasks; power queue with wrap-up; Calls & recordings list for team and AI calls with every §12 filter, the 4 built-in views, saved views, column picker and audited CSV export; Keep, early delete (admin) and nightly retention in the worker for team and AI recordings; Settings → Calls and dialer. Checks pass: format, lint, typecheck, 284 unit/integration tests (backend 258), build, 33 Playwright specs including axe. Verified live on 29 Nov: Vobiz keys and number (`is_verified: true`, balance ₹25), the three notice clips built by Sarvam and served from R2, and signed and replayed callbacks through the `leadbase-dev` tunnel (200 and 401). Pending: a live call between +91 96762 23939 (agent) and +91 96269 40318 (tester), and inbound once the Vobiz account is off trial (deferred list). Input 2 (Vobiz written confirmation) is pending, so "Team calls to real customers" stays off. Input 6: no 140-series number, so cold leads stay blocked. |
| 6. Production deployment | Done | 2026-12-01 | Merged to `main` (PR #20, fix PR #21). Done check passed on 1 Dec: Microsoft sign-in on `https://leadbase.aeternatechlabs.com` as Admin (audited `auth.sign_in`); `/ready` green; backup in `leadbase-prod-backups` and restore test passed; PR #21 (a backend and a frontend change) deployed with no manual step, backend live 7 min 11 s after the merge and both GitHub jobs green; UptimeRobot monitors `leadbase-api…/ready` and `leadbase…/login/` up. The repository moved to the `aeternatechlabs` organization, so images are `ghcr.io/aeternatechlabs/leadbase-backend`. Production holds real records only (owner decision, 1 Dec): 0 contacts, leads, messages and calls; provider keys, webhooks, template sync and notice clips move to Phase 9 (deferred list). Owner decisions of 30 Nov and 1 Dec 2026 recorded: domains `leadbase.`, `leadbase-api.`, `leadbase-n8n.`; dedicated instance `aeterna-prod-server` (hostname `leadbase-backend`, `13.234.2.38`); fully separate environments; automatic deploy on every merge to `main`; n8n moved to Phase 7. Built and verified on the server on 1 Dec: bootstrap (2 GB swap, keys-only SSH with no root login, unattended upgrades with 04:00 IST reboot, Docker 29.10.1 from Docker's repository, ufw with 80/443 from Cloudflare only; direct connections to 80, 443, 4000 and 5432 refused); Postgres 17.12, API, worker and Caddy with the Origin CA certificate (Full (strict) for `leadbase-api`); production database `leadbase` seeded empty (5 roles, 3 tags, 5 call types, 2 admins, knowledge v1, 20 template drafts); `/health` and `/ready` green through Cloudflare; R2 `leadbase-prod-files` and `leadbase-prod-backups` with one token each, each refused on the other buckets; nightly encrypted backup (01:30 IST) and monthly copy in R2; restore test into a scratch database passed (43 tables, 8 migrations, equal row counts); `deploy.sh` deploys in about 40 s through the restricted `deploy` key and rolled back on its own after a failed migration step. Checks pass: format, lint (0 warnings), typecheck, 286 unit/integration tests, build, 33 Playwright specs including axe. |
| 8A. Lead sourcing | Done locally (production check after the merge) | 2026-12-01 | Owner decision 1 Dec 2026: Phase 8 split; 8A and the later Phase 8 parts run before Phase 7. Built: business lines (Tech Labs services, Aeterna Overseas) with their own stages on searches, prospects and leads; `sourcing.manage`, `sourcing.work`, `sourcing.settings`; saved searches with Run now, daily/weekly schedules and area rotation; cost estimate with the filter add-on, per-run cap and monthly budget with 80%/100% alerts; ad-hoc Apify webhook that never trusts the body; import with E.164 phones, closed places dropped, de-duplication on place ID, phone and domain against prospects and contacts, suppressed phones stored closed; the prospect list with every §12 tool and "has phone" on by default; distribution by line within each agent's limit, follow-ups, retries, Unreachable, closing, recycling, Get more, assign, bulk reassign and pause, in the worker on pg-boss; convert to lead; prospect calls through the Phase 5 dialer with the "Prospect calls" switch, the 140-series caller ID (checked against the Vobiz account), 09:00–21:00 IST, hangup causes and DND blocked; inbound calls from a prospect ring its owner first; Team performance with scope, ranking, today's progress and Needs attention alerts; Settings → Lead sourcing. Checks pass: format, lint, typecheck, 334 unit/integration tests (backend 306), build, 34 Playwright specs including axe. Live on `leadbase_dev` on 1 Dec: a 20-place Koramangala run imported 20 places (19 new, 1 duplicate in the same run, 5 without a phone, 14 shown by default), charged $0.12; an identical run added no duplicates (19 duplicates, 1 genuinely new place Google returned); Apify refused a $0.05 cap at no cost ("less than the allowed minimum of $0.50"). Apify spend in development: $0.24 of $5. Owner decisions of 2 Dec 2026, built and tested: automatic refill instead of per-search schedules, the "Lead gen team lead" role, "Aeterna Overseas" (renamed from "Study abroad (UniCompass)") as the default line for agents, prospects only for agents and team leads, top-up on coming on duty, DND-blocked prospects closed, callbacks kept from recycling and first in the queue, converted leads called as prospect calls, prospects of leavers returned, per-line lead stages, and "Skip closed places" off by default. Checks after them: format, lint, typecheck, 346 unit/integration tests (backend 318), build, 34 Playwright specs including axe. Fixes before handover (2 Dec 2026): a team lead with no team sees only their own figures and gets no team alerts; prospect callback tasks link to the prospect; a lead's business line is chosen on New lead and the lead page, and the Home funnel counts every line's stages; a converted lead can be called by its current owner, and normally once a consent basis is recorded; prospect outcomes come only from calls placed in Leadbase (the manual outcome form is removed, so no call bypasses the 140-number, DND and hours checks); team leads manage only searches in their team's lines. Checks: format, lint, typecheck, 352 unit/integration tests (backend 324), build. Input 3: no 140-series number yet, so "Prospect calls" stays off. |
| 8A.1 Call modes | Done (after-merge setup pending) | 2026-12-02 | Owner decision 2 Dec 2026. Merged to `main` (PR #25); the new CRM build was confirmed live on 2 Dec. Follow-up fixes on `fix/call-modes-follow-ups` (owner decision, 2 Dec 2026): the automatic refill also runs while "Manual prospect calls" is on, and at once when it is turned on, so the pool fills each morning without a 140-series number; admins can change or remove a user's team in Settings → Users; the Dialer page shows the Manual steps for agents in Manual; Team performance shows a team lead's own daily limit (10). Checks after the fixes: format, lint, typecheck, 369 unit/integration tests (backend 341), build, 36 Playwright specs including axe. Phase 8A is merged and deployed (PRs #23 and #24). Built on `phase-8a1-call-modes`: each agent's call mode (Manual or Automatic, default Manual in Settings → Lead sourcing), set by managers for anyone and team leads for their own team, never by the agent themselves, every change audited; Automatic greyed out with "Automatic calling isn't set up on this server" until the Vobiz keys and `WEBHOOK_BASE_URL` are set, so every agent is in Manual on production; "Allow manual calls when automatic calling is unavailable" (on); the "Manual prospect calls" compliance switch (off, admin only, each change audited as management's decision); the Manual Call button (`tel:` on phones, number and Copy on laptops) and outcome form, the only way to save a prospect outcome outside a dialer call, moving the prospect on exactly as a dialer call does; "Manual, not recorded" call entries (no talk time, no recording), with No answer and Busy counted toward the attempt limit; checks in both modes (suppression, 09:00–21:00 IST within the outbound hours, attempt limit, owner only); a converted lead called in its owner's mode; Manual calls counted in Team performance and labelled in Calls and recordings, the CSV export and the prospect page. Migration `20261202120000_call_modes` only adds two columns with defaults. Checks pass: format, lint (0 warnings), typecheck, 367 unit/integration tests (backend 339), build, 35 Playwright specs including axe and the new mobile spec of the Manual steps. Vobiz, Sarvam and the 140-series number unchanged; Plivo stays later (deferred list). Sourcing and calling flow on `fix/sourcing-calling-flow` (owner decisions, 4 Dec 2026, §11.5 step 12): Manual call attempts recorded at the tap with a 2-hour save window, one save per attempt and Didn't call; outcomes with next steps, reasons, Send info and callback presets; one open next step per prospect, follow-ups never recycled while a task is open; Start calling and Save & next; run review (release, assign, discard) with every place recorded; optional Google categories from Google's list; places per run as one total; website filter checked at import; duplicates per business line; phone type; budget from Apify's real usage with caps held and the charge read again; follow-ups handed over on deactivation; Rebalance; lines on invites; line tabs; Team performance counting each prospect once with matching links and a team filter; Needs attention only when needed. Migration `20261204120000_sourcing_calling_flow` is additive (place ID unique per line instead of overall) with two one-time fixes: duplicate open prospect tasks closed, and a follow-up task for each open follow-up without one. Checks: format, lint (0 warnings), typecheck, 383 unit/integration tests (backend 355), build, 36 Playwright specs including axe. |
| Fix: business lines, queues and phone rules | Done locally (push, PR and squash-merge pending) | 2026-12-05 | Branch `fix/sourcing-line-change-and-queues` (owner decisions, 5 Dec 2026, §11.5 step 13, §3.1, §12). Built: a website rule per business line (Tech Labs services without, others any) applied inside the distribution, Get more, refill and Rebalance queries, the default for new searches and the list's Website filter; shared website hosts give no domain (backfilled); Change business line with pool, one person or round-robin split, skip reasons and a summary; Refer to another line; the line check on every assignment; Wrong number and DND blocked closing the phone in every line; one connected call per phone per IST day across lines; the Declined outcome and call status; convert onto an existing contact; inbound matching and the caller's lines on the live call panel; prospects in a call left in place and deactivation refused during a live call; hand-over of follow-ups by line with the counts in the confirm dialog; line removal returning untouched prospects and retries; list tabs with counts and a Next step column; due next steps loaded first in the queue with every block reason; Team performance Pending now. Two engineering decisions from the owner's questions (§11.5 step 13): lead call outcomes end a lead on Not interested, Wrong number or Do not contact and keep one callback; Team performance regrouped into Pending now, Results, Calls and Why closed, with every number opening exactly what it counts. Migration `20261205120000_line_rules_and_queues` is additive (two columns with defaults) with two data fixes: Tech Labs services set to without, and shared-host domains cleared. A final re-check against the 16 rules filled seven gaps: Refer on the dialer call's outcome form; blocked prospects listed with their reasons in the Start calling queue; Rebalance reporting prospects left in a call; line removal returning prospects in a call too (rule 11 does not list it); Needs attention links using the same team as their counts; Convert still creating a company for a social-page website; and the Change line summary wording for a "with" line. Checks on the final commit: format, lint, typecheck, 413 unit/integration tests (backend 385), build, 36 Playwright specs including axe. Production Team performance to be checked by the owner after the merge. |
| Fix: lead generation ready | Done locally (push, PR and squash-merge pending) | 2026-12-11 | Branch `fix/lead-gen-ready` (owner decisions, 11 Dec 2026, §11.5 step 4). Built: Apify runs sized to the cap with the start fee; places with no phone skipped at import; the line's website rule enforced at import, on saved searches and review assign, with line chips filtering by line only and an "Outside line rule" badge; one prospect count on cards, chips and tabs; hand-out, recycling and ages on working days only; each person's limit split evenly across their lines; the hold limit and carry-over explained; recent sign-in 12 hours with a sign-in notice on settings; Team performance banner by line, checked dates and a date-range control, distinct Recycled and a team picker; the Prospects filter bar rebuilt, with phone search however the number is typed; the New search modal rebuilt; saved search cards rebuilt; the cost formula in shared code; an instant on duty switch; past callback times refused, with an outside-hours warning and quick picks; the CSV export in IST with readable statuses and the next step; refused and empty failed runs no longer waiting for review, with a waiting banner; review assign capped at the hold limit and manager moves above it confirmed; the Today card reworded; Home lead-gen figures, one pipeline per line, unassigned leads by open stages and prospect task links. Also fixed: a closed prospect could be converted to a lead. Migration `20261211120000_lead_gen_ready` is data only: no-phone prospects with no history deleted, saved searches set to their line's rule, refused and empty failed runs taken out of review. Checks: format, lint, typecheck, 434 unit/integration tests (backend 406), build, 37 Playwright specs including axe. |
| Fix: website WhatsApp automatic reply | Live on production (the automatic first reply waits for Meta's template approval) | 2026-12-24 | Branch `fix/whatsapp-auto-reply`: automatic first reply, one 24-hour follow-up, suppression and consent checks, budget recovery, and owner fallback tasks. An unconfirmed provider response stops the sequence and creates a delivery-check task. Terminal failure and fallback task creation commit together. Checks pass: format, lint, typecheck, 479 unit/integration tests (449 backend, including 31 automatic-reply tests), build, 38 Playwright tests including axe. Merged and deployed in PR #34. Production setup, 24 Dec 2026: Gemini key loaded; knowledge v2 live ("within one working day"); the 20 template drafts refreshed; `enquiry_whatsapp_reply` and `enquiry_follow_up` (en) submitted, Meta reviewing them as Marketing; a webhook override on the production number (+91 90713 90413) to `https://leadbase-api.aeternatechlabs.com/webhooks/meta`; the payment method on the "Aeterna Tech Labs" WhatsApp account (1160533353618640; the number is also listed under "Aeterna Tech Labs - Make", which Leadbase doesn't use); `LEADBASE_FORM_URL` and `WEBSITE_FORM_SECRET` on Vercel. Live checks passed: an Email-choice form created one lead with Email consent (wording `2026-12-17-v3`), notified its owner and sent no WhatsApp, and the customer receipt and team email arrived; inbound WhatsApp messages got AI answers in about 2 seconds and stayed in AI mode. Gemini answered 503 or 504 on 2 of the first 3 replies, so PR #46 retries it (3 attempts) and PR #47 lays out replies as a short answer, one list item per line and one next step. Pending: Meta's approval of both templates, then "Check status" in Templates (deferred list), and the first WhatsApp-choice enquiry; the 31 automatic-reply tests with fake Meta cover that path meanwhile. |
| 7. n8n automation | Cancelled | 2026-12-25 | n8n is not used. Every scheduled job runs in the pg-boss worker (`docs/OUTREACH-BLUEPRINT.md` §6.4, §9.2). |
| Outreach phases O1–O6 | Tracked in docs/OUTREACH-BLUEPRINT.md §13 | | |
| 8. Booking, reports (and prospects on WhatsApp and AI calls) | After demo | | |
| 9. Go-live | After demo | | |

### Deferred until after demo

Items a demo phase (3–5) left out, with the phase that delivers them. Nothing is skipped silently.

| Item | From phase | Delivered in |
|---|---|---|
| Template create and edit screen (the API supports both; the CRM lists, submits and syncs only) | 3 | 3 (fix branch before go-live) |
| Hourly template status sync on a schedule. Production gets no template webhooks: Meta sends template status and category webhooks only to the app's default callback (the development tunnel), and webhook overrides don't apply to them (Meta, "Webhook overrides", checked 24 Dec 2026). Until the sync exists, press "Check status" in Templates after Meta's email | 3 | 7 (n8n, §14) |
| Budget 80% / 100% alert emails (in-app alerts work) | 3 | 7 (n8n budget check, §14) |
| Live template send and status update, once Meta approves a template (covered by integration tests; all 20 submitted 29 Nov, pending review) | 3 | 3, when Meta approves |
| Native-speaker review of the 16 hi, kn, ta and te templates, and sample values in each language (rewritten in everyday 2026 wording on 11 Dec 2026, `docs/whatsapp/templates.md`) | 3 | 9 |
| Meta classed 9 templates as Marketing (`enquiry_whatsapp_reply` in all 5 languages; `enquiry_follow_up` in hi, kn, ta, te). Owner decision, 11 Dec 2026: reword them for Utility (₹0.115 instead of ₹0.8631); done in `docs/whatsapp/templates.md`. Meta can't change the category of an approved template by an edit, so the rewritten text is submitted fresh as Utility on the production account in Phase 9 (the account the templates are re-submitted to anyway). The test account keeps its 29 Nov submissions | 3 | 9 |
| Reply flow (§11.1 steps 5–10): automatic first WhatsApp reply with its checks and clean variables, one follow-up template 24 hours later, fallback tasks, suppressed-contact task, and the website confirmation email worded by channel | 2, 3 | Live on production, 24 Dec 2026 (§21); the automatic first reply and follow-up start once Meta approves both enquiry templates |
| Website form with the reply choice. Owner decision, 18 Dec 2026: all three channels stay visible, with no feature flag. The website goes live only after Leadbase is deployed and the production WhatsApp number and both enquiry templates are approved, because the receipt promises a WhatsApp message in a moment (replaces the decision of 11 Dec 2026 to wait for "Team calls to real customers") | 2 | Live on the website since 21 Dec 2026 (website PR #14) and connected to Leadbase on 24 Dec 2026. Until Meta approves the first-reply template, a WhatsApp choice gives the lead owner a task instead of the automatic message |
| Marketing email tool with an unsubscribe link in every email that withdraws the promotional consent in Leadbase; no marketing email before it (§3.5) | 2 | Before the first marketing email |
| Vobiz written confirmation (Phase 4 and Phase 5 input 2): number series for enquiry follow-ups and existing clients (and whether `+918064264631` qualifies), whether CRM click-to-call is A2P under Regulation 4, the A2P declaration and CLI registration for AI calls, and the price quote. Email drafted 29 Nov for the owner to send. Until it arrives, "AI calls to real customers" and "Team calls to real customers" stay off | 4, 5 | 9 (or earlier, when Vobiz replies) |
| Live connected AI call to +91 96762 23939: outcome, summary, recording and transcript on the lead, and "stop calling" suppression. Blocked by Sarvam: calls ring 2–4 s and end as no_answer with no reason (attempts `01a226e4-68c8-77fc-a39c-8f4b3000b1a7`, `01a226e9-0a45-72e5-8b71-bda8d685e1b0`), also from Sarvam's own dashboard; raised with Sarvam support by the owner | 4 | 4, when Sarvam fixes the account or number |
| Live transfer test ("speak to a person"), which needs a second phone as the transfer number | 4 | 4, when the staff number is given |
| Nightly deletion of AI call recordings after the retention period | 4 | Done in 5: the worker's nightly pg-boss job (02:30 IST) deletes team and AI recordings unless marked Keep |
| Keep / delete controls and the Calls & recordings list with every filter and view in §12 | 4 | Done in 5 |
| Checking Sarvam's cohort result: a row Sarvam rejects never reports back, so it stays "Queued" until the campaign ends after 3 days | 4 | 4 (fix branch before go-live) |
| Sarvam budget 80% / 100% alert emails (in-app alerts work) | 4 | 7 (n8n budget check, §14) |
| Native-speaker review of the Hindi and Kannada call script and voices | 4 | 9 |
| Live team call (Phase 5 done check): agent +91 96762 23939 clicks Call, their mobile rings, the tester +91 96269 40318 sees `+918064264631`, recording follows each rule (Always, Never, Agent decides, Record all, Do not record), and the recording plays in the CRM within 5 minutes with the playback audited. Built and verified against recorded, signed Vobiz payloads; needs both phones answered at the same time and Vobiz balance (₹25 on 29 Nov) | 5 | 5, when both phones are ready |
| Live inbound call and missed-call task. Vobiz trial numbers are outbound only ("Why is inbound calling blocked on trial?"); after the recharge, press "Connect inbound calls" in Settings → Calls and dialer | 5 | 5, after the Vobiz recharge |
| Native-speaker review of the Hindi and Kannada recording notice and its Sarvam audio | 5 | 9 |
| Vobiz recharge (balance ₹25 on 29 Nov; each team call bills two legs plus recording) | 5 | 5, owner |
| WhatsApp media retention clean-up | 3 | 7 (n8n retention clean-up, §14) |
| n8n container `leadbase-n8n` (1 GB), DNS `leadbase-n8n`, its Caddy site and origin certificate hostname, and the owner setup page check (owner decision, 1 Dec 2026: nothing uses n8n before Phase 7) | 6 | 7 (first step) |
| Backup of the n8n data volume | 6 | 7 |
| Content-Security-Policy for the CRM (`frontend/public/_headers` sets HSTS, nosniff, frame, referrer and permissions headers; a CSP needs testing against Next.js inline scripts) | 6 | 9 (security review) |
| Monthly restore test as a reminder (the restore needs the owner's offline key, so it cannot run unattended; Phase 7's morning check can confirm the latest backup exists and has the right size) | 6 | 7 |
| Remove Claude's admin SSH key `claude-admin@leadbase` from the server and the laptop | 6 | Done in 6 (1 Dec 2026); admin access is the Lightsail browser terminal. Phase 7 needs server access again: the owner adds a fresh key the same way |
| Production provider keys (Meta, Gemini, Sarvam, Vobiz) in `/opt/leadbase/.env`, the production Sarvam webhook config, and Meta, Sarvam and Vobiz webhooks moved from the dev tunnel to `https://leadbase-api.aeternatechlabs.com` (owner decision, 1 Dec 2026: production holds real records only) | 6 | Meta and Gemini done 24 Dec 2026, with a webhook override on the production number (the app's default callback stays on the development tunnel); Sarvam and Vobiz: 9 |
| Template sync from Meta and the recording-notice clips built into `leadbase-prod-files` (both need the production provider keys) | 6 | 9 |
| First real WhatsApp reply and first real team call through the production API (replaces the Phase 6 test reply and test call) | 6 | WhatsApp done 24 Dec 2026 (AI replies through the production API); team call: 9 |
| Website form changes merged (website branch `feat/leadbase-reply-form`) and `LEADBASE_FORM_URL`, `WEBSITE_FORM_SECRET` set on the website host (steps in `docs/website-form/README.md`) | 2 | Done: website PR #14 (21 Dec 2026), Vercel production variables (24 Dec 2026) |
| Connecting prospects and their leads to WhatsApp and AI calls | 8A | 8 |
| Outlook booking | 8A | 8 |
| Reports (funnel, agent performance, call outcomes, AI quality, costs) | 8A | 8 |
| Aeterna Overseas (study abroad) knowledge base, templates, Sarvam script and form intake from the study-abroad websites | 8A | 8 |
| Production done check after the merge: a 20-place run, an identical run with no duplicates, the "has phone" view, calls blocked with the reason, and settings saving (owner decision, 1 Dec 2026: production keeps real records only, so test calls, inbound tests and agent splits stay in development) | 8A | 8A, owner after the merge |
| 140-series number: DLT registration with Vobiz, then set it in Settings → Lead sourcing and turn on "Prospect calls" | 8A | Owner, when the number is live |
| A live prospect call from a real phone (built and tested against signed, recorded Vobiz payloads; the Phase 5 live call is also still pending) | 8A | With the Phase 5 live call |
| How long scraped prospect data is kept (DPDP), for the lawyer review | 8A | 9 |
| Manual prospect calls from the team's own numbers (management decision, 2 Dec 2026), for the lawyer review | 8A.1 | 9 |
| Agents sending requested info to prospects from their own WhatsApp or email (owner decision, 4 Dec 2026), for the lawyer review | 8A.1 fix | 9 |
| PagarBook as a business line, with its stages and "Not interested" reasons, when the team starts sourcing leads for it | 8A.1 fix | Admin, in Settings → Business lines |
| Retention of the run results table (`sourcing_run_places`, a few hundred rows per run), decided with the retention of scraped prospect data above | 8A.1 fix | 9 |
| Plivo for team calls: KYC (India data region), an 080 number, the dialer switch and one live test call; then a 140-series number through Tata DLT with its own concurrency allocation | 8A.1 | After Plivo KYC |
| After-merge setup on production: Apify keys in `/opt/leadbase/.env`, create the team, invite the team lead and agents with the team selected, set mobiles in Settings → Calls and dialer, create the first Aeterna Overseas search and run it, then turn on "Manual prospect calls" | 8A.1 | Owner, after the 8A.1 merge |
| Vobiz's exact hangup cause for a DND block (matched on words such as DND and NCPR until the first real one shows it), and the real share of places with a phone, which sets the monthly Apify cost | 8A | 8A, first week live |

---

## 22. Phase prompts (paste one into a new chat)

All prompts share this text. Replace `N` and `NAME` with the phase you are starting:

```
Read CLAUDE.md and docs/MASTER-PLAN.md completely before doing anything else.
We are executing Phase N (NAME) exactly as defined in §20 of docs/MASTER-PLAN.md.

1. Check the status tracker in §21. For Phase 2 onward, verify the previous phase is
   marked done and its done check still passes (git status, git log, run the tests).
   If not, stop and tell me what is missing.
2. Stop and ask me for every input listed for Phase N, in the listed order, as one
   numbered list. For each input give the exact steps to get it and where it goes
   (chat, .env, GitHub, server). Never ask me to paste secrets into chat.
   For Phases 3–5 (demo), keys go in backend/.env only and webhooks use the
   leadbase-dev tunnel (§20).
   Do not write any code until I reply that the inputs are ready.
3. When I reply, verify each input works (for example a test API call) without
   printing secret values. Tell me about any problem and wait for a fix.
4. Build the whole phase end to end on one branch named phase-<n>-<topic>, following the
   plan and CLAUDE.md: small commits, tests scoped as in §16, and lint, typecheck,
   tests and build all passing.
5. Run the phase done check, including Playwright and axe locally. Update the tracker
   in §21 and any docs that changed, then report what was built, the test results,
   anything I must do, and the branch to push, open one PR for and squash-merge.

Do not change any decision in the plan. If something in the plan is impossible or
wrong, stop and explain it with sources, and wait for my decision.
```

| Phase | First line to use |
|---|---|
| 1 | `We are executing Phase 1 (Foundation and sign-in)` |
| 2 | `We are executing Phase 2 (Core CRM)` |
| 3 | `We are executing Phase 3 (WhatsApp AI receptionist)` |
| 4 | `We are executing Phase 4 (AI voice calls)` |
| 5 | `We are executing Phase 5 (Team dialer and call recording)` |
| 6 | `We are executing Phase 6 (Production deployment and operations)` |
| 7 | `We are executing Phase 7 (Automation with n8n)` |
| 8 | `We are executing Phase 8 (Lead sourcing, booking and reports)` |
| 9 | `We are executing Phase 9 (Go-live)` |

If a chat runs long or stops partway through a phase, open a new chat with: `Read CLAUDE.md and docs/MASTER-PLAN.md, check git log and the tracker, and continue Phase N from where it stopped.`

---

## 23. Items only the company can do (start early)

| Item | Needed by | Lead time |
|---|---|---|
| Meta business verification | Phase 9 | Days to weeks |
| Vobiz account and KYC | Phase 5 | Days |
| Tata DLT registration and 140-series (only if cold calling) | Phase 9 decision | 1–2 weeks |
| Lawyer review | Phase 9 | Book early |
| Microsoft 365 admin steps | Phase 1 | 20 minutes |

---

## 24. Sources (verified 27 Nov 2026)

- Gemini pricing: https://ai.google.dev/gemini-api/docs/pricing
- WhatsApp pricing: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- WhatsApp Cloud API get started: https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started
- Sarvam pricing: https://docs.sarvam.ai/voice-agents/pricing
- Sarvam languages: https://docs.sarvam.ai/voice-agents/overview
- Sarvam hooks: https://docs.sarvam.ai/voice-agents/build/on-start-on-end-hooks.md
- Sarvam variables: https://docs.sarvam.ai/voice-agents/build/variables-personalization
- Sarvam call transfer: https://docs.sarvam.ai/voice-agents/build/tools/call-transfer
- Sarvam recordings: https://docs.sarvam.ai/voice-agents/monitor/call-recordings
- Sarvam Analytics API: https://docs.sarvam.ai/voice-agents/api/analytics/overview
- Vobiz recording API: https://www.vobiz.ai/docs/call/record-calls/start-recording
- Vobiz callback signatures: https://www.vobiz.ai/docs/concepts/validating-callbacks
- Vobiz Node SDK: https://www.vobiz.ai/docs/integrations/node-sdk
- Vobiz India coverage and number rules: https://www.vobiz.ai/coverage/in/index.md
- Vobiz 140/160 provisioning: https://www.vobiz.ai/docs/best-practices/did-provisioning
- TRAI TCCCPR amendment 2025: https://trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf
- TRAI press release 11/2025: https://trai.gov.in/sites/default/files/2025-02/PR_No.11of2025.pdf
- TRAI TCCCPR Third Amendment 2026 (18 Sep 2026): https://trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf
- TRAI press release 119/2026: https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf
- TRAI Direction on the 1601-series, 27 Nov 2026 (Annexure-II): https://www.trai.gov.in/sites/default/files/2026-11/Direction_27112026.pdf
- TRAI press release 164/2026 (1601-series eligibility): https://trai.gov.in/sites/default/files/2026-11/PR_No164of2026.pdf
- Vobiz India number series (91, 140, 160): https://www.vobiz.ai/coverage/in/index.md
- Vobiz Dial XML: https://www.vobiz.ai/docs/xml/dial
- Vobiz recording: https://www.vobiz.ai/docs/recording
- DPDP Act 2023: https://egazette.gov.in/WriteReadData/2023/248045.pdf
- Call recording law in India: https://www.sonexlabs.com/blog/is-call-recording-legal-india
- Google Play call-recording restriction: https://support.google.com/googleplay/android-developer/answer/16558241
- Exchange RBAC for Applications: https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac
- SMTP AUTH retirement: https://techcommunity.microsoft.com/blog/exchange/updated-exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835
- Graph create event: https://learn.microsoft.com/en-us/graph/api/calendar-post-events
- Better Auth admin plugin: https://better-auth.com/docs/plugins/admin
- Better Auth 2FA: https://better-auth.com/docs/plugins/2fa
- OWASP Authentication Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
- n8n MCP server: https://docs.n8n.io/connect/connect-to-n8n-mcp-server
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Lightsail pricing: https://aws.amazon.com/lightsail/pricing/
- Apify Google Maps Scraper: https://apify.com/compass/crawler-google-places/pricing
- pnpm installation: https://pnpm.io/installation
- Docker Desktop Windows requirements: https://docs.docker.com/desktop/setup/install/windows-install/
