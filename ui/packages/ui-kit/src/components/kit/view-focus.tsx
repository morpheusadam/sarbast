import { Info } from "lucide-react";
import { useEffect } from "react";

const HIGHLIGHT = ["ring-2", "ring-primary", "rounded-lg", "transition-shadow", "motion-reduce:transition-none"];

/**
 * Deep-link helper: when `view` names an element carrying `data-view="<view>"`, scroll it into view and
 * outline it for a moment. A menu leaf links to `?view=<name>` and the page marks the matching region.
 */
export function useViewFocus(view: string | undefined, ready = true): void {
  useEffect(() => {
    if (!view || !ready) return;
    let el: Element | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      el = document.querySelector(`[data-view="${CSS.escape(view)}"]`);
      if (!el) return;
      el.scrollIntoView?.({ block: "center", behavior: "smooth" });
      el.classList.add(...HIGHLIGHT);
      timer = setTimeout(() => el?.classList.remove(...HIGHLIGHT), 2500);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer) clearTimeout(timer);
      el?.classList.remove(...HIGHLIGHT);
    };
  }, [view, ready]);
}

/** A notice for a menu entry whose feature is not built yet: says so and what to use meanwhile. */
export function PlannedNotice({ title, hint, testId }: { title: string; hint: string; testId?: string }) {
  return (
    <div
      role="status"
      data-testid={testId ?? "planned-notice"}
      className="flex items-start gap-3 rounded-lg border border-dashed bg-muted/50 p-4"
    >
      <Info aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
      <div className="flex flex-col gap-1">
        <p className="font-medium">{title}</p>
        <p className="text-small text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}
