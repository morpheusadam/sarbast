import { cn } from "@sarbast/ui-kit";

/** The Sarbast mark: a stacked ledger / ingot shape. Decorative; the name is always next to it. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground",
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      >
        <path d="M4 15.5 12 19l8-3.5" />
        <path d="M4 11.5 12 15l8-3.5" />
        <path d="M12 4 4 7.5 12 11l8-3.5L12 4Z" fill="currentColor" fillOpacity="0.25" />
      </svg>
    </span>
  );
}
