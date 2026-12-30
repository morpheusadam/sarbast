import type { Company, Settings } from "@sarbast/client-core";
import { type Locale, setAppLocale, useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, Textarea, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, todayIso } from "../lib";
import { ArtPicker, useCompanyArt } from "../papers/art";
import { badEmail } from "../papers/checks";
import { Panel, Screen, SelectField, TextField } from "../ui";
import { CheckField, FormPage, Pair } from "./kit";

const LOCALES: readonly Locale[] = ["fa", "en", "ckb", "ar", "tr", "fr"];

/** The pages wait for the settings, so every field starts from what is saved. */
function WithSettings({ children }: { children: (settings: Settings) => ReactNode }) {
  const settings = useCoreQuery("core.settings.get", {}).data;
  return settings ? children(settings) : null;
}

function useSaved() {
  const toast = useToast();
  const errorText = useErrorText();
  return async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast.add({ title: done, type: "success" });
      return true;
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
      return false;
    }
  };
}

function Area({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium">
        {label}
      </label>
      <Textarea id={id} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function useCurrencies(settings: Settings) {
  const fmt = useFormat();
  return [...new Set([settings.profile.currency, "IRT", "USD"])].map((code) => ({
    value: code,
    label: fmt.currency(code),
  }));
}

function GeneralForm({ settings }: { settings: Settings }) {
  const t = useT();
  const locale = useLocale();
  const saved = useSaved();
  const save = useCoreMutation("core.settings.save");
  const currencies = useCurrencies(settings);
  const art = useCompanyArt();
  const [company, setCompany] = useState<Company>(settings.company);
  const [currency, setCurrency] = useState(settings.profile.currency);
  const [taxOn, setTaxOn] = useState(Number(settings.profile.tax_rate_pct) > 0);
  const [rate, setRate] = useState<string>(settings.profile.tax_rate_pct);
  const [mode, setMode] = useState(settings.sales?.tax_mode ?? "line");
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<Company>) => setCompany((c) => ({ ...c, ...patch }));
  const colorId = useId();
  const nameError = tried && !company.name.trim() ? t("core.classic.office.required") : undefined;
  const emailError = badEmail(company.email) ? t("core.classic.office.bad_email") : undefined;

  const submit = () => {
    setTried(true);
    if (!company.name.trim() || badEmail(company.email)) return;
    void saved(async () => {
      await save.mutateAsync({ section: "company", value: company });
      await save.mutateAsync({
        section: "profile",
        value: { ...settings.profile, currency, tax_rate_pct: (taxOn ? rate.trim() || "0" : "0") as never },
      });
      await save.mutateAsync({ section: "sales", value: { ...settings.sales, tax_mode: mode } });
    }, t("core.classic.office.general_saved"));
  };

  return (
    <FormPage
      title={t("core.classic.office.general")}
      subtitle={t("core.classic.office.general_hint")}
      submitLabel={t("core.classic.office.save_settings")}
      cancelTo="/"
      pending={save.isPending}
      onSubmit={submit}
      testId="classic-general"
    >
      <h2 className="font-semibold">{t("core.classic.office.account_info")}</h2>
      <TextField
        label={t("core.classic.office.account_name")}
        value={company.name}
        onChange={(name) => set({ name })}
        error={nameError}
        required
      />
      <Pair>
        <TextField
          label={t("core.classic.phone")}
          value={company.phone}
          onChange={(phone) => set({ phone })}
          dir="ltr"
        />
        <TextField
          label={t("core.classic.email")}
          value={company.email ?? ""}
          onChange={(email) => set({ email })}
          error={emailError}
          dir="ltr"
        />
      </Pair>
      {settings.profile.currency_locked ? (
        <TextField
          label={t("core.classic.currency")}
          value={currencies.find((c) => c.value === currency)?.label ?? currency}
          onChange={setCurrency}
          hint={t("core.classic.office.currency_locked")}
          disabled
        />
      ) : (
        <SelectField
          label={t("core.classic.currency")}
          value={currency}
          onChange={setCurrency}
          options={currencies}
          required
        />
      )}
      <Area label={t("core.classic.address")} value={company.address} onChange={(address) => set({ address })} />
      <h2 className="font-semibold">{t("core.classic.office.tax")}</h2>
      <CheckField label={t("core.classic.office.tax_on")} checked={taxOn} onChange={setTaxOn} />
      <Pair>
        <TextField label={t("core.classic.office.tax_rate")} value={rate} onChange={setRate} inputMode="decimal" />
        <SelectField
          label={t("core.classic.office.tax_mode")}
          value={mode}
          onChange={(v) => setMode(v as "line" | "invoice")}
          options={[
            { value: "line", label: t("core.classic.office.tax_line") },
            { value: "invoice", label: t("core.classic.office.tax_invoice") },
          ]}
        />
      </Pair>
      <h2 className="font-semibold">{t("core.classic.office.brand")}</h2>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={colorId} className="text-small font-medium">
          {t("core.classic.office.brand_color")}
        </label>
        <input
          id={colorId}
          type="color"
          className="h-10 w-20 rounded-md border bg-card"
          value={company.brand_color || "#003366"}
          onChange={(e) => set({ brand_color: e.target.value })}
        />
      </div>
      <ArtPicker kind="logo" value={art.logo} />
      <SelectField
        label={t("shell.prefs.language")}
        value={locale}
        onChange={(v) => setAppLocale(v as Locale)}
        options={LOCALES.map((l) => ({ value: l, label: t(`shell.lang.${l}`) }))}
      />
    </FormPage>
  );
}

export function ClassicGeneral() {
  return <WithSettings>{(settings) => <GeneralForm settings={settings} />}</WithSettings>;
}

function RatesForm({ settings }: { settings: Settings }) {
  const t = useT();
  const fmt = useFormat();
  const saved = useSaved();
  const save = useCoreMutation("core.settings.save");
  const setRateNow = useCoreMutation("core.rate.set");
  const currencies = useCurrencies(settings);
  const base = settings.profile.currency;
  const company = settings.company.name;
  const now =
    settings.rates.filter((r) => r.code === "USD").sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]
      ?.rate ?? "";
  const [currency, setCurrency] = useState(base);
  const [rate, setRate] = useState<string>(now);

  const submit = async () => {
    if (currency !== base) {
      const done = await saved(
        () => save.mutateAsync({ section: "profile", value: { ...settings.profile, currency } }),
        t("core.classic.office.currency_saved"),
      );
      if (!done) return;
    }
    if (currency !== "USD" && rate.trim() && rate.trim() !== now)
      await saved(
        () => setRateNow.mutateAsync({ code: "USD", rate: rate.trim() as never, date: todayIso() }),
        t("core.classic.office.rate_saved"),
      );
  };

  return (
    <Screen
      title={t("core.classic.office.currencies")}
      description={t("core.classic.office.currencies_hint", { name: company })}
      wide={false}
      testId="classic-rates"
    >
      <Panel title={t("core.classic.office.currencies")}>
        <ul className="flex flex-col divide-y">
          {currencies.map((c) => (
            <li key={c.value} className="flex items-center justify-between gap-3 py-2">
              <span>{c.label}</span>
              <span className="text-small text-muted-foreground">
                {t(c.value === base ? "core.classic.default" : "core.classic.active")}
              </span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t("core.classic.office.default_currency_title")}>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {settings.profile.currency_locked ? (
            <TextField
              label={t("core.classic.office.default_currency")}
              value={fmt.currency(base)}
              onChange={setCurrency}
              hint={t("core.classic.office.currency_locked")}
              disabled
            />
          ) : (
            <SelectField
              label={t("core.classic.office.default_currency")}
              value={currency}
              onChange={setCurrency}
              options={currencies}
            />
          )}
          {currency === "USD" ? null : (
            <TextField
              label={t("core.classic.office.dollar_rate", { currency: fmt.currency(currency) })}
              value={rate}
              onChange={setRate}
              inputMode="decimal"
              hint={t("core.classic.office.dollar_rate_hint")}
            />
          )}
          <p className="text-small text-muted-foreground">{t("core.classic.office.currencies_note")}</p>
          <Button type="submit" className="self-start" data-testid="form-save">
            {t("core.classic.office.save")}
          </Button>
        </form>
      </Panel>
    </Screen>
  );
}

export function ClassicRates() {
  return <WithSettings>{(settings) => <RatesForm settings={settings} />}</WithSettings>;
}

const PRINT_TICKS = ["show_logo", "show_signatures", "show_stamp", "show_phone", "show_address"] as const;

function PrintForm({ settings }: { settings: Settings }) {
  const t = useT();
  const navigate = useNavigate();
  const saved = useSaved();
  const save = useCoreMutation("core.settings.save");
  const art = useCompanyArt();
  const [print, setPrint] = useState(settings.print);
  return (
    <Screen title={t("core.classic.office.print")} description={t("core.classic.office.print_hint")} wide={false}>
      <form
        className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-6"
        data-testid="classic-print"
        onSubmit={(e) => {
          e.preventDefault();
          void saved(() => save.mutateAsync({ section: "print", value: print }), t("core.classic.office.print_saved"));
        }}
      >
        <Pair>
          <ArtPicker kind="signature" value={art.signature} />
          <ArtPicker kind="stamp" value={art.stamp} />
        </Pair>
        <fieldset className="flex flex-col gap-1">
          <legend className="font-semibold">{t("core.classic.office.print_show")}</legend>
          {PRINT_TICKS.map((key) => (
            <CheckField
              key={key}
              label={t(`core.classic.office.${key}`)}
              checked={print[key] !== false}
              onChange={(on) => setPrint((p) => ({ ...p, [key]: on }))}
            />
          ))}
        </fieldset>
        <Area
          label={t("core.classic.office.footer_note")}
          value={print.footer_note}
          onChange={(footer_note) => setPrint((p) => ({ ...p, footer_note }))}
        />
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="submit" disabled={save.isPending} data-testid="form-save">
            {t("core.classic.office.save_settings")}
          </Button>
          <Button type="button" variant="outline" onClick={() => void navigate({ to: "/sales" })}>
            {t("core.classic.office.back_to_invoices")}
          </Button>
        </div>
      </form>
    </Screen>
  );
}

export function ClassicPrint() {
  return <WithSettings>{(settings) => <PrintForm settings={settings} />}</WithSettings>;
}
