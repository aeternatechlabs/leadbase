"use client";

import { Button, Field, Input } from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthCard } from "@/components/auth-card";
import { InlineAlert } from "@/components/inline-alert";
import { ApiError } from "@/lib/api";
import { breakGlassCode, breakGlassPassword, useSignedIn } from "@/lib/auth";

type Step = "password" | "code";

export function BreakGlassForm() {
  const signedIn = useSignedIn();
  const [step, setStep] = useState<Step>("password");
  const [useBackup, setUseBackup] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const res = await breakGlassPassword(String(form.get("email")), String(form.get("password")));
      if (res.twoFactorRedirect) setStep("code");
      else setError("This account can't sign in this way.");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status !== 0
          ? "Email or password is incorrect."
          : "Can't reach Leadbase.",
      );
    } finally {
      setPending(false);
    }
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setPending(true);
    setError(null);
    try {
      await breakGlassCode(code, useBackup ? "backup" : "totp");
      await signedIn();
    } catch {
      setPending(false);
      setError(
        useBackup
          ? "That backup code isn't valid."
          : "That code isn't valid. Check your authenticator app.",
      );
    }
  }

  return (
    <AuthCard
      title="Emergency admin access"
      footer={
        <Link
          href="/login/"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Back to Microsoft sign-in
        </Link>
      }
    >
      <InlineAlert tone="info">
        Only for Microsoft outages. Every use is recorded and the other admins are emailed.
      </InlineAlert>
      {error ? <InlineAlert className="mt-3">{error}</InlineAlert> : null}

      {step === "password" ? (
        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={(e) => void onPassword(e)}
          noValidate={false}
        >
          <Field id="bg-email" label="Email">
            <Input id="bg-email" name="email" type="email" autoComplete="username" required />
          </Field>
          <Field id="bg-password" label="Password">
            <Input
              id="bg-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </Field>
          <Button type="submit" size="lg" className="mt-2 w-full" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Continue
          </Button>
        </form>
      ) : (
        <form className="mt-6 flex flex-col gap-4" onSubmit={(e) => void onCode(e)}>
          <Field
            id="bg-code"
            label={useBackup ? "Backup code" : "6-digit code from your authenticator app"}
          >
            <Input
              id="bg-code"
              name="code"
              key={useBackup ? "backup" : "totp"}
              autoComplete="one-time-code"
              inputMode={useBackup ? "text" : "numeric"}
              pattern={useBackup ? undefined : "[0-9]{6}"}
              maxLength={useBackup ? 11 : 6}
              className="font-mono tracking-widest"
              required
              autoFocus
            />
          </Field>
          <Button type="submit" size="lg" className="mt-2 w-full" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Sign in
          </Button>
          <Button variant="link" className="self-center" onClick={() => setUseBackup((v) => !v)}>
            {useBackup ? "Use authenticator code" : "Use a backup code"}
          </Button>
        </form>
      )}
    </AuthCard>
  );
}
