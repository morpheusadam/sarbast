import { PrintPortal as Portal } from "@sotun/kit/react";
import type { ReactNode } from "react";

/**
 * Content that exists only on paper: while it is mounted, printing the page
 * prints this and nothing else (see the print rule in globals.css).
 */
export function PrintPortal({ children }: { children: ReactNode }) {
  return <Portal className="hidden print:block">{children}</Portal>;
}
