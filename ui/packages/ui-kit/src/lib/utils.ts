import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Our type-scale tokens (`--text-*`) are sizes. Without this, `text-body` is read
// as a colour and silently drops `text-primary-foreground` on the same element.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["body", "caption", "display", "h1", "h2", "h3", "small"] } },
});

/** Merge Tailwind class lists; later classes win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
