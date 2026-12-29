import { useT } from "@sarbast/i18n";
import { Link } from "@tanstack/react-router";
import { Globe } from "lucide-react";
import { useCoreQuery } from "../lib";
import { useShop } from "../shop";
import { useSeesCost } from "./staff";

/** One line saying that customers wait for an answer; nothing when none do. */
export function PortalWaiting() {
  const t = useT();
  const shop = useShop();
  // customers' claims are answered by the owner
  const full = useSeesCost();
  const counts = useCoreQuery("core.portal.counts", {}, shop && full).data;
  if (!counts || !(counts.claims || counts.registrations)) return null;
  return (
    <Link
      to="/portal"
      className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-primary bg-card p-3 text-body"
      data-testid="portal-waiting"
    >
      <Globe aria-hidden className="size-5 text-primary" />
      {counts.claims ? <span>{t("core.portal.waiting_claims", { count: counts.claims })}</span> : null}
      {counts.registrations ? <span>{t("core.portal.waiting_signups", { count: counts.registrations })}</span> : null}
      <span className="ms-auto text-primary underline">{t("core.portal.review")}</span>
    </Link>
  );
}
