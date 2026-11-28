# Admin accounts

## First admins (MASTER-PLAN §8.1)

The CEO and the owner are seeded by a server command. They then sign in with Microsoft; the account links because the email matches.

```powershell
pnpm --filter @leadbase/backend cli seed-admins ravi.m@aeternatechlabs.com arun.s@aeternatechlabs.com
```

Running it again is safe: it makes the listed people active Admins again. Production uses the same command on the server (Phase 3).

At least one active Admin who signs in with Microsoft must always exist. The API refuses to demote or deactivate the last one.

## Break-glass admin (Microsoft outages only)

One local account with a password and TOTP. Every use is written to the audit log and emailed to the other admins.

Create it, or rotate its password, TOTP secret and backup codes, in an interactive terminal:

```powershell
pnpm --filter @leadbase/backend cli break-glass breakglass@aeternatechlabs.com
```

- The password is typed twice and never shown. Use 16+ characters from a password manager.
- The command prints an `otpauth://` URI once. Add it to an authenticator app, then clear the terminal.
- It prints 10 one-time backup codes once. Store them offline with the password, not in chat or email.
- The email does not need a mailbox; it only identifies the account.

Sign in at `/login/break-glass/`. This account cannot use Microsoft sign-in, and Microsoft accounts cannot use the password form.

## Removing access

Settings → Users → ⋯ → Deactivate and sign out. Sessions end at once. Users are never deleted. Disabling the person in Microsoft 365 also blocks new sign-ins.
