import type { ReactNode } from "react";
import { BrandLockup } from "./brand";

/** Centered card used by the sign-in, invite and break-glass screens. */
export function AuthCard({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center sm:py-12">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex justify-center sm:mb-8">
          <BrandLockup size="lg" />
        </div>
        <section
          aria-labelledby="auth-title"
          className="rounded-card border border-border bg-surface p-4 shadow-sm min-[420px]:p-6"
        >
          <h1
            id="auth-title"
            className="text-center text-2xl font-semibold leading-8 tracking-tight text-text break-words"
          >
            {title}
          </h1>
          <div className="mt-6">{children}</div>
        </section>
        {footer ? <div className="mt-6 text-center text-13 text-text-muted">{footer}</div> : null}
      </div>
    </main>
  );
}

export function MicrosoftLogo() {
  return (
    <svg aria-hidden width="18" height="18" viewBox="0 0 21 21">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}
