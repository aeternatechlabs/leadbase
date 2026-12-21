"use client";

import { Button, Skeleton } from "@leadbase/ui";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { AuthCard, MicrosoftLogo } from "@/components/auth-card";
import { InlineAlert } from "@/components/inline-alert";
import { ApiError, api } from "@/lib/api";
import { startMicrosoftSignIn } from "@/lib/auth";

type InviteCheck = { email: string; role: string; expiresAt: string };

export function InviteAccept() {
  const token = useSearchParams().get("token") ?? "";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Stores the token in an HttpOnly cookie for the Microsoft callback and returns who it is for.
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api<InviteCheck>("/api/invites/accept", { method: "POST", body: { token } }),
    enabled: token.length > 0,
    retry: false,
    staleTime: Infinity,
  });

  async function signIn(email: string) {
    setPending(true);
    setError(null);
    try {
      await startMicrosoftSignIn({ loginHint: email });
    } catch (err) {
      setPending(false);
      setError(err instanceof ApiError ? err.message : "Sign-in didn't start. Please try again.");
    }
  }

  if (!token || invite.isError) {
    return (
      <AuthCard
        title="This invite can't be used"
        footer={
          <Link
            href="/login/"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Go to sign in
          </Link>
        }
      >
        <InlineAlert>
          {invite.error instanceof ApiError
            ? invite.error.message
            : "This invite link is invalid or has expired. Ask an admin for a new one."}
        </InlineAlert>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Accept your invite">
      {invite.isPending ? (
        <div role="status" className="space-y-2">
          <span className="sr-only">Checking invite</span>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : (
        <>
          <p className="text-sm text-text">
            You have been invited to Leadbase as{" "}
            <strong className="font-semibold">{invite.data.role}</strong>.
          </p>
          <p className="mt-2 text-sm text-text-muted">
            Sign in with <span className="font-mono text-13 text-text">{invite.data.email}</span>.
            Other accounts will not be accepted.
          </p>
          {error ? <InlineAlert className="mt-4">{error}</InlineAlert> : null}
          <Button
            variant="secondary"
            size="lg"
            className="mt-6 w-full"
            onClick={() => void signIn(invite.data.email)}
            disabled={pending}
          >
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : <MicrosoftLogo />}
            {pending ? "Opening Microsoft…" : "Sign in with Microsoft"}
          </Button>
        </>
      )}
    </AuthCard>
  );
}
