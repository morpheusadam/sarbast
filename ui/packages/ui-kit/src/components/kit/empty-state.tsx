import type { IconComponent } from "@sarbast/sdk";
import type { ReactNode } from "react";

/** Centred empty or not-yet-built state; text comes from the caller, already translated. */
export function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon?: IconComponent;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      {Icon ? <Icon aria-hidden className="size-10 text-muted-foreground" /> : null}
      <h2 className="text-h3 font-semibold">{title}</h2>
      {children ? <div className="max-w-prose text-muted-foreground">{children}</div> : null}
    </div>
  );
}
