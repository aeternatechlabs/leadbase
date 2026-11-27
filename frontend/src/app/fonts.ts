import { Fraunces, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";

// Self-hosted at build time by next/font, Latin subset only (MASTER-PLAN §9).
export const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

// Display headings only: one weight with optical sizing.
export const fraunces = Fraunces({
  subsets: ["latin"],
  weight: "variable",
  axes: ["opsz"],
  variable: "--font-fraunces",
  display: "swap",
});

export const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-jetbrains",
  display: "swap",
});

export const fontVariables = `${jakarta.variable} ${fraunces.variable} ${jetbrains.variable}`;
