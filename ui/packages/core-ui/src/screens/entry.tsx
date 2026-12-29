import {
  type Company,
  type CountryProfile,
  type EditionProfileId,
  intStr,
  decStr,
  setLocked,
} from "@sarbast/client-core";
import { dirOf, type Locale, locales, setAppLocale, useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button, cn, DirectionalIcon, FormField, Input, PinPad, setUiMode, Stepper, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Check, LockKeyhole } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText } from "../lib";
import { SelectField, TextField } from "../ui";
import { CORE_COA_TEMPLATES, defaultTemplate, resolveCoa, templatesFor } from "./coa-templates";
import { type PickedBackup, RestoreDialog } from "./restore-dialog";
import { backupRows, MAX_RESTORE_BYTES, PRESETS, saveFile } from "./settings";
import { pendingImport, ZhmeryarImport } from "./zhmeryar-import";
import { coreSystemNames, effectiveProfile, goldSystemNames, profileForLocale } from "./setup-defaults";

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

/** The wizard's step list on the start side; finished steps can be opened again. */
function StepList({ current, onPick }: { current: number; onPick: (n: number) => void }) {
  const t = useT();
  const fmt = useFormat();
  return (
    <ol className="hidden w-44 shrink-0 flex-col gap-1 border-e pe-4 md:flex">
      {STEPS.map((s, n) => (
        <li key={s} aria-current={n === current ? "step" : undefined}>
          <button
            type="button"
            disabled={n >= current || current === STEPS.length - 1}
            onClick={() => onPick(n)}
            className={cn(
              "flex min-h-touch w-full items-center gap-2 rounded-lg px-2 text-start text-small",
              n === current ? "bg-accent font-semibold" : "text-muted-foreground",
              n < current && "enabled:cursor-pointer enabled:hover:bg-accent/60",
            )}
          >
            <span
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-full border text-caption font-semibold",
                n < current && "border-primary bg-primary text-primary-foreground",
                n === current && "border-primary text-primary",
              )}
            >
              {n < current ? <Check aria-hidden className="size-4" /> : fmt.number(String(n + 1))}
            </span>
            {t(`core.setup.step.${s}`)}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** First-run wizard: one question group per step (company, country, edition), then the desk. */
/** Emergency restore: on a fresh or broken workspace the owner can load a backup file instead of setting up. */
function RestoreLink() {
  const t = useT();
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const pick = async (file: File) => {
    const tooBig = file.size > MAX_RESTORE_BYTES;
    const content = tooBig ? "" : await file.text();
    const sealed = content.startsWith("sotun-seal/1" + String.fromCharCode(10));
    if (tooBig || (!sealed && backupRows(content) === null)) {
      const key = tooBig ? "core.settings.restore.too_big" : "core.error.backup.invalid";
      toast.add({ title: t(key), type: "error" });
      return;
    }
    setPicked({ name: file.name, content, sealed });
  };
  return (
    <>
      <Button type="button" variant="link" onClick={() => picker.current?.click()} data-testid="setup-restore">
        {t("core.setup.restore_link")}
      </Button>
      <input
        ref={picker}
        type="file"
        accept=".ndjson"
        className="hidden"
        data-testid="setup-restore-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pick(file);
        }}
      />
      <RestoreDialog
        key={picked?.name ?? "none"}
        picked={picked}
        onClose={() => setPicked(null)}
        onDone={(done) => {
          saveFile(done.previous_name, done.previous);
          window.location.assign("/");
        }}
        testPrefix="setup-restore"
        canAcceptUnverified
      />
    </>
  );
}
export function SetupScreen() {
  const t = useT();
  const locale = useLocale();
  const dt = useDynamicT();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const registry = useModules();
  const complete = useCoreMutation("core.setup.complete");
  const [step, setStep] = useState(0);
  // a reload during the transfer comes back to it
  const [moving, setMoving] = useState(() => pendingImport() !== null);
  const [tried, setTried] = useState(false);
  const [company, setCompany] = useState<Company>({
    name: "",
    legal_name: "",
    tax_id: "",
    phone: "",
    address: "",
    city: "",
  });
  const [profile, setProfile] = useState<CountryProfile>(() => profileForLocale(locale));
  const presetTouched = useRef(false);
  useEffect(() => {
    if (!presetTouched.current) setProfile(profileForLocale(locale));
  }, [locale]);
  // `general` still runs for companies that have it, but a new company picks one of the other two.
  const editions = registry.profiles.filter((p) => p.id !== "general");
  const [edition, setEdition] = useState(
    editions.find((p) => p.id === registry.profile?.id)?.id ?? editions[0]?.id ?? "general",
  );
  const coaAll = [...CORE_COA_TEMPLATES, ...registry.all.flatMap((m) => m.coaTemplates ?? [])];
  const [coaPick, setCoaPick] = useState<string | null>(null);
  const coaList = templatesFor(coaAll, edition);
  const coaTemplate = coaList.find((c) => c.id === coaPick) ?? defaultTemplate(coaAll, edition);
  const nameError = tried && !company.name.trim() ? t("core.error.company.name_required") : null;

  /** The chosen business type is saved with the company, so the user lands on the right menu. */
  const finish = (id: string) =>
    complete.mutate(setupOf(id, company, profile), {
      onSuccess: () => {
        opened(id);
        setStep(3);
      },
      onError: (e) => toast.add({ title: errorText(e), type: "error" }),
    });

  const setupOf = (id: string, of: Company, country: CountryProfile) => ({
    company: of,
    profile: effectiveProfile(country, id),
    gold: false,
    edition_profile: id as EditionProfileId,
    cash_box_name: t("core.setup.cash_box_name"),
    system_names: {
      ...coreSystemNames(t),
      fx_clearing: t("core.setup.sys.fx_clearing"),
      cheques_on_hand: t("core.setup.sys.cheques_on_hand"),
      cheques_payable: t("core.setup.sys.cheques_payable"),
      general_expense: t("core.setup.sys.general_expense"),
      other_income: t("core.setup.sys.other_income"),
      fx_gain_loss: t("core.setup.sys.fx_gain_loss"),
      ...(id === "gold" ? goldSystemNames(t) : {}),
    },
    coa: resolveCoa(
      templatesFor(coaAll, id).includes(coaTemplate as never) ? coaTemplate : defaultTemplate(coaAll, id),
      (k) => dt(k),
    ),
  });
  const opened = (id: string) => {
    registry.setProfile(id);
    // D12: a new company starts in Simple mode; the owner can switch in Settings.
    setUiMode("simple");
  };

  const next = () => {
    if (step === 0) {
      setTried(true);
      if (!company.name.trim()) return;
    }
    if (step === 2) {
      if (!complete.isPending) finish(edition);
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  /** Skip keeps the defaults: the default country preset, and the edition as it is now. */
  const skip = () => {
    if (step === 1) {
      presetTouched.current = false;
      setProfile(profileForLocale(locale));
      setStep(2);
    } else if (!complete.isPending) {
      finish(edition);
    }
  };

  if (moving)
    return (
      <EntryFrame wide>
        <div className="flex flex-col gap-1">
          <h1 className="text-h2 font-bold">{t("core.zhmeryar.title")}</h1>
          <p className="text-small text-muted-foreground">{t("core.zhmeryar.description")}</p>
        </div>
        <ZhmeryarImport
          // Zhmeryar keeps its books in Toman, for shops in Iran; the rest comes with the file
          prepare={async (shop) => {
            const country = {
              preset: "iran",
              ...PRESETS.iran,
              rounding_minor: intStr("0"),
              tax_rate_pct: decStr("0"),
            } as const;
            await complete.mutateAsync(
              setupOf("inventory", { ...company, name: company.name.trim() || shop.name }, country),
            );
          }}
          onDone={(section) => {
            opened("inventory");
            void (section ? navigate({ to: "/settings/$section", params: { section } }) : navigate({ to: "/" }));
          }}
        />
        <Button type="button" variant="link" onClick={() => setMoving(false)}>
          {t("core.zhmeryar.no_import")}
        </Button>
      </EntryFrame>
    );

  return (
    <EntryFrame wide>
      <div className="flex flex-col items-center gap-2 text-center">
        <LanguagePicker />
        <h1 className="text-h2 font-bold">{t("core.setup.title")}</h1>
        <p className="text-small text-muted-foreground">{t("core.setup.description")}</p>
      </div>
      <div className="md:hidden">
        <Stepper steps={STEPS.map((s) => t(`core.setup.step.${s}`))} current={step} />
      </div>
      <form
        className="flex gap-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step < 3) next();
        }}
      >
        <StepList current={step} onPick={setStep} />
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {step === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" variant="outline" onClick={() => setMoving(true)} data-testid="setup-zhmeryar">
                <ArrowLeftRight aria-hidden className="size-4" />
                {t("core.zhmeryar.from_setup")}
              </Button>
              <RestoreLink />
            </div>
          ) : null}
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
                  example={t("core.example.company")}
                  testId="setup-company"
                />
                <TextField
                  label={t("core.contact.phone")}
                  type="tel"
                  value={company.phone}
                  onChange={(v) => setCompany((c) => ({ ...c, phone: v }))}
                  example={t("core.example.phone")}
                />
                <TextField
                  label={t("core.contact.city")}
                  value={company.city}
                  onChange={(v) => setCompany((c) => ({ ...c, city: v }))}
                  example={t("core.example.city")}
                />
              </div>
            ) : step === 1 ? (
              <div className="flex flex-col gap-4">
                <SelectField
                  label={t("core.settings.country.preset")}
                  value={profile.preset}
                  onChange={(p) => {
                    presetTouched.current = true;
                    if (p === "krg" || p === "iran") setProfile({ preset: p, ...PRESETS[p] });
                    else setProfile((s) => ({ ...s, preset: "custom" }));
                  }}
                  options={(["krg", "iran", "custom"] as const).map((p) => ({
                    value: p,
                    label: t(`core.settings.country.preset_${p}`),
                  }))}
                  searchable
                  testId="setup-preset"
                />
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/50 p-4 text-small">
                  <dt className="text-muted-foreground">{t("core.settings.country.currency")}</dt>
                  <dd>
                    <bdi dir="ltr">{effectiveProfile(profile, edition).currency}</bdi>
                  </dd>
                  <dt className="text-muted-foreground">{t("core.settings.country.second_currency")}</dt>
                  <dd>
                    <bdi dir="ltr">{profile.second_currency}</bdi>
                  </dd>
                  <dt className="text-muted-foreground">{t("core.settings.country.calendar")}</dt>
                  <dd>{t(`core.settings.country.calendar_${profile.calendar}`)}</dd>
                  <dt className="text-muted-foreground">{t("core.settings.country.tax_rate")}</dt>
                  <dd>
                    <bdi dir="ltr">{effectiveProfile(profile, edition).tax_rate_pct}</bdi>
                  </dd>
                </dl>
                <p className="text-caption text-muted-foreground">{t("core.setup.country_hint")}</p>
              </div>
            ) : step === 2 ? (
              <div className="flex flex-col gap-3">
                <p className="text-small text-muted-foreground">{t("core.setup.edition_hint")}</p>
                <div
                  role="radiogroup"
                  aria-label={t("core.setup.step.edition")}
                  className="grid gap-3 md:grid-cols-2"
                  data-testid="setup-edition-list"
                >
                  {editions.map((p) => {
                    const on = edition === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => setEdition(p.id)}
                        data-testid={`setup-edition-${p.id}`}
                        className={cn(
                          "flex min-h-touch flex-col items-start gap-1 rounded-xl border-2 p-4 text-start transition-colors motion-reduce:transition-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                          on ? "border-primary bg-accent" : "border-border hover:bg-muted",
                        )}
                      >
                        <span className="flex items-center gap-2 font-semibold">
                          {dt(p.labelKey)}
                          {on ? <Check aria-hidden className="size-4 text-profit" /> : null}
                        </span>
                        {p.descriptionKey ? (
                          <span className="text-small text-muted-foreground">{dt(p.descriptionKey)}</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <p className="text-caption text-muted-foreground">{t("core.setup.edition_later")}</p>
                <div className="flex flex-col gap-2" data-testid="setup-coa">
                  <p className="font-semibold">{t("core.setup.coa.title")}</p>
                  <p className="text-small text-muted-foreground">{t("core.setup.coa.hint")}</p>
                  <div role="radiogroup" aria-label={t("core.setup.coa.title")} className="grid gap-3 md:grid-cols-3">
                    {coaList.map((c) => {
                      const on = coaTemplate?.id === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setCoaPick(c.id)}
                          data-testid={`setup-coa-${c.id}`}
                          className={cn(
                            "flex min-h-touch flex-col items-start gap-1 rounded-xl border-2 p-3 text-start transition-colors motion-reduce:transition-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                            on ? "border-primary bg-accent" : "border-border hover:bg-muted",
                          )}
                        >
                          <span className="flex items-center gap-2 font-semibold">
                            {dt(c.labelKey)}
                            {on ? <Check aria-hidden className="size-4 text-profit" /> : null}
                          </span>
                          <span className="text-small text-muted-foreground">{dt(c.descriptionKey)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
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
              <Button type="button" variant="outline" onClick={() => setStep((s) => s - 1)}>
                <DirectionalIcon icon={ArrowLeft} mirror className="size-4" />
                {t("core.setup.back")}
              </Button>
            ) : (
              <span />
            )}
            {step < 3 ? (
              <div className="flex gap-2">
                {step > 0 ? (
                  <Button type="button" variant="ghost" onClick={skip} disabled={complete.isPending}>
                    {t("core.setup.skip")}
                  </Button>
                ) : null}
                <Button type="submit" disabled={complete.isPending} data-testid="setup-next">
                  {t(step === 2 ? "core.setup.finish" : "core.setup.next")}
                  <DirectionalIcon icon={ArrowRight} mirror className="size-4" />
                </Button>
              </div>
            ) : (
              <Button type="button" onClick={() => navigate({ to: "/" })} data-testid="setup-open">
                {t("core.setup.open_desk")}
              </Button>
            )}
          </div>
        </div>
      </form>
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
  const settings = useCoreQuery("core.settings.get", {});
  const users = (settings.data?.users ?? []).filter((u) => u.active);
  const me = useCoreQuery("core.session.me", {});
  const signOut = useCoreMutation("core.session.logout");
  const byPassword = me.data?.lock === "password";
  const [password, setPassword] = useState("");
  useEffect(() => setLocked(true), []);
  const enter = () => {
    setLocked(false);
    navigate({ to: "/" });
  };
  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    setWrong(false);
    unlock.mutate(
      { secret: password },
      { onSuccess: (r) => (r.ok ? enter() : setWrong(true)), onError: () => setWrong(true) },
    );
  };
  // The PIN belongs to this session: its user is the one who signed in last.
  const currentId = users.reduce<(typeof users)[number] | undefined>(
    (best, u) => (!best || u.last_login > best.last_login ? u : best),
    undefined,
  )?.id;
  const [pin, setPin] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    if (pin.length !== 4) return;
    unlock.mutate(
      { secret: pin },
      {
        onSuccess: (r) => {
          if (r.ok) enter();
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
    if (byPassword) return;
    const onKey = (e: KeyboardEvent) => {
      // By physical key, so the Persian and Kurdish keyboard layouts type digits too.
      const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
      if (digit && !e.ctrlKey && !e.metaKey && !e.altKey) setPin((p) => (p.length < 4 ? p + digit : p));
      else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [byPassword]);

  return (
    <EntryFrame>
      <div className="flex flex-col items-center gap-2 text-center" data-testid="lock-screen">
        <span className="grid size-12 place-items-center rounded-full bg-brand/10 text-brand-text">
          <LockKeyhole aria-hidden className="size-6" />
        </span>
        <h1 className="text-h3 font-bold">{hello.data?.company_name ?? t("shell.app.name")}</h1>
        <p className="text-small text-muted-foreground">
          {byPassword ? t("core.access.lock.prompt") : t("core.lock.prompt")}
        </p>
      </div>
      {byPassword ? (
        <form className="flex flex-col gap-3" onSubmit={submitPassword}>
          <p className="text-center font-semibold">{me.data?.display_name}</p>
          <FormField label={t("core.access.lock.password")} htmlFor="lock-password" required>
            <Input
              id="lock-password"
              type="password"
              dir="ltr"
              className="min-h-11"
              autoComplete="current-password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <p role="alert" className="min-h-5 text-center text-small text-destructive">
            {wrong ? t("core.access.lock.wrong") : ""}
          </p>
          <Button type="submit" className="min-h-11" data-testid="lock-submit" disabled={unlock.isPending}>
            {t("core.access.lock.open")}
          </Button>
          <Button
            type="button"
            variant="link"
            className="min-h-11"
            onClick={() =>
              signOut.mutate(
                {},
                {
                  onSuccess: () => {
                    setLocked(false);
                    window.location.assign("/");
                  },
                },
              )
            }
          >
            {t("shell.user.sign_out")}
          </Button>
        </form>
      ) : (
        <>
          {users.length > 1 ? (
            <div className="flex flex-col gap-1">
              <ul className="flex flex-wrap justify-center gap-2" data-testid="lock-users">
                {users.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      disabled={u.id !== currentId}
                      aria-pressed={u.id === currentId}
                      className={cn(
                        "flex w-20 flex-col items-center gap-1 rounded-xl border-2 p-2",
                        u.id === currentId ? "border-primary bg-accent" : "border-border opacity-50",
                      )}
                    >
                      <span aria-hidden className="grid size-9 place-items-center rounded-full bg-muted font-semibold">
                        {[...u.name][0]}
                      </span>
                      <span className="w-full truncate text-caption">{u.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-center text-caption text-muted-foreground">{t("core.lock.switch_hint")}</p>
            </div>
          ) : null}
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
        </>
      )}
    </EntryFrame>
  );
}
