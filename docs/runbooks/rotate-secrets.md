# Rotate secrets

Secrets live only in `backend/.env` locally and `/opt/leadbase/.env` on the server. Never paste them into chat, tickets or commits.

## Microsoft client secret (`MS_CLIENT_SECRET`, expires after 24 months)

1. Entra admin centre → App registrations → Leadbase CRM → Certificates & secrets → New client secret, 24 months.
2. Copy the **Value** (not the Secret ID) into the env file(s).
3. Restart the API. Check sign-in and an invite email.
4. Delete the old secret in Entra.

## `BETTER_AUTH_SECRET`

Rotating it signs everyone out and makes the break-glass TOTP secret and backup codes unreadable.

1. Generate 48 random bytes, base64url-encoded, straight into the env file.
2. Restart the API.
3. Run the break-glass command again ([Admin accounts](admin-accounts.md)) and update the authenticator app.

## `WEBSITE_FORM_SECRET`

Shared by Leadbase and the website's server. It signs `/webhooks/website-form`.

1. Generate 32 random bytes, base64url-encoded, straight into Leadbase's env file.
2. Put the same value in the website host's `WEBSITE_FORM_SECRET` (Vercel → Project → Settings → Environment Variables). Copy it from server to server. Never paste it into chat.
3. Restart the Leadbase API and redeploy the website. Until both have the new value, signatures fail and the post is rejected. The enquiry email still goes out, so no enquiry is lost, but those enquiries must be entered in Leadbase by hand.
4. Send a test enquiry from the website and check it appears under Leads.

## Break-glass password

Run the break-glass command again. It replaces the password, TOTP secret and backup codes, and ends the account's sessions.

Server steps for every secret are added in Phase 3.
