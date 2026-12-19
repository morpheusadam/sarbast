import { useT } from "@sarbast/i18n";
import { cn } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";

type Step = "voucher" | "send" | "receive";

/** The lab round trip lives on three pages; this strip names them in order and links each one. */
export function LabFlow({ current }: { current: Step }) {
  const t = useT();
  const steps = [
    { id: "voucher", to: "/gold/vouchers", label: t("gold.lab.step_voucher") },
    { id: "send", to: "/gold/conversion", label: t("gold.lab.step_send") },
    { id: "receive", to: "/gold/assay", label: t("gold.lab.step_receive") },
  ] as const;
  return (
    <nav
      aria-label={t("gold.lab.title")}
      className="flex flex-wrap items-center gap-2 text-small"
      data-testid="lab-flow"
    >
      <span className="text-muted-foreground">{t("gold.lab.title")}</span>
      {steps.map((s, i) => (
        <Link
          key={s.id}
          to={s.to}
          data-step={s.id === current ? "current" : undefined}
          data-testid={`lab-flow-${s.id}`}
          className={cn(
            "rounded-full border px-3 py-1",
            s.id === current ? "border-primary bg-primary/10 font-medium" : "hover:bg-accent",
          )}
        >
          {i + 1}. {s.label}
        </Link>
      ))}
    </nav>
  );
}
