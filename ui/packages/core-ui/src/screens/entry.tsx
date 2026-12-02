import type { Company, CountryProfile } from "@sarbast/client-core";
import { dirOf, type Locale, locales, setAppLocale, useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button, cn, DirectionalIcon, PinPad, Stepper, Switch, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, Gem, LockKeyhole, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { SelectField, TextField } from "../ui";
import { PRESETS } from "./settings";

function EntryFrame({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  const locale = useLocale();
  return (
    <main dir={dirOf(locale)} className="grid min-h-dvh place-items-center bg-muted/40 p-4">
      <div
        className={cn(
          "flex w-full flex-col gap-6 rounded-2xl border bg-card p-6 text-card-foreground shadow-sm md:p-8",
          wide ? "max-w-2xl" : "max-w-sm",
        )}
      >
        {children}
      </div>
    </main>
  );
}

function LanguagePicker() {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="flex flex-wrap justify-center gap-1" role="radiogroup" aria-label={t("shell.prefs.language")}>
      {locales.map((l: Locale) => (
        <Button
          key={l}
          size="sm"
          variant={l === locale ? "secondary" : "ghost"}
          role="radio"
          aria-checked={l === locale}
          onClick={() => setAppLocale(l)}
        >
          {t(`shell.lang.${l}`)}
        </Button>
      ))}
    </div>
  );
}

const STEPS = ["company", "country", "edition", "done"] as const;

/** First-run wizard: company, country profile, edition (gold on/off), then the desk. */
export function SetupScreen() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const registry = useModules();
  const complete = useCoreMutation("core.setup.complete");
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const [company, setCompany] = useState<Company>({
    name: "",
    legal_name: "",
    tax_id: "",
    phone: "",
    address: "",
    city: "",
  });
  const [profile, setProfile] = useState<CountryProfile>({ preset: "krg", ...PRESETS.krg });
  const [gold, setGold] = useState(registry.isEnabled("gold"));
  const nameError = tried && !company.name.trim() ? t("core.error.company.name_required") : null;

  const next = () => {
    if (step === 0) {
      setTried(true);
      if (!company.name.trim()) return;
    }
    if (step === 2) {
      complete.mutate(
        { company, profile, gold },
        {
          onSuccess: () => {
            if (registry.all.some((m) => m.id === "gold")) registry.setEnabled("gold", gold);
            setStep(3);
          },
          onError: (e) => toast.add({ title: errorText(e), type: "error" }),
        },
      );
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  return (
    <EntryFrame wide>
      <div className="flex flex-col items-center gap-2 text-center">
        <LanguagePicker />
        <h1 className="text-h2 font-bold">{t("core.setup.title")}</h1>
        <p className="text-small text-muted-foreground">{t("core.setup.description")}</p>
      </div>
      <Stepper steps={STEPS.map((s) => t(`core.setup.step.${s}`))} current={step} />
      <div className="min-h-64" data-testid={`setup-step-${STEPS[step]}`}>
        {step === 0 ? (
          <div className="grid gap-4 md:grid-cols-2">
            <TextField
              className="md:col-span-2"
              label={t("core.settings.company.name")}
              value={company.name}
              onChange={(v) => setCompany((c) => ({ ...c, name: v }))}
              required
              error={nameError}
              autoFocus
              testId="setup-company"
            />
            <TextField
              label={t("core.contact.phone")}
              type="tel"
              value={company.phone}
              onChange={(v) => setCompany((c) => ({ ...c, phone: v }))}
            />
            <TextField
              label={t("core.contact.city")}
              value={company.city}
              onChange={(v) => setCompany((c) => ({ ...c, city: v }))}
            />
          </div>
        ) : step === 1 ? (
          <div className="flex flex-col gap-4">
            <SelectField
              label={t("core.settings.country.preset")}
              value={profile.preset}
              onChange={(p) =>
                p === "krg" || p === "iran"
                  ? setProfile({ preset: p, ...PRESETS[p] })
                  : setProfile((s) => ({ ...s, preset: "custom" }))
              }
              options={(["krg", "iran", "custom"] as const).map((p) => ({
                value: p,
                label: t(`core.settings.country.preset_${p}`),
              }))}
              testId="setup-preset"
            />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/50 p-4 text-small">
              <dt className="text-muted-foreground">{t("core.settings.country.currency")}</dt>
              <dd>
                <bdi dir="ltr">{profile.currency}</bdi>
              </dd>
              <dt className="text-muted-foreground">{t("core.settings.country.second_currency")}</dt>
              <dd>
                <bdi dir="ltr">{profile.second_currency}</bdi>
              </dd>
              <dt className="text-muted-foreground">{t("core.settings.country.calendar")}</dt>
              <dd>{t(`core.settings.country.calendar_${profile.calendar}`)}</dd>
              <dt className="text-muted-foreground">{t("core.settings.country.tax_rate")}</dt>
              <dd>
                <bdi dir="ltr">{profile.tax_rate_pct}</bdi>
              </dd>
            </dl>
            <p className="text-caption text-muted-foreground">{t("core.setup.country_hint")}</p>
          </div>
        ) : step === 2 ? (
          <div className="grid gap-3 md:grid-cols-2">
            <div className="flex flex-col gap-2 rounded-xl border-2 border-primary p-4">
              <Store aria-hidden className="size-6 text-brand-text" />
              <span className="font-semibold">{t("core.setup.edition_general")}</span>
              <span className="text-small text-muted-foreground">{t("core.setup.edition_general_hint")}</span>
              <span className="mt-auto flex items-center gap-1 text-small font-medium text-profit">
                <Check aria-hidden className="size-4" />
                {t("core.settings.modules.always_on")}
              </span>
            </div>
            <label
              className={cn(
                "flex cursor-pointer flex-col gap-2 rounded-xl border-2 p-4 transition-colors motion-reduce:transition-none",
                gold ? "border-primary" : "border-border",
              )}
            >
              <Gem aria-hidden className="size-6 text-brand-text" />
              <span className="font-semibold">{t("core.setup.edition_gold")}</span>
              <span className="text-small text-muted-foreground">{t("core.setup.edition_gold_hint")}</span>
              <Switch
                className="mt-auto"
                checked={gold}
                onCheckedChange={setGold}
                aria-label={t("core.setup.edition_gold")}
                data-testid="setup-gold"
              />
            </label>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-profit/15 text-profit">
              <Check aria-hidden className="size-7" />
            </span>
            <p className="text-h3 font-semibold">{t("core.setup.done_title", { company: company.name })}</p>
            <p className="text-small text-muted-foreground">{t("core.setup.done_body")}</p>
          </div>
        )}
      </div>
      <div className="flex justify-between gap-2">
        {step > 0 && step < 3 ? (
          <Button variant="outline" onClick={() => setStep((s) => s - 1)}>
            <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
            {t("core.setup.back")}
          </Button>
        ) : (
          <span />
        )}
        {step < 3 ? (
          <Button onClick={next} disabled={complete.isPending} data-testid="setup-next">
            {t(step === 2 ? "core.setup.finish" : "core.setup.next")}
            <DirectionalIcon icon={ArrowRight} mirror className="size-4" />
          </Button>
        ) : (
          <Button onClick={() => navigate({ to: "/" })} data-testid="setup-open">
            {t("core.setup.open_desk")}
          </Button>
        )}
      </div>
    </EntryFrame>
  );
}

/** PIN lock: four digits, keyboard or keypad; wrong PIN clears with a message. */
export function LockScreen() {
  const t = useT();
  const fmt = useFormat();
  const navigate = useNavigate();
  const hello = useCoreQuery("core.system.hello", {});
  const unlock = useCoreMutation("core.session.unlock");
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    if (pin.length !== 4) return;
    unlock.mutate(
      { pin },
      {
        onSuccess: (r) => {
          if (r.ok) navigate({ to: "/" });
          else {
            setWrong(true);
            setPin("");
          }
        },
        onError: () => {
          setWrong(true);
          setPin("");
        },
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- submit once per completed PIN
  }, [pin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setPin((p) => (p.length < 4 ? p + e.key : p));
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <EntryFrame>
      <div className="flex flex-col items-center gap-2 text-center" data-testid="lock-screen">
        <span className="grid size-12 place-items-center rounded-full bg-brand/10 text-brand-text">
          <LockKeyhole aria-hidden className="size-6" />
        </span>
        <h1 className="text-h3 font-bold">{hello.data?.company_name ?? t("shell.app.name")}</h1>
        <p className="text-small text-muted-foreground">{t("core.lock.prompt")}</p>
      </div>
      <div
        className="flex justify-center gap-3"
        aria-live="polite"
        aria-label={t("core.lock.entered", { count: fmt.number(String(pin.length)) })}
      >
        {[0, 1, 2, 3].map((n) => (
          <span
            key={n}
            className={cn(
              "size-3.5 rounded-full border-2",
              n < pin.length ? "border-primary bg-primary" : "border-muted-foreground/40",
              wrong && "border-destructive",
            )}
          />
        ))}
      </div>
      <p role="alert" className="min-h-5 text-center text-small text-destructive">
        {wrong ? t("core.lock.wrong") : ""}
      </p>
      <PinPad
        onDigit={(d) => {
          setWrong(false);
          setPin((p) => (p.length < 4 ? p + d : p));
        }}
        onBackspace={() => setPin((p) => p.slice(0, -1))}
        backspaceLabel={t("core.lock.backspace")}
        disabled={unlock.isPending}
      />
      <p className="text-center text-caption text-muted-foreground">{t("core.lock.demo_hint")}</p>
    </EntryFrame>
  );
}
