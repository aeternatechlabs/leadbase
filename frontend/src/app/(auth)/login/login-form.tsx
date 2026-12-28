"use client";

import { Button } from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AuthCard, MicrosoftLogo } from "@/components/auth-card";
import { InlineAlert } from "@/components/inline-alert";
import { ApiError } from "@/lib/api";
import { startMicrosoftSignIn, useMe } from "@/lib/auth";
import { signInErrorMessage } from "@/lib/auth-errors";

export function LoginForm() {
  const params = useSearchParams();
  const router = useRouter();
  const me = useMe();
  const direct = params.get("start") === "microsoft" && !params.has("error");
  const started = useRef(false);
  const [pending, setPending] = useState(direct);
  const [error, setError] = useState<string | null>(signInErrorMessage(params.get("error")));

  function showFailure(err: unknown) {
    setPending(false);
    setError(err instanceof ApiError ? err.message : "Sign-in didn't start. Please try again.");
  }

  useEffect(() => {
    if (me.data) {
      router.replace("/home/");
      return;
    }
    if (!direct || me.isPending || started.current) return;
    started.current = true;
    // Consume the intent before leaving so back, reload and errors never retry automatically.
    window.history.replaceState(window.history.state, "", "/login/");
    void startMicrosoftSignIn().catch(showFailure);
  }, [direct, me.data, me.isPending, router]);

  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) setPending(false);
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  async function signIn() {
    setPending(true);
    setError(null);
    await startMicrosoftSignIn().catch(showFailure);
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
      <p className="text-sm text-text-muted">
        Use your company account or the Microsoft account you were invited with.
      </p>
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
