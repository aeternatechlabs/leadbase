import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Teach tailwind-merge about the custom 13px step so `text-13` and `text-sm` conflict.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["13"] }] } },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
