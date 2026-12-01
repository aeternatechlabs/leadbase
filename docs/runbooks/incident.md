# Incident response

## First checks

1. Open `https://leadbase-api.aeternatechlabs.com/ready` and `https://leadbase.aeternatechlabs.com/login/`. UptimeRobot emails the admins when either is down.
2. Lightsail console: the instance is running and both status checks passed. Connect opens the browser terminal.
3. In the browser terminal:

```bash
sudo docker ps -a                                   # all four Up; api (healthy)
curl -s http://127.0.0.1:4000/ready
sudo docker logs --tail 100 leadbase-api
sudo docker logs --tail 100 leadbase-worker
sudo docker logs --tail 50 leadbase-caddy
free -h; df -h /                                    # memory, swap and disk
cat /opt/leadbase/state/release.env                 # which release is live
```

## Common cases

| Symptom                                           | Likely cause                                 | Fix                                                                                                                                                                  |
| ------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare error 521 or 522                       | Caddy is down, or the server is              | `sudo docker start leadbase-caddy`; reboot from the Lightsail console if the terminal does not open                                                                  |
| Cloudflare error 526                              | Origin certificate invalid (it runs to 2041) | Create a new Origin CA certificate for `leadbase-api.aeternatechlabs.com`, replace `/opt/leadbase/certs/origin.{pem,key}`, then `sudo docker restart leadbase-caddy` |
| 502 from Caddy                                    | API down                                     | `sudo docker logs leadbase-api`. Usually a bad `.env` value: the API names the variable, never the value. Fix it and recreate the containers ([Deploy](deploy.md))   |
| `/ready` returns 503                              | Database down                                | `sudo docker logs leadbase-postgres`; `sudo docker start leadbase-postgres`                                                                                          |
| A release misbehaves                              |                                              | [Rollback](rollback.md)                                                                                                                                              |
| Data lost or damaged                              |                                              | [Restore](restore.md)                                                                                                                                                |
| Disk full                                         | Docker build cache                           | `sudo docker builder prune -af`. Don't run `docker image prune -a`: it deletes the previous image that rollback needs. Container logs are capped at 10 MB × 5 each.  |
| WhatsApp, call results or recordings not arriving | Worker down, or a webhook points elsewhere   | Check the worker log. Meta, Sarvam and Vobiz must call `https://leadbase-api.aeternatechlabs.com/webhooks/…`; Settings → Integrations shows each provider's status   |

Webhooks and jobs are kept in the database: if the worker is down, nothing is lost and it catches up when it starts.

## Access

- Admin access is the Lightsail browser terminal (Lightsail's signed certificate, no long-lived key).
- GitHub's `deploy` key can only run the deploy command. To cut it off at once: `sudo truncate -s0 /home/deploy/.ssh/authorized_keys`.
- If the browser terminal stops working after an SSH change, `/etc/ssh/sshd_config` must keep `TrustedUserCAKeys /etc/ssh/lightsail_instance_ca.pub` (see `bootstrap-server.sh`).

## Security incidents

- **Suspected account compromise:** Settings → Users → Deactivate and sign out (sessions end at once). Disable the account in Microsoft 365. Review the audit log, filtered by Sign-ins.
- **Unexpected break-glass use:** the other admins get an email. Rotate the break-glass password ([Admin accounts](admin-accounts.md)) and review the audit log.
- **A leaked secret:** rotate it at once ([Rotate secrets](rotate-secrets.md)).
- **Suspected server compromise:** take a Lightsail snapshot for evidence. Rotate every secret in `/opt/leadbase/.env` and the GitHub secrets. Build a new instance with `bootstrap-server.sh`, and restore the latest backup from before the compromise.
- **Personal-data breach:** record it in the breach log (Settings → Compliance) and follow the DPDP Act notification steps in MASTER-PLAN §3.2.
