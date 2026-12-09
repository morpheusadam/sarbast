import type { Company, CountryProfile, NumberingRule, Settings, User } from "@sarbast/client-core";
import { decStr, intStr, isDecimal } from "@sarbast/client-core";
import {
  type DigitSet,
  type Locale,
  locales,
  setAppLocale,
  setDigitSet,
  useDigitSet,
  useFormat,
  useLocale,
  useT,
} from "@sarbast/i18n";
import { type IconComponent, useModules } from "@sarbast/sdk";
import {
  Badge,
  Button,
  cn,
  Input,
  NativeSelect,
  QueryState,
  StatusChip,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  Building2,
  DatabaseBackup,
  Globe2,
  Hash,
  Laptop,
  Monitor,
  Palette,
  Puzzle,
  Smartphone,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useStamp } from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";

type CoreSection = "company" | "country" | "numbering" | "users" | "devices" | "backup" | "appearance" | "modules";

const CORE_SECTIONS: readonly { id: CoreSection; icon: IconComponent }[] = [
  { id: "company", icon: Building2 },
  { id: "country", icon: Globe2 },
  { id: "numbering", icon: Hash },
  { id: "users", icon: Users },
  { id: "devices", icon: Laptop },
  { id: "backup", icon: DatabaseBackup },
  { id: "appearance", icon: Palette },
  { id: "modules", icon: Puzzle },
];

/** Country presets fill the profile; every field stays editable (custom). */
export const PRESETS: Record<"krg" | "iran", Omit<CountryProfile, "preset">> = {
  krg: {
    currency: "IQD",
    second_currency: "USD",
    calendar: "gregorian",
    weight_unit: "gram",
    mithqal_grams: decStr("5"),
    rounding_minor: intStr("250"),
    tax_rate_pct: decStr("0"),
  },
  iran: {
    currency: "IRR",
    second_currency: "USD",
    calendar: "jalali",
    weight_unit: "gram",
    mithqal_grams: decStr("4.608"),
    rounding_minor: intStr("1000"),
    tax_rate_pct: decStr("10"),
  },
};

function useSave() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.settings.save");
  // Not mutate(patch, { onSuccess }): a saved section is re-keyed and remounted before that callback
  // would run, which drops it. The promise settles either way.
  const run = (patch: Parameters<typeof save.mutate>[0], done?: () => void) => {
    void save.mutateAsync(patch).then(
      () => {
        toast.add({ title: t("core.settings.saved_toast"), type: "success" });
        done?.();
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  return { run, pending: save.isPending, error: save.error };
}

function SaveBar({ onSave, pending, dirty }: { onSave: () => void; pending: boolean; dirty: boolean }) {
  const t = useT();
  return (
    <div className="flex justify-end">
      <Button onClick={onSave} disabled={pending || !dirty} data-testid="settings-save">
        {t("core.common.save")}
      </Button>
    </div>
  );
}

function CompanySection({ settings }: { settings: Settings }) {
  const t = useT();
  const [v, setV] = useState<Company>(settings.company);
  const [tried, setTried] = useState(false);
  const save = useSave();
  const set = (k: keyof Company) => (val: string) => setV((s) => ({ ...s, [k]: val }));
  const nameError = tried && !v.name.trim() ? t("core.error.company.name_required") : null;
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.company);
  return (
    <Panel title={t("core.settings.section.company")}>
      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label={t("core.settings.company.name")}
          value={v.name}
          onChange={set("name")}
          required
          error={nameError}
          testId="company-name"
        />
        <TextField label={t("core.settings.company.legal_name")} value={v.legal_name} onChange={set("legal_name")} />
        <TextField label={t("core.contact.tax_id")} value={v.tax_id} onChange={set("tax_id")} dir="ltr" />
        <TextField label={t("core.contact.phone")} type="tel" value={v.phone} onChange={set("phone")} />
        <TextField label={t("core.contact.city")} value={v.city} onChange={set("city")} />
        <TextField label={t("core.contact.address")} value={v.address} onChange={set("address")} />
      </div>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => {
          setTried(true);
          if (v.name.trim()) save.run({ section: "company", value: v });
        }}
      />
    </Panel>
  );
}

function CountrySection({ settings }: { settings: Settings }) {
  const t = useT();
  const [v, setV] = useState<CountryProfile>(settings.profile);
  const save = useSave();
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.profile);
  const mithqalBad = !isDecimal(v.mithqal_grams) || v.mithqal_grams.startsWith("-");
  const taxBad = !isDecimal(v.tax_rate_pct) || v.tax_rate_pct.startsWith("-");
  const roundBad = !/^\d+$/.test(v.rounding_minor);
  const preset = (p: string) => {
    if (p === "krg" || p === "iran") setV({ preset: p, ...PRESETS[p] });
    else setV((s) => ({ ...s, preset: "custom" }));
  };
  const custom = (patch: Partial<CountryProfile>) => setV((s) => ({ ...s, ...patch, preset: "custom" }));
  return (
    <Panel title={t("core.settings.section.country")}>
      <p className="text-small text-muted-foreground">{t("core.settings.country.hint")}</p>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <SelectField
          label={t("core.settings.country.preset")}
          value={v.preset}
          onChange={preset}
          options={(["krg", "iran", "custom"] as const).map((p) => ({
            value: p,
            label: t(`core.settings.country.preset_${p}`),
          }))}
          testId="country-preset"
        />
        <SelectField
          label={t("core.settings.country.currency")}
          value={v.currency}
          onChange={(c) => custom({ currency: c })}
          options={["IQD", "USD", "IRR"].map((c) => ({
            value: c,
            label: t(`kit.currency.${c.toLowerCase() as "iqd" | "usd" | "irr"}`),
          }))}
        />
        <SelectField
          label={t("core.settings.country.second_currency")}
          value={v.second_currency}
          onChange={(c) => custom({ second_currency: c })}
          options={["USD", "IQD", "IRR"].map((c) => ({
            value: c,
            label: t(`kit.currency.${c.toLowerCase() as "iqd" | "usd" | "irr"}`),
          }))}
        />
        <SelectField
          label={t("core.settings.country.calendar")}
          value={v.calendar}
          onChange={(c) => custom({ calendar: c as CountryProfile["calendar"] })}
          options={(["gregorian", "jalali"] as const).map((c) => ({
            value: c,
            label: t(`core.settings.country.calendar_${c}`),
          }))}
        />
        <SelectField
          label={t("core.settings.country.weight_unit")}
          value={v.weight_unit}
          onChange={(c) => custom({ weight_unit: c as CountryProfile["weight_unit"] })}
          options={(["gram", "mithqal"] as const).map((c) => ({
            value: c,
            label: t(`core.settings.country.weight_${c}`),
          }))}
        />
        <TextField
          label={t("core.settings.country.mithqal_grams")}
          value={v.mithqal_grams}
          onChange={(x) => custom({ mithqal_grams: x as CountryProfile["mithqal_grams"] })}
          inputMode="decimal"
          dir="ltr"
          error={mithqalBad ? t("core.validation.number") : null}
        />
        <TextField
          label={t("core.settings.country.rounding")}
          hint={t("core.settings.country.rounding_hint")}
          value={v.rounding_minor}
          onChange={(x) => custom({ rounding_minor: x as CountryProfile["rounding_minor"] })}
          inputMode="numeric"
          dir="ltr"
          error={roundBad ? t("core.validation.number") : null}
        />
        <TextField
          label={t("core.settings.country.tax_rate")}
          value={v.tax_rate_pct}
          onChange={(x) => custom({ tax_rate_pct: x as CountryProfile["tax_rate_pct"] })}
          inputMode="decimal"
          dir="ltr"
          error={taxBad ? t("core.validation.number") : null}
        />
      </div>
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => (mithqalBad || taxBad || roundBad ? undefined : save.run({ section: "profile", value: v }))}
      />
    </Panel>
  );
}

function NumberingSection({ settings }: { settings: Settings }) {
  const t = useT();
  const fmt = useFormat();
  const [rules, setRules] = useState<NumberingRule[]>(settings.numbering);
  const save = useSave();
  const dirty = JSON.stringify(rules) !== JSON.stringify(settings.numbering);
  const set = (i: number, patch: Partial<NumberingRule>) =>
    setRules((rs) => rs.map((r, n) => (n === i ? { ...r, ...patch } : r)));
  const bad = rules.some((r) => !/^\d+$/.test(r.next) || r.padding < 1 || r.padding > 10);
  return (
    <Panel title={t("core.settings.section.numbering")}>
      <p className="text-small text-muted-foreground">{t("core.settings.numbering.hint")}</p>
      <div className="overflow-x-auto">
        <Table className="min-w-[36rem]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("core.money.kind")}</TableHead>
              <TableHead>{t("core.settings.numbering.prefix")}</TableHead>
              <TableHead>{t("core.settings.numbering.next")}</TableHead>
              <TableHead>{t("core.settings.numbering.padding")}</TableHead>
              <TableHead>{t("core.settings.numbering.preview")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.map((r, i) => (
              <TableRow key={r.doc_type}>
                <TableCell className="font-medium">{t(`core.doc_type.${r.doc_type}`)}</TableCell>
                <TableCell>
                  <Input
                    aria-label={t("core.settings.numbering.prefix")}
                    dir="ltr"
                    value={r.prefix}
                    onChange={(e) => set(i, { prefix: e.target.value })}
                    className="w-24"
                  />
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={t("core.settings.numbering.next")}
                    aria-invalid={/^\d+$/.test(r.next) ? undefined : true}
                    dir="ltr"
                    inputMode="numeric"
                    value={r.next}
                    onChange={(e) => set(i, { next: e.target.value as NumberingRule["next"] })}
                    className="w-28"
                  />
                </TableCell>
                <TableCell>
                  <Input
                    aria-label={t("core.settings.numbering.padding")}
                    dir="ltr"
                    inputMode="numeric"
                    value={String(r.padding)}
                    onChange={(e) => set(i, { padding: Number.parseInt(e.target.value || "0", 10) || 0 })}
                    className="w-20"
                  />
                </TableCell>
                <TableCell>
                  <bdi dir="ltr" className="rounded bg-muted px-2 py-0.5 font-mono text-small">
                    {r.prefix}
                    {fmt.digits(r.next.padStart(Math.max(1, Math.min(10, r.padding)), "0"))}
                  </bdi>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {bad ? (
        <p role="alert" className="text-small text-destructive">
          {t("core.validation.fix_errors")}
        </p>
      ) : null}
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => (bad ? undefined : save.run({ section: "numbering", value: rules }))}
      />
    </Panel>
  );
}

function UsersSection({ settings }: { settings: Settings }) {
  const t = useT();
  const dt = useDynamicT();
  const stamp = useStamp();
  const save = useSave();
  const roleName = (id: string) => dt(`core.settings.role.${id}`);
  const toggle = (u: User, active: boolean) => save.run({ section: "user", value: { ...u, active } });
  return (
    <>
      <Panel title={t("core.settings.section.users")}>
        <div className="overflow-x-auto">
          <Table data-testid="users-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t("core.contact.name")}</TableHead>
                <TableHead>{t("core.settings.users.username")}</TableHead>
                <TableHead>{t("core.settings.users.role")}</TableHead>
                <TableHead className="hidden md:table-cell">{t("core.settings.users.last_login")}</TableHead>
                <TableHead className="text-end">{t("core.settings.users.active")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {settings.users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell>
                    <bdi dir="ltr">{u.username}</bdi>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{roleName(u.role_id)}</Badge>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {u.last_login ? stamp(u.last_login) : t("core.common.none")}
                  </TableCell>
                  <TableCell className="text-end">
                    <Switch
                      checked={u.active}
                      disabled={u.role_id === "owner" || save.pending}
                      onCheckedChange={(on) => toggle(u, on)}
                      aria-label={t("core.settings.users.active_for", { name: u.name })}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>
      <Panel title={t("core.settings.users.roles")}>
        <div className="grid gap-3 md:grid-cols-2">
          {settings.roles.map((r) => (
            <div key={r.id} className="flex flex-col gap-2 rounded-lg border p-3">
              <span className="font-medium">{roleName(r.id)}</span>
              <div className="flex flex-wrap gap-1.5">
                {r.permissions.map((p) => (
                  <StatusChip key={p} tone="info">
                    {dt(`core.settings.permission.${p}`)}
                  </StatusChip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

function DevicesSection({ settings }: { settings: Settings }) {
  const t = useT();
  const stamp = useStamp();
  const icon = { web: Monitor, desktop: Laptop, android: Smartphone } as const;
  return (
    <Panel title={t("core.settings.section.devices")}>
      <p className="text-small text-muted-foreground">{t("core.settings.devices.hint")}</p>
      <ul className="flex flex-col divide-y" data-testid="devices-list">
        {settings.devices.map((d) => {
          const Icon = icon[d.platform];
          return (
            <li key={d.id} className="flex items-center gap-3 py-3">
              <Icon aria-hidden className="size-5 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{d.name}</span>
                <span className="text-caption text-muted-foreground">
                  {t(`core.settings.devices.platform_${d.platform}`)} · {stamp(d.last_seen)}
                </span>
              </div>
              {d.current ? <StatusChip tone="profit">{t("core.settings.devices.current")}</StatusChip> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function BackupSection({ settings }: { settings: Settings }) {
  const t = useT();
  const stamp = useStamp();
  const [v, setV] = useState(settings.backup);
  const save = useSave();
  const dirty = JSON.stringify(v) !== JSON.stringify(settings.backup);
  const keepBad = !Number.isInteger(v.keep_days) || v.keep_days < 1 || v.keep_days > 365;
  return (
    <Panel title={t("core.settings.section.backup")}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
        <div className="flex flex-col">
          <span className="text-small text-muted-foreground">{t("core.settings.backup.last")}</span>
          <span className="font-medium">{v.last_backup ? stamp(v.last_backup) : t("core.common.none")}</span>
        </div>
        <Button
          variant="outline"
          disabled={save.pending}
          onClick={() => {
            const next = { ...v, last_backup: new Date().toISOString() };
            save.run({ section: "backup", value: next }, () => setV(next));
          }}
          data-testid="backup-now"
        >
          <DatabaseBackup aria-hidden />
          {t("core.settings.backup.now")}
        </Button>
      </div>
      <label className="flex min-h-touch items-center justify-between gap-3">
        <span className="flex flex-col">
          <span className="font-medium">{t("core.settings.backup.auto")}</span>
          <span className="text-small text-muted-foreground">{t("core.settings.backup.auto_hint")}</span>
        </span>
        <Switch checked={v.auto} onCheckedChange={(on) => setV((s) => ({ ...s, auto: on }))} />
      </label>
      <TextField
        className="md:w-48"
        label={t("core.settings.backup.keep_days")}
        value={String(v.keep_days)}
        onChange={(x) => setV((s) => ({ ...s, keep_days: Number.parseInt(x || "0", 10) || 0 }))}
        inputMode="numeric"
        dir="ltr"
        error={keepBad ? t("core.validation.number") : null}
      />
      <SaveBar
        dirty={dirty}
        pending={save.pending}
        onSave={() => (keepBad ? undefined : save.run({ section: "backup", value: v }))}
      />
    </Panel>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  testId?: string;
}) {
  return (
    <div className="flex flex-col gap-2" role="radiogroup" aria-label={label} data-testid={testId}>
      <span className="text-small font-medium">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Button
            key={o.value}
            role="radio"
            aria-checked={o.value === value}
            variant={o.value === value ? "default" : "outline"}
            onClick={() => onChange(o.value)}
            className="min-h-touch md:min-h-0"
          >
            {o.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function AppearanceSection() {
  const t = useT();
  const locale = useLocale();
  const digits = useDigitSet();
  return (
    <Panel title={t("core.settings.section.appearance")}>
      <Segmented<Locale>
        label={t("shell.prefs.language")}
        value={locale}
        options={locales.map((l) => ({ value: l, label: t(`shell.lang.${l}`) }))}
        onChange={(l) => setAppLocale(l)}
        testId="settings-language"
      />
      <Segmented<DigitSet>
        label={t("shell.prefs.digits")}
        value={digits}
        options={[
          { value: "native", label: t("shell.prefs.digits_native") },
          { value: "latn", label: t("shell.prefs.digits_latin") },
        ]}
        onChange={setDigitSet}
        testId="settings-digits"
      />
      <p className="text-small text-muted-foreground">{t("core.settings.appearance.theme_hint")}</p>
    </Panel>
  );
}

function ModulesSection() {
  const t = useT();
  const dt = useDynamicT();
  const toast = useToast();
  const registry = useModules();
  return (
    <Panel title={t("core.settings.section.modules")}>
      <p className="text-small text-muted-foreground">{t("core.settings.modules.hint")}</p>
      <ul className="flex flex-col divide-y" data-testid="modules-list">
        {registry.all.map((m) => (
          <li key={m.id} className="flex min-h-touch items-center justify-between gap-3 py-3">
            <span className="flex flex-col">
              <span className="font-medium">{m.labelKey ? dt(m.labelKey) : m.id}</span>
              {m.descriptionKey ? (
                <span className="text-small text-muted-foreground">{dt(m.descriptionKey)}</span>
              ) : null}
            </span>
            {m.optional ? (
              <Switch
                checked={registry.isEnabled(m.id)}
                onCheckedChange={(on) => {
                  registry.setEnabled(m.id, on);
                  toast.add({
                    title: t(on ? "core.settings.modules.on_toast" : "core.settings.modules.off_toast", {
                      name: m.labelKey ? dt(m.labelKey) : m.id,
                    }),
                    type: "success",
                  });
                }}
                aria-label={m.labelKey ? dt(m.labelKey) : m.id}
                data-testid={`module-switch-${m.id}`}
              />
            ) : (
              <StatusChip tone="posted">{t("core.settings.modules.always_on")}</StatusChip>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Settings: section list on the start side, one section at a time; modules add their own pages. */
export function SettingsScreen() {
  const t = useT();
  const dt = useDynamicT();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const { enabled } = useModules();
  const params = useParams({ strict: false }) as { section?: string };
  const section = params.section ?? "company";
  const settings = useCoreQuery("core.settings.get", {});
  const modulePages = enabled.flatMap((m) => m.settingsPages ?? []).sort((a, b) => a.order - b.order);
  const entries: { id: string; label: string; icon: IconComponent }[] = [
    ...CORE_SECTIONS.map((s) => ({ id: s.id, label: t(`core.settings.section.${s.id}`), icon: s.icon })),
    ...modulePages.map((p) => ({ id: p.id, label: dt(p.titleKey), icon: p.icon })),
  ];
  const page = modulePages.find((p) => p.id === section);
  const known = entries.some((e) => e.id === section);

  useEffect(() => {
    if (!known && settings.data) navigate({ to: "/settings", replace: true });
  }, [known, settings.data, navigate]);

  let body: ReactNode = null;
  if (settings.data) {
    const s = settings.data;
    // Remount each form when the server copy changes so drafts start from saved values.
    const k = (v: unknown) => JSON.stringify(v);
    body =
      section === "company" ? (
        <CompanySection key={k(s.company)} settings={s} />
      ) : section === "country" ? (
        <CountrySection key={k(s.profile)} settings={s} />
      ) : section === "numbering" ? (
        <NumberingSection key={k(s.numbering)} settings={s} />
      ) : section === "users" ? (
        <UsersSection settings={s} />
      ) : section === "devices" ? (
        <DevicesSection settings={s} />
      ) : section === "backup" ? (
        <BackupSection key={k(s.backup)} settings={s} />
      ) : section === "appearance" ? (
        <AppearanceSection />
      ) : section === "modules" ? (
        <ModulesSection />
      ) : page ? (
        <page.component />
      ) : null;
  }

  return (
    <Screen title={t("core.settings.title")} description={t("core.settings.description")} testId="settings">
      <div className="grid gap-4 lg:grid-cols-[14rem_1fr]">
        <nav aria-label={t("core.settings.title")} className="hidden lg:block">
          <ul className="sticky top-4 flex flex-col gap-0.5">
            {entries.map((e) => {
              const Icon = e.icon;
              const active = e.id === section;
              return (
                <li key={e.id}>
                  <Link
                    to="/settings/$section"
                    params={{ section: e.id }}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-9 items-center gap-2 rounded-lg px-3 text-small transition-colors motion-reduce:transition-none",
                      active
                        ? "bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    <Icon aria-hidden className="size-4" />
                    {e.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="lg:hidden">
          <NativeSelect
            aria-label={t("core.settings.title")}
            value={section}
            onChange={(e) => navigate({ to: "/settings/$section", params: { section: e.target.value } })}
          >
            {entries.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-col gap-4" data-testid={`settings-${section}`}>
          <QueryState
            pending={settings.isPending}
            error={settings.error ? errorText(settings.error) : null}
            onRetry={() => settings.refetch()}
            rows={6}
          >
            {body}
          </QueryState>
        </div>
      </div>
    </Screen>
  );
}
