# Website quote form → Leadbase

`website-form.patch` changes the quote form on aeternatechlabs.com (repo `aeterna-tech-labs`) as agreed in MASTER-PLAN §3.5 and §11.1. It was built and tested against `master` at `5942d66`.

## What it changes

- **"How should we reply?"**, a required choice: Phone call / WhatsApp / Email. A phone number is required for Phone call and WhatsApp.
- **The notice** under it, as plain text: _"Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time. Privacy policy"_.
- **An optional, unticked box**: _"Also send me occasional updates from Aeterna Tech Labs by email."_
- **A signed post to Leadbase** after the enquiry email has been sent. The Server Action signs `${timestamp}.${body}` with HMAC-SHA256 and `WEBSITE_FORM_SECRET`. Leadbase rejects a wrong signature or one older than 5 minutes, and ignores a repeated submission id. If the post fails, the enquiry email has already gone out, so no enquiry is lost.
- **"Chat on WhatsApp"**, a `wa.me` link in the contact section. It stays hidden until `NEXT_PUBLIC_WHATSAPP_NUMBER` is set (Phase 9).
- The enquiry email now also shows the reply choice and the updates box.
- The exact wording and its version live in `src/content/consent.ts`. **Change `version` whenever any of that text changes**, because Leadbase stores the text and version with every consent as evidence.

Files: `.env.example`, `src/content/consent.ts` (new), `src/lib/enquiry.ts`, `src/lib/leadbase.ts` (new), `src/lib/whatsapp.ts` (new), `src/components/forms/quote-form.tsx`, `src/components/forms/send-enquiry.ts`, `src/components/sections/quote-section.tsx`, `tests/enquiry.test.ts`, `tests/leadbase.test.ts` (new).

## Checked on the patched copy

| Check                                       | Result                                         |
| ------------------------------------------- | ---------------------------------------------- |
| `npm run format:check`, `lint`, `typecheck` | pass                                           |
| `npm test`                                  | 176 passed                                     |
| `npm run build`                             | pass                                           |
| `npm run test:e2e`                          | 215 passed, 21 skipped (the suite's own skips) |

## How to apply

In the website repo, on a new branch:

```powershell
cd C:\Workspace\LEADBASE-PROJECT\aeterna-tech-labs
git switch -c feat/leadbase-form
git apply ..\leadbase\docs\website-form\website-form.patch
npm ci
npm run lint; npm run typecheck; npm run format:check; npm test; npm run build; npm run test:e2e
git add -A
git commit -m "feat: add the reply choice, notice and leadbase post to the quote form"
```

Then push the branch, open a PR, and merge it the way the website repo usually does.

**Merge it at go-live (Phase 9), not before** (owner decision, 11 Dec 2026). The patch shows the Phone call and WhatsApp choices as soon as it is merged, but until the production WhatsApp number is live and "Team calls to real customers" is on, a customer who picks them gets no reply on that channel. Merge it on the day both are ready.

Before merging, two changes from the reply flow (MASTER-PLAN §11.1 steps 5–10) are still to be added to the patch:

- **The confirmation email names the chosen channel and number** (`src/lib/acknowledgement-email.ts`), instead of "a member of our team will contact you within 24 hours":
  - WhatsApp: "We'll message you on WhatsApp at … in a moment. If nothing arrives, reply to this email."
  - Phone call: "Our team will call you at … within one working day. If that number is wrong, reply to this email."
  - Email: "Our team will reply to this email address within one working day."
- **The updates box reads** "Also email me occasional news about Aeterna Tech Labs services. I can unsubscribe at any time." Bump `version` in `src/content/consent.ts` with it.

## When Leadbase is live (Phase 6)

Set these on the website's host (Vercel → Project → Settings → Environment Variables → Production), then redeploy:

| Variable              | Value                                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LEADBASE_FORM_URL`   | `https://leadbase-api.aeternatechlabs.com/webhooks/website-form` (the full endpoint; the form posts to exactly this URL)                                                              |
| `WEBSITE_FORM_SECRET` | The same value as `WEBSITE_FORM_SECRET` in Leadbase's server `.env` (`/opt/leadbase/.env`). Copy it from server to server. Never paste it into chat or a ticket, and never commit it. |

To copy the secret without chat: in the Lightsail browser terminal run `sudo sed -n 's/^WEBSITE_FORM_SECRET=//p' /opt/leadbase/.env`, select and copy the value, paste it into the Vercel field, then run `clear; history -c` in the terminal and `Set-Clipboard -Value $null` on the laptop.

Leave `NEXT_PUBLIC_WHATSAPP_NUMBER` empty until Phase 9.

To test: send an enquiry from the live site, choosing Phone call. In Leadbase it appears under Leads (source "Website form"), assigned to an on-duty colleague. The contact page shows the team-call and AI-call consents, each with the notice text and wording version.

## Privacy policy

The new notice links to `/privacy`. The policy update that names Leadbase's processors is drafted in Phase 9 (MASTER-PLAN §3.5).
