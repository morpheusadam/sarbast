import type { PrintSettings } from "@sarbast/client-core";
import { cn } from "@sarbast/ui-kit";
import { type CSSProperties, type ReactNode, useCallback, useState } from "react";

/** The width of the paper itself in CSS pixels (96 per inch). */
const WIDTH: Record<PrintSettings["paper"], number> = { A4: 794, A5: 559, "80mm": 302 };

/** Shows a page at its real shape, shrunk to the room there is, so a phone never scrolls sideways. */
export function PaperFrame({ paper, children }: { paper: PrintSettings["paper"]; children: ReactNode }) {
  const [room, setRoom] = useState(0);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const watch = new ResizeObserver(([entry]) => setRoom(entry?.contentRect.width ?? 0));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  const width = WIDTH[paper];
  const zoom = room > 0 ? Math.min(1, room / width) : 1;
  return (
    <div ref={measure} className="w-full min-w-0">
      <div
        className={cn("mx-auto [zoom:var(--fit)] print:mx-0 print:!w-auto print:[zoom:1]")}
        style={{ "--fit": zoom, width } as CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
