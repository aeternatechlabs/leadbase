import localFont from "next/font/local";

// Keep production fonts local so builds do not depend on Google Fonts access.
// Inter for all text; optical sizing switches to its display shapes at heading sizes.
export const inter = localFont({
  src: "./fonts/inter-latin-var.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
});

export const jetbrains = localFont({
  src: "./fonts/jetbrains-mono-latin-var.woff2",
  weight: "400 500",
  style: "normal",
  variable: "--font-jetbrains",
  display: "swap",
});

export const fontVariables = `${inter.variable} ${jetbrains.variable}`;
