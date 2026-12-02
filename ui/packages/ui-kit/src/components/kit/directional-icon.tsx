import type { IconComponent } from "@sarbast/sdk";
import { cn } from "../../lib/utils";

/**
 * Renders an icon; when `mirror` is set it flips in RTL. Only direction-bearing
 * icons (back, forward, undo, list indent) mirror; clocks, checks and media do not (UXR-R08).
 */
export function DirectionalIcon({
  icon: Icon,
  mirror = false,
  className,
}: {
  icon: IconComponent;
  mirror?: boolean;
  className?: string;
}) {
  return <Icon aria-hidden className={cn("size-5 shrink-0", mirror && "rtl:-scale-x-100", className)} />;
}
