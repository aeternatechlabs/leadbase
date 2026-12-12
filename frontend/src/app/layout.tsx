import type { Metadata } from "next";
import { fontVariables } from "./fonts";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Leadbase", template: "%s · Leadbase" },
  description: "Aeterna Tech Labs CRM",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The scrollbar's space is always kept, so a list growing past the window height doesn't
    // move the page sideways.
    <html lang="en" className={`${fontVariables} h-full antialiased [scrollbar-gutter:stable]`}>
      <body className="flex min-h-full flex-col bg-bg text-text">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
