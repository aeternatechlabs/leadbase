# Restore

## Backups

| What               | When                                | Where (R2 `leadbase-prod-backups`)                | Kept     |
| ------------------ | ----------------------------------- | ------------------------------------------------- | -------- |
| Nightly            | 01:30 IST (`leadbase-backup.timer`) | `daily/leadbase-<UTC time>.dump.age`              | 31 days  |
| Monthly            | the nightly backup on the 1st (IST) | `monthly/…`                                       | 366 days |
| Before each deploy | every backend deploy                | `pre-deploy/leadbase-<UTC time>-<sha12>.dump.age` | 31 days  |

Each is `pg_dump --format=custom`, encrypted with `age` to `BACKUP_AGE_PUBLIC_KEY` while it streams, so no plaintext dump touches the disk. The server cannot decrypt backups. Retention is enforced by R2 lifecycle rules on the three prefixes. A failed nightly backup emails `ALERT_EMAILS`.

Check them: `sudo /opt/leadbase/bin/restore.sh list`, or `sudo journalctl -u leadbase-backup --since yesterday`.

## The private key

The owner holds it offline (two copies, kept apart). The key file made by `age-keygen` has three lines; the restore needs **only the third**, which starts `AGE-SECRET-KEY-1` and is 74 characters. Before decrypting, `restore.sh` derives the public key from what was pasted and refuses unless it matches `BACKUP_AGE_PUBLIC_KEY`. The key is read at a hidden prompt, passed to `age` through a file descriptor, and never written to disk. **If both copies are lost, no backup can be decrypted**: generate a new pair, replace `BACKUP_AGE_PUBLIC_KEY` and take a backup at once.

## Restore test (monthly, and after any change to the backup scripts)

In the Lightsail browser terminal:

```bash
sudo /opt/leadbase/bin/restore.sh test latest; history -c
```

Paste the `AGE-SECRET-KEY-1…` line at the prompt, then clear the clipboard on the laptop (`Set-Clipboard -Value $null`). It downloads the backup, restores it into the scratch database `leadbase_restore_test`, compares table, migration and row counts with production, prints `RESTORE CHECK PASSED`, and drops the scratch database. A test of an older backup can differ in row counts; tables and migrations must match unless a deploy added a migration since.

First test: 1 Dec 2026, `daily/leadbase-20261201T092010Z.dump.age`, 43 tables, 8 migrations, all row counts equal. Passed.

## Restoring production (incident only)

1. Stop writes and decide which backup: `sudo /opt/leadbase/bin/restore.sh list`.
2. `sudo /opt/leadbase/bin/restore.sh production <key>`; paste the private key.
3. It restores into a new database, runs the same checks, then asks you to type `RESTORE PRODUCTION`. It stops the API and the worker, renames the live database to `leadbase_before_restore_<time>`, renames the restored one to `leadbase`, starts them and checks `/ready`.
4. If the backup is older than the live schema, deploy (or roll back to) the release that matches it first ([Rollback](rollback.md)).
5. Once everything is confirmed, drop the kept database: `sudo docker exec leadbase-postgres psql -U leadbase -d postgres -c 'DROP DATABASE leadbase_before_restore_<time>'`.
6. Record the incident ([Incident response](incident.md)).
