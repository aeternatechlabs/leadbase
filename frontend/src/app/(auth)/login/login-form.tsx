"use client";

import { Button } from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthCard, MicrosoftLogo } from "@/components/auth-card";
import { InlineAlert } from "@/components/inline-alert";
import { ApiError } from "@/lib/api";
import { startMicrosoftSignIn, useMe } from "@/lib/auth";
import { signInErrorMessage } from "@/lib/auth-errors";

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const me = useMe();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(signInErrorMessage(params.get("error")));

  useEffect(() => {
    if (me.data) router.replace("/home/");
  }, [me.data, router]);

  async function signIn() {
    setPending(true);
    setError(null);
    try {
      await startMicrosoftSignIn();
    } catch (err) {
      setPending(false);
      setError(err instanceof ApiError ? err.message : "Sign-in didn't start. Please try again.");
    }
  }

  return (
    <AuthCard
      title="Sign in"
      footer={
        <>
          Microsoft unavailable?{" "}
          <Link
            href="/login/break-glass/"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Emergency admin access
          </Link>
        </>
      }
    >
      <p className="text-sm text-text-muted">Use your Aeterna Tech Labs Microsoft 365 account.</p>
      {error ? <InlineAlert className="mt-4">{error}</InlineAlert> : null}
      <Button
        variant="secondary"
        size="lg"
        className="mt-6 w-full"
        onClick={signIn}
        disabled={pending}
      >
        {pending ? <Loader2 aria-hidden className="animate-spin" /> : <MicrosoftLogo />}
        {pending ? "Opening Microsoft…" : "Sign in with Microsoft"}
      </Button>
      <p className="mt-6 text-13 text-text-muted">
        Leadbase is invite-only. Ask an admin if you need access.
      </p>
    </AuthCard>
  );
}
