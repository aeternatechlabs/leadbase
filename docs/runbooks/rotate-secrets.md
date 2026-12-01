# Rotate secrets

Secrets live only in `backend/.env` locally and `/opt/leadbase/.env` on the server (root, 600). Development and production use different values. Never paste them into chat, tickets or commits.

## Setting a value on the server

In the Lightsail browser terminal, paste this as **one line**, with `NAME` replaced by the variable. It asks for the value without showing it, and replaces that one line:

```bash
k=NAME; read -rsp "$k (hidden): " v; echo; sudo env K="$k" V="$v" awk 'BEGIN{FS=OFS="="} $1==ENVIRON["K"] {print $1, ENVIRON["V"]; next} {print}' /opt/leadbase/.env | sudo tee /opt/leadbase/.env.new >/dev/null && sudo mv /opt/leadbase/.env.new /opt/leadbase/.env && sudo chmod 600 /opt/leadbase/.env; unset v; history -c; echo "saved $k ($(sudo sed -n "s/^$k=//p" /opt/leadbase/.env | tr -d '\n' | wc -c) chars)"
```

Then recreate the app containers so they read it:

```bash
sudo docker compose -p leadbase -f /opt/leadbase/docker-compose.yml --env-file /opt/leadbase/state/release.env up -d --force-recreate leadbase-api leadbase-worker
```

Internal secrets are generated on the server, never typed: `openssl rand -base64 48 | tr -d '\n=+/' | cut -c1-48`, written straight into the file as `infra/scripts/init-env.sh` does.

## Microsoft client secret (`MS_CLIENT_SECRET`, 24 months)

Production has its own secret, `leadbase-prod` (created 1 Dec 2026, expires December 2028).

1. Entra admin centre → App registrations → Leadbase CRM → Certificates & secrets → New client secret, 24 months.
2. Copy the **Value** (not the Secret ID) into the env file.
3. Recreate the containers. Check sign-in and an invite email.
4. Delete the old secret in Entra.

## `BETTER_AUTH_SECRET`

Rotating it signs everyone out and makes the break-glass TOTP secret and backup codes unreadable.

1. Generate a new value on the server (above).
2. Recreate the containers.
3. Run the break-glass command again ([Admin accounts](admin-accounts.md)) and update the authenticator app.

## `WEBSITE_FORM_SECRET`

Shared by Leadbase and the website's server. It signs `/webhooks/website-form`.

1. Generate a new value on the server (above) and recreate the containers.
2. Copy it to the website host without chat. In the browser terminal run `sudo sed -n 's/^WEBSITE_FORM_SECRET=//p' /opt/leadbase/.env`, select and copy the value, and paste it into Vercel → Project → Settings → Environment Variables → `WEBSITE_FORM_SECRET` (Production). Then run `clear; history -c` in the terminal and `Set-Clipboard -Value $null` on the laptop.
3. Redeploy the website. Until both sides have the new value, signatures fail and the post is rejected. The enquiry email still goes out, so no enquiry is lost, but those enquiries must be entered in Leadbase by hand.
4. Send a test enquiry from the website and check it appears under Leads.

## `META_VERIFY_TOKEN`, `SARVAM_WEBHOOK_TOKEN`

Generated on the server. After changing one, update the provider: Meta → WhatsApp → Configuration → Verify token (then verify the callback again); for Sarvam, the agent's on-start URL and the stored webhook config (`/webhooks/sarvam/<token>/…`).

## Provider keys (Meta, Gemini, Sarvam, Vobiz, R2)

Create the new key in the provider's console, set it on the server (above), recreate the containers, check Settings → Integrations → Test, then revoke the old key.

R2 has two tokens on the server, each limited to one bucket: `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` for `leadbase-prod-files`; `R2_BACKUPS_ACCESS_KEY_ID` and `R2_BACKUPS_SECRET_ACCESS_KEY` for `leadbase-prod-backups`. After rotating the backups token, run `sudo systemctl start leadbase-backup` and check `sudo /opt/leadbase/bin/restore.sh list`.

## `POSTGRES_PASSWORD`

It is in `/opt/leadbase/postgres.env` and inside `DATABASE_URL`. Change it in the database first (`sudo docker exec -it leadbase-postgres psql -U leadbase -c '\password leadbase'`), then in both files, then recreate the containers.

## GitHub secrets

- `DEPLOY_SSH_KEY`: make a new ed25519 key on the laptop and replace the one line in `/home/deploy/.ssh/authorized_keys`, keeping the `restrict,command="/opt/leadbase/bin/deploy-entry.sh"` prefix. Update the secret, then delete the laptop copy of the private key.
- `CLOUDFLARE_API_TOKEN`: roll it in Cloudflare → My Profile → API Tokens, then update the secret.

## Backup key (`BACKUP_AGE_PUBLIC_KEY`)

Generate a new pair offline with `age-keygen`, set the public key on the server and run a backup. Keep the old private key until every backup made with it has expired (366 days, because of the monthly copies).

## Break-glass password

Run the break-glass command again. It replaces the password, TOTP secret and backup codes, and ends the account's sessions.
