import { useEffect, useRef } from "react";

/**
 * Remember the element that had focus when `open` turned true and give focus back to it when `open`
 * turns false (only if focus was lost to the page body), so keyboard users land where they were.
 */
export function useFocusReturn(open: boolean): void {
  const origin = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      const el = document.activeElement;
      origin.current = el instanceof HTMLElement && el !== document.body ? el : null;
      return;
    }
    const back = origin.current;
    origin.current = null;
    if (back && back.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus();
  }, [open]);
}
