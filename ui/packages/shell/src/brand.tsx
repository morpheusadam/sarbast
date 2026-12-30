import { capQuery, useCoreClient } from "@sarbast/client-core";
import { useModules } from "@sarbast/sdk";
import { cn } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";

/** The Sarbast mark on its own, in the text colour: two halves of one ring held by a pillar, like a book in balance. */
export function BrandGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 256 256" aria-hidden className={className} fill="currentColor">
      <path d="M102 203.08A96 78 0 0 1 114 50.83V83.36A58 46 0 0 0 102 169.12ZM154 52.92A96 78 0 0 1 142 205.17V172.64A58 46 0 0 0 154 86.88ZM92 22H164V42H143V214H164V234H92V214H113V42H92Z" />
    </svg>
  );
}

/** The mark on its navy tile, as in the program icon. Decorative; the name is always next to it. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--navy-700) text-(--gold-300)",
        className,
      )}
    >
      <BrandGlyph className="size-[86%]" />
    </span>
  );
}

/** The mark inside the app: a Sales & Inventory shop that uploaded its logo sees that instead. */
export function CompanyMark({ className }: { className?: string }) {
  const shop = useModules().profile?.id === "inventory";
  const logo = useQuery({ ...capQuery(useCoreClient(), "core.art.get", {}), enabled: shop }).data?.logo;
  if (!shop || !logo) return <BrandMark className={className} />;
  return (
    <img
      src={logo}
      alt=""
      data-testid="brand-logo"
      className={cn("size-8 shrink-0 rounded-lg bg-white object-contain p-0.5", className)}
    />
  );
}
