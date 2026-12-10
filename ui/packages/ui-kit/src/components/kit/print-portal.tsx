import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Content that exists only on paper: while it is mounted, printing the page
 * prints this and nothing else (see the print rule in globals.css).
 */
export function PrintPortal({ children }: { children: ReactNode }) {
  return createPortal(
    <div data-print-root className="hidden print:block">
      {children}
    </div>,
    document.body,
  );
}
