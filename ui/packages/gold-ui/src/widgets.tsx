import { decAbs, decCmp, decIsZero, toUserDecimal, isoDate } from "@sarbast/client-core";
import type { GoldSettings, Karat, MadeGoodsOptions } from "@sarbast/client-gold";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import type { PartyFieldsProps } from "@sarbast/sdk";
import {
  Amount,
  BarChart,
  Button,
  Checkbox,
  cn,
  QueryState,
  StatCard,
  StatusChip,
  Switch,
  useDevicePref,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { Circle, CircleCheck, Coins, FlaskConical, Gem, Lock, Save, Scale, TriangleAlert } from "lucide-react";
import { useState } from "react";
import {
  KARATS,
  positiveError,
  toGrams,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  localToday,
  workingDay,
  useGoldT,
  useRefKarat,
} from "./lib";
import { ScalePanel } from "./scale";
import { goldStartSteps } from "./start-steps";
import { FormDialog, LookupField, Panel, TextField } from "./ui";

/** Dashboard: today's 21k sell rate and change. */
export function RateWidget() {
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const rate = useGoldQuery("gold.rate.today", {});
  const r21 = rate.data?.karats.find((k) => k.karat === refKarat);
  const stale = rate.data !== undefined && rate.data.date !== localToday();
  return (
    <StatCard
      testId="widget-gold-rate"
      label={t("gold.widget.rate")}
      icon={Coins}
      value={r21 ? <Amount value={fmt.amount(r21.sell)} unit={fmt.currency(baseUnit())} /> : t("gold.common.loading")}
      delta={
        rate.data
          ? { text: g.pct(rate.data.change_pct), tone: rate.data.change_pct.startsWith("-") ? "loss" : "profit" }
          : undefined
      }
      hint={
        <span className="flex flex-wrap items-center gap-1">
          {stale ? (
            <StatusChip tone="warning">
              <TriangleAlert aria-hidden className="size-3" />
              {t("gold.counter.rate_stale")}
            </StatusChip>
          ) : null}
          <Link to="/gold/rates" className="text-brand-text hover:underline">
            {t("gold.widget.set_rates")}
          </Link>
        </span>
      }
    />
  );
}

/** Dashboard: grams in stock per karat. */
export function StockWidget() {
  const t = useGoldT();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const dash = useGoldQuery("gold.dashboard", {});
  const data = (dash.data?.stock_by_karat ?? []).map((s) => ({
    label: g.karat(s.karat),
    value: Number(s.weight),
    display: g.grams(s.weight),
  }));
  return (
    <Panel title={t("gold.widget.stock")} testId="widget-gold-stock" className="h-full">
      <QueryState
        pending={dash.isPending}
        error={dash.error ? errorText(dash.error) : null}
        onRetry={() => dash.refetch()}
        rows={3}
      >
        <BarChart data={data} height={160} tone="brand" />
        {dash.data ? (
          <p className="text-caption text-muted-foreground">
            {t("gold.widget.sold_today", {
              weight: g.grams(dash.data.sold_today_weight),
              amount: g.money(dash.data.sold_today_amount),
            })}
          </p>
        ) : null}
      </QueryState>
    </Panel>
  );
}

/** Dashboard: net unfixed gold (positive = customers owe us gold). */
export function UnfixedWidget() {
  const t = useGoldT();
  const g = useGoldFormat();
  const dash = useGoldQuery("gold.dashboard", {});
  const net = dash.data?.unfixed_net_21 ?? "0";
  const owesUs = decCmp(net, "0") >= 0;
  return (
    <StatCard
      testId="widget-gold-unfixed"
      label={t("gold.widget.unfixed")}
      icon={Scale}
      value={dash.data ? g.grams750(decAbs(net)) : t("gold.common.loading")}
      delta={
        dash.data && !decIsZero(net)
          ? {
              text: t(owesUs ? "gold.fixing.side_owes_us" : "gold.fixing.side_we_owe"),
              tone: owesUs ? "debit" : "credit",
            }
          : undefined
      }
      hint={
        <Link to="/gold/fixing" className="text-brand-text hover:underline">
          {t("gold.widget.open_fixing")}
        </Link>
      }
    />
  );
}

/** Dashboard: coins and bars in stock (pieces per coin, visible coins only). */
export function CoinWidget() {
  const t = useGoldT();
  const fmt = useFormat();
  const list = useGoldQuery("gold.coin.list", {});
  const coins = (list.data ?? []).filter((c) => !c.hidden && c.stock !== 0);
  const total = coins.reduce((n, c) => n + c.stock, 0);
  return (
    <StatCard
      testId="widget-gold-coins"
      label={t("gold.widget.coins")}
      icon={Coins}
      value={list.data ? t("gold.widget.coins_pieces", { count: fmt.number(String(total)) }) : t("gold.common.loading")}
      hint={
        <Link to="/gold/coins" className="text-brand-text hover:underline">
          {t("gold.widget.open_coins")}
        </Link>
      }
    />
  );
}

export function AssayWidget() {
  const t = useGoldT();
  const fmt = useFormat();
  const list = useGoldQuery("gold.assay.list", {});
  const waiting = (list.data ?? []).filter((a) => a.state === "posted").length;
  return (
    <StatCard
      testId="widget-gold-assay"
      label={t("gold.widget.assay")}
      icon={FlaskConical}
      value={
        list.data ? t("gold.widget.assay_waiting", { count: fmt.number(String(waiting)) }) : t("gold.common.loading")
      }
      hint={
        <Link to="/gold/assay" className="text-brand-text hover:underline">
          {t("gold.widget.open_assay")}
        </Link>
      }
    />
  );
}

/** Contacts list cell: the party's gold balance; one shared query serves every row. */
export function GoldBalanceCell({ partyId }: { partyId: string }) {
  const g = useGoldFormat();
  const all = useGoldQuery("gold.party.balances", {});
  const row = (all.data ?? []).find((b) => b.party_id === partyId);
  if (!row || decIsZero(row.weight)) return <span className="text-muted-foreground">-</span>;
  const owesUs = decCmp(row.weight, "0") > 0;
  return (
    <span className={cn("tabular-nums font-medium", owesUs ? "text-debit" : "text-credit")}>
      {g.grams750(decAbs(row.weight))}
    </span>
  );
}

/** Contact page: gold balance of this party by karat, with a shortcut to fix it. */
export function GoldBalancePanel({ partyId }: { partyId: string }) {
  const t = useGoldT();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const bal = useGoldQuery("gold.party.balance", { party_id: partyId });
  const limit = useGoldQuery("gold.party.limit", { party_id: partyId });
  const [editing, setEditing] = useState(false);
  const rows = (bal.data ?? []).filter((b) => !decIsZero(b.weight));
  return (
    <Panel
      title={t("gold.party.title")}
      testId="party-gold"
      actions={
        rows.length > 0 ? (
          <Button size="sm" variant="outline" render={<Link to="/gold/fixing" search={{ party: partyId }} />}>
            <Lock aria-hidden />
            {t("gold.fixing.fix")}
          </Button>
        ) : null
      }
    >
      <QueryState
        pending={bal.isPending}
        error={bal.error ? errorText(bal.error) : null}
        onRetry={() => bal.refetch()}
        rows={2}
      >
        {rows.length === 0 ? (
          <p className="flex items-center gap-2 text-small text-muted-foreground">
            <Gem aria-hidden className="size-4" />
            {t("gold.party.none")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((b) => {
              const owesUs = decCmp(b.weight, "0") > 0;
              return (
                <li key={b.karat} className="flex items-center justify-between gap-2 text-small">
                  <span className="font-medium">{g.karat(b.karat)}</span>
                  <span className="flex items-center gap-2">
                    <span className={cn("tabular-nums font-semibold", owesUs ? "text-debit" : "text-credit")}>
                      {g.grams(decAbs(b.weight))}
                    </span>
                    <StatusChip tone={owesUs ? "debit" : "credit"}>
                      {t(owesUs ? "gold.fixing.side_owes_us" : "gold.fixing.side_we_owe")}
                    </StatusChip>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
      {limit.data ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-small">
          <span className="text-muted-foreground">
            {t("gold.party.limit")}: {limit.data.weight ? g.grams(limit.data.weight) : t("gold.party.no_limit")}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            {t("gold.party.limit_edit")}
          </Button>
        </div>
      ) : null}
      {editing ? (
        <WeightLimitDialog
          partyId={partyId}
          initial={toUserDecimal(limit.data?.weight ?? "")}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </Panel>
  );
}

/** Account hint dialog: the gold balance of this party, one row per karat (the gold line of «مشخصات حساب»). */
export function GoldHintBalance({ partyId }: { partyId: string }) {
  const t = useGoldT();
  const g = useGoldFormat();
  const bal = useGoldQuery("gold.party.balance", { party_id: partyId });
  const rows = (bal.data ?? []).filter((b) => !decIsZero(b.weight));
  return (
    <div className="flex flex-col gap-1" data-testid="hint-gold">
      <span className="text-small text-muted-foreground">{t("gold.ppeople.hint.balance_gold")}</span>
      {rows.length === 0 ? (
        <span className="text-small tabular-nums">{t("gold.party.none")}</span>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {rows.map((b) => {
            const owesUs = decCmp(b.weight, "0") > 0;
            return (
              <li key={b.karat} className="flex items-center justify-between gap-2 text-small">
                <span className="font-medium">{g.karat(b.karat)}</span>
                <span className="flex items-center gap-2">
                  <span className={cn("tabular-nums font-semibold", owesUs ? "text-debit" : "text-credit")}>
                    {g.grams(decAbs(b.weight))}
                  </span>
                  <StatusChip tone={owesUs ? "debit" : "credit"}>
                    {t(owesUs ? "gold.fixing.side_owes_us" : "gold.fixing.side_we_owe")}
                  </StatusChip>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function WeightLimitDialog({ partyId, initial, onClose }: { partyId: string; initial: string; onClose: () => void }) {
  const t = useGoldT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.party.limit_set");
  const [weight, setWeight] = useState(initial);
  const [tried, setTried] = useState(false);
  const grams = weight.trim() ? toGrams(weight) : null;
  const key = weight.trim() ? positiveError(grams, weight, true) : null;
  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.party.limit_edit")}
      description={t("gold.party.limit_hint")}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={() => {
        setTried(true);
        if (key) return;
        save.mutate(
          { party_id: partyId, weight: grams },
          {
            onSuccess: () => {
              toast.add({ title: t("gold.party.limit_saved"), type: "success" });
              onClose();
            },
            onError: (e) => toast.add({ title: errorText(e), type: "error" }),
          },
        );
      }}
      testId="gold-limit-dialog"
    >
      <TextField
        label={t("gold.party.limit")}
        value={weight}
        onChange={setWeight}
        inputMode="decimal"
        dir="ltr"
        error={tried && key ? t(key) : null}
        testId="gold-limit-input"
        autoFocus
        entry="money"
        example={t("gold.example.amount")}
      />
    </FormDialog>
  );
}

function GoldSettingsForm({ initial }: { initial: GoldSettings }) {
  const t = useGoldT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.settings.save");
  const [v, setV] = useState(initial);
  const [pctText, setPctText] = useState<string>(toUserDecimal(initial.default_deduction_pct));
  const pct = toGrams(pctText);
  const pctKey = positiveError(pct, pctText, true);
  const pctErr = pctKey ? t(pctKey) : pct && decCmp(pct, "100") > 0 ? t("gold.validation.pct") : null;
  const karatErr = v.karats.length === 0 ? t("gold.settings.karats_required") : null;
  const dirty =
    JSON.stringify({
      ...v,
      default_deduction_pct:
        pctText === toUserDecimal(initial.default_deduction_pct) ? initial.default_deduction_pct : pctText,
    }) !== JSON.stringify(initial);

  const madePcts: Partial<Record<(typeof MADE_PCTS)[number], NonNullable<ReturnType<typeof toGrams>>>> = {};
  let madeErr = false;
  for (const k of MADE_PCTS) {
    const raw = v.made_goods[k].trim();
    const n = toGrams(raw === "" ? "0" : raw);
    if (!n || n.startsWith("-") || decCmp(n, "100") > 0) madeErr = true;
    else madePcts[k] = n;
  }
  const toggleKarat = (k: Karat, on: boolean) =>
    setV((s) => ({
      ...s,
      karats: on ? KARATS.filter((x) => x === k || s.karats.includes(x)) : s.karats.filter((x) => x !== k),
    }));

  const submit = () => {
    if (pctErr || karatErr || !pct || madeErr) return;
    save.mutate(
      { ...v, default_deduction_pct: pct, made_goods: { ...v.made_goods, ...madePcts } },
      {
        onSuccess: () => toast.add({ title: t("gold.settings.saved"), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <Panel title={t("gold.settings.title")} testId="gold-settings">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-small font-medium">{t("gold.settings.karats")}</legend>
        <div className="flex flex-wrap gap-4">
          {KARATS.map((k) => (
            <label key={k} className="flex min-h-touch items-center gap-2 text-small">
              <Checkbox checked={v.karats.includes(k)} onCheckedChange={(on) => toggleKarat(k, on === true)} />
              {g.karatAssay(k)}
            </label>
          ))}
        </div>
        {karatErr ? <p className="text-caption text-destructive">{karatErr}</p> : null}
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        <LookupField
          label={t("gold.settings.wage_mode")}
          value={v.default_wage_mode}
          onChange={(m) =>
            setV((s) => ({
              ...s,
              default_wage_mode: m === "fixed" ? "fixed" : m === "percent" ? "percent" : "per_gram",
            }))
          }
          options={[
            { value: "per_gram", label: t("gold.tags.wage_per_gram") },
            { value: "fixed", label: t("gold.tags.wage_fixed") },
            { value: "percent", label: t("gold.tags.wage_percent") },
          ]}
        />
        <LookupField
          example={t("gold.example.ayar")}
          label={t("gold.settings.ref_karat")}
          value={String(v.ref_karat)}
          onChange={(m) => setV((s) => ({ ...s, ref_karat: Number(m) }))}
          options={KARATS.map((k) => ({ value: String(k), label: g.karatAssay(k) }))}
        />
        <TextField
          label={t("gold.settings.deduction")}
          value={pctText}
          onChange={setPctText}
          dir="ltr"
          inputMode="decimal"
          error={pctErr}
          hint={t("gold.settings.deduction_hint")}
          entry="percent"
          example={t("gold.example.percent")}
        />
        <LookupField
          label={t("gold.settings.rate_source")}
          value={v.rate_source}
          onChange={(m) => setV((s) => ({ ...s, rate_source: m === "market" ? "market" : "manual" }))}
          options={[
            { value: "manual", label: t("gold.settings.rate_manual") },
            { value: "market", label: t("gold.settings.rate_market") },
          ]}
        />
      </div>
      <label className="flex min-h-touch items-center justify-between gap-3">
        <span className="flex flex-col">
          <span className="font-medium">{t("gold.settings.display")}</span>
          <span className="text-small text-muted-foreground">{t("gold.settings.display_hint")}</span>
        </span>
        <Switch
          checked={v.show_customer_display}
          onCheckedChange={(on) => setV((s) => ({ ...s, show_customer_display: on }))}
        />
      </label>
      <label className="flex min-h-touch items-center justify-between gap-3">
        <span className="flex flex-col">
          <span className="font-medium">{t("gold.settings.scale_only")}</span>
          <span className="text-small text-muted-foreground">{t("gold.settings.scale_only_hint")}</span>
        </span>
        <Switch
          checked={v.scale_only_weight}
          onCheckedChange={(on) => setV((s) => ({ ...s, scale_only_weight: on }))}
        />
      </label>
      <MadeGoodsFields value={v.made_goods} onChange={(made_goods) => setV((s) => ({ ...s, made_goods }))} />
      <div className="flex items-center justify-end gap-3">
        {dirty ? <span className="text-caption text-warning">{t("gold.common.unsaved")}</span> : null}
        <Button onClick={submit} disabled={!dirty || save.isPending} data-testid="gold-settings-save">
          <Save aria-hidden />
          {t("gold.common.save")}
        </Button>
      </div>
    </Panel>
  );
}

const MADE_FLAGS = [
  "add_gold_pct_to_weight",
  "charge_by_count",
  "round_amount",
  "has_stones",
  "stone_not_in_total",
  "multiply_weight_by_count",
  "has_code",
  "show_stock_under_name",
  "show_last_documents",
  "force_count",
] as const;
const MADE_PCTS = ["default_tax_pct", "default_profit_pct", "auto_discount_pct"] as const;

/** Made-goods options: switches and default percents (TP-256). */
function MadeGoodsFields({ value, onChange }: { value: MadeGoodsOptions; onChange: (next: MadeGoodsOptions) => void }) {
  const t = useGoldT();
  return (
    <fieldset className="flex flex-col gap-2" data-testid="gold-made-goods">
      <legend className="mb-1 text-small font-medium">{t("gold.settings.made_goods")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {MADE_FLAGS.map((k) => (
          <label key={k} className="flex min-h-touch items-center gap-2 text-small">
            <Checkbox checked={value[k]} onCheckedChange={(on) => onChange({ ...value, [k]: on === true })} />
            {t(`gold.settings.made.${k}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {MADE_PCTS.map((k) => {
          const text = value[k];
          const n = toGrams(text);
          const bad = text.trim() !== "" && (!n || n.startsWith("-") || decCmp(n, "100") > 0);
          return (
            <TextField
              key={k}
              label={t(`gold.settings.made.${k}`)}
              value={text}
              onChange={(x) => onChange({ ...value, [k]: x })}
              inputMode="decimal"
              entry="percent"
              example={t("gold.example.percent")}
              error={bad ? t("gold.validation.pct") : null}
            />
          );
        })}
      </div>
    </fieldset>
  );
}

/** Settings > Gold: karats in use, default wage and trade-in deduction, rate source, display. */
export function GoldSettingsPage() {
  const errorText = useGoldErrorText();
  const s = useGoldQuery("gold.settings.get", {});
  return (
    <QueryState pending={s.isPending} error={s.error ? errorText(s.error) : null} onRetry={() => s.refetch()} rows={5}>
      {s.data ? <GoldSettingsForm key={JSON.stringify(s.data)} initial={s.data} /> : null}
      <ScalePanel />
    </QueryState>
  );
}

/** Metal statement of a party, shown under the money statement (opening included). */
export function GoldStatementPanel({ partyId }: { partyId: string }) {
  const t = useGoldT();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const st = useGoldQuery("gold.party.statement", { party_id: partyId });
  const lines = st.data?.lines ?? [];
  if (!st.isPending && !st.error && lines.length === 0) return null;
  return (
    <Panel title={t("gold.statement.title")} testId="party-gold-statement">
      <QueryState
        pending={st.isPending}
        error={st.error ? errorText(st.error) : null}
        onRetry={() => st.refetch()}
        rows={2}
      >
        <table className="w-full text-small">
          <thead>
            <tr className="text-start text-muted-foreground">
              <th className="text-start font-medium">{t("gold.statement.date")}</th>
              <th className="text-start font-medium">{t("gold.statement.number")}</th>
              <th className="text-end font-medium">{t("gold.statement.weight")}</th>
              <th className="text-end font-medium">{t("gold.statement.balance")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.number}-${i}`}>
                <td>{l.date}</td>
                <td>{l.kind === "opening" ? t("gold.statement.opening") : l.number}</td>
                <td className="text-end tabular-nums">{g.grams750(l.weight)}</td>
                <td className="text-end tabular-nums">{g.grams750(l.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </QueryState>
    </Panel>
  );
}

/** Optional opening gold (21k grams) in the new-contact dialog. */
export function GoldOpeningField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useGoldT();
  return (
    <TextField
      label={t("gold.party.opening_grams")}
      value={value}
      onChange={onChange}
      inputMode="decimal"
      dir="ltr"
      hint={t("gold.party.opening_hint")}
      entry="weight"
      example={t("gold.example.weight")}
    />
  );
}
/** Posts the opening gold of a party after it is created (21k, same side as the money). */
export function useGoldOpeningPost() {
  const post = useGoldMutation("gold.opening.post");
  const refKarat = useRefKarat();
  return async (partyId: string, value: string, side: "owes_us" | "we_owe") => {
    const weight = toGrams(value);
    if (!weight || decIsZero(weight)) return;
    await post.mutateAsync({
      date: isoDate(workingDay()),
      lines: [{ party_id: partyId, side, karat: refKarat, weight }],
    });
  };
}

/** Metal of the account: the first gold input of the contact dialog (default gold). */
export function GoldPartyMain({ profile, onChange }: PartyFieldsProps) {
  const t = useT();
  return (
    <LookupField
      label={t("core.profile.default_metal")}
      value={profile.default_metal || "gold"}
      onChange={(v) => onChange({ default_metal: v })}
      options={(["gold", "silver", "platinum"] as const).map((m) => ({ value: m, label: t(`gold.metal.${m}`) }))}
      testId="party-metal"
    />
  );
}
/** Gold inputs inside «more details»: return days and debt cap after the document number, show-by-karat at the end. */
export function GoldPartyMore({ profile, onChange, part }: PartyFieldsProps & { part: "mid" | "end" }) {
  const t = useT();
  if (part === "end")
    return (
      <label className="flex min-h-touch items-center gap-2 text-small font-medium">
        <Checkbox
          checked={profile.show_karat === "1"}
          onCheckedChange={(on) => onChange({ show_karat: on === true ? "1" : "" })}
          data-testid="party-show-karat"
        />
        {t("core.profile.show_karat")}
      </label>
    );
  return (
    <>
      <TextField
        label={t("core.profile.return_days")}
        value={profile.return_days ?? ""}
        onChange={(v) => onChange({ return_days: v })}
        inputMode="decimal"
        dir="ltr"
        entry="number"
        example={t("gold.example.count")}
      />
      <TextField
        label={t("core.profile.debt_limit_grams")}
        value={profile.debt_limit_grams ?? ""}
        onChange={(v) => onChange({ debt_limit_grams: v })}
        inputMode="decimal"
        dir="ltr"
        entry="weight"
        example={t("gold.example.weight")}
      />
    </>
  );
}
/** Metal picker of the opening-balance hub; the gold rows open for the metal chosen here. */
export function GoldOpeningHeader({ metal, onMetal }: { metal: string; onMetal: (v: string) => void }) {
  const t = useT();
  return (
    <LookupField
      label={t("core.profile.default_metal")}
      value={metal || "gold"}
      onChange={onMetal}
      options={(["gold", "silver", "platinum"] as const).map((m) => ({ value: m, label: t(`gold.metal.${m}`) }))}
      testId="opening-hub-metal"
    />
  );
}

/** Home and dashboard: the gold shop's first-day checklist. Hides itself once all steps are done or the shopkeeper hides it. */
export function GoldStartWidget() {
  const t = useGoldT();
  const fmt = useFormat();
  const rate = useGoldQuery("gold.rate.today", {});
  const tags = useGoldQuery("gold.tag.list", {});
  const [dismissed, setDismissed] = useDevicePref<boolean>("start.dismissed", false);
  if (dismissed || rate.data === undefined || tags.data === undefined) return null;
  const steps = goldStartSteps({
    today: localToday(),
    rateDate: rate.data.date,
    hasSellRate: rate.data.karats.some((k) => BigInt(k.sell.minor) > 0n),
    tagCount: tags.data.length,
    soldCount: tags.data.filter((x) => x.status === "sold").length,
  });
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done);
  return (
    <Panel
      title={t("gold.start.title")}
      testId="gold-start"
      actions={
        <Button variant="ghost" size="sm" onClick={() => setDismissed(true)} data-testid="gold-start-hide">
          {t("core.home.start.hide")}
        </Button>
      }
    >
      <p className="mb-2 text-small text-muted-foreground" data-testid="gold-start-progress">
        {t("core.home.start.progress", { done: fmt.number(String(done)), total: fmt.number(String(steps.length)) })}
      </p>
      <ol className="flex flex-col divide-y">
        {steps.map((step) => {
          const isNext = next?.id === step.id;
          return (
            <li key={step.id} data-testid={`gold-start-${step.id}`} data-done={step.done}>
              <Link
                to={step.to}
                aria-current={isNext ? "step" : undefined}
                className={cn(
                  "-mx-2 flex min-h-touch items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                  isNext && "bg-muted font-semibold",
                )}
              >
                <span className={cn("flex items-center gap-2", step.done && "text-muted-foreground line-through")}>
                  {step.done ? (
                    <CircleCheck aria-hidden className="size-4 text-success" />
                  ) : (
                    <Circle aria-hidden className="size-4 text-muted-foreground" />
                  )}
                  <span className="sr-only">
                    {t(step.done ? "core.home.start.sr_done" : "core.home.start.sr_todo")}
                  </span>
                  {t(step.labelKey)}
                </span>
                {isNext ? <span className="text-small text-muted-foreground">{t("core.home.start.next")}</span> : null}
              </Link>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
