import { useFormat, useT } from "@sarbast/i18n";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@sarbast/ui-kit";
import { useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, todayIso } from "../lib";
import { useCompanyArt } from "../papers/art";
import { useClassic } from "../shop";
import { TextField } from "../ui";
import { YearSwitch } from "../years";

/** The dollar rate beside the year in the top bar. */
function ClassicRate() {
  const t = useT();
  const fmt = useFormat();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.settings.get", {}).data;
  const save = useCoreMutation("core.rate.set");
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const base = settings?.profile.currency;
  if (!base || base === "USD") return null;
  const rate = settings.rates
    .filter((r) => r.code === "USD")
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.rate;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setValue(rate ?? "");
      }}
    >
      <PopoverTrigger render={<Button variant="outline" size="sm" data-testid="classic-rate" />}>
        <span className="text-muted-foreground">{t("core.classic.office.dollar")}</span>
        {rate ? fmt.number(rate) : t("core.classic.office.set_rate")}
      </PopoverTrigger>
      <PopoverContent>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = value.trim();
            if (!clean) return;
            save.mutate({ code: "USD", rate: clean, date: todayIso() }, { onSuccess: () => setOpen(false) });
          }}
        >
          <TextField
            label={t("core.classic.office.today_rate", { currency: fmt.currency(base) })}
            value={value}
            onChange={setValue}
            inputMode="decimal"
            required
            hint={t("core.classic.office.rate_hint")}
          />
          <Button type="submit" disabled={save.isPending} data-testid="classic-rate-save">
            {t("core.classic.office.save")}
          </Button>
          {save.error ? (
            <p role="alert" className="text-small text-destructive">
              {errorText(save.error)}
            </p>
          ) : null}
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function ShopHeader() {
  const classic = useClassic();
  const { logo } = useCompanyArt();
  // the browser tab carries the shop's own logo, and ours again without one
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) return;
    icon.type = logo ? "" : "image/svg+xml";
    icon.href = logo || "/icon.svg";
  }, [logo]);
  return (
    <>
      {classic ? <ClassicRate /> : null}
      <YearSwitch />
    </>
  );
}
