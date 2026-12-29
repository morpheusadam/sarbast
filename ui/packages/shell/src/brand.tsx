import { capQuery, useCoreClient } from "@sarbast/client-core";
import { useModules } from "@sarbast/sdk";
import { cn } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";

/**
 * The Sarbast mark: a stacked ledger / ingot shape. A Sales & Inventory shop that uploaded its
 * logo sees that instead. Decorative; the name is always next to it.
 */
export function BrandMark({ className }: { className?: string }) {
  const shop = useModules().profile?.id === "inventory";
  const logo = useQuery({ ...capQuery(useCoreClient(), "core.art.get", {}), enabled: shop }).data?.logo;
  if (shop && logo) {
    return (
      <img
        src={logo}
        alt=""
        data-testid="brand-logo"
        className={cn("size-8 shrink-0 rounded-lg bg-white object-contain p-0.5", className)}
      />
    );
  }
  return <BrandSymbol className={className} />;
}

/** The mark alone. The sign-in gate shows it before there is a server connection to ask for a logo. */
export function BrandSymbol({ className }: { className?: string }) {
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
