import { Inter, JetBrains_Mono } from "next/font/google";

// Self-hosted at build time by next/font, Latin subset only (MASTER-PLAN §9).
// Inter for all text; optical sizing switches to its display shapes at heading sizes.
export const inter = Inter({
  subsets: ["latin"],
  weight: "variable",
  axes: ["opsz"],
  variable: "--font-inter",
  display: "swap",
});

export const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const fontVariables = `${inter.variable} ${jetbrains.variable}`;
