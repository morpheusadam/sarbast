import { type BulkPriceInput, type Money, type PriceList, parseUserDecimal } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Amount, Button, EmptyState, QueryState, ToggleGroup, ToggleGroupItem, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { usePriceNames } from "./shop-common";

const LISTS: readonly PriceList[] = ["retail", "wholesale", "colleague"];

/** What the owner calls the second and third price, and how long a supplier takes. */
function Names() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.price.settings_get", {});
  const save = useCoreMutation("core.price.settings_save");
  const [second, setSecond] = useState<string>();
  const [third, setThird] = useState<string>();

  return (
    <Panel title={t("core.price.names")} testId="price-names">
      <form
        className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(
            {
              second_name: (second ?? settings.data?.second_name ?? "").trim(),
              third_name: (third ?? settings.data?.third_name ?? "").trim(),
            },
            {
              onSuccess: () => toast.add({ title: t("core.price.saved"), type: "success" }),
              onError: (err) => toast.add({ title: errorText(err), type: "error" }),
            },
          );
        }}
      >
        <TextField
          label={t("core.price.second")}
          value={second ?? settings.data?.second_name ?? ""}
          onChange={setSecond}
          example={t("core.price.second_example")}
        />
        <TextField
          label={t("core.price.third")}
          value={third ?? settings.data?.third_name ?? ""}
          onChange={setThird}
          example={t("core.price.third_example")}
        />
        <Button type="submit" variant="outline" disabled={save.isPending}>
          {t("core.common.save")}
        </Button>
      </form>
    </Panel>
  );
}

/** Which customers pay the second or third price. */
function Customers() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const names = usePriceNames();
  const parties = useCoreQuery("core.party.list", {}).data ?? [];
  const levels = useCoreQuery("core.price.levels", {}).data ?? [];
  const set = useCoreMutation("core.price.level_set");
  const [party, setParty] = useState("");
  const [level, setLevel] = useState<PriceList>("wholesale");
  const put = (party_id: string, next: PriceList) =>
    set.mutate({ party_id, level: next }, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) });
  const nameOf = (id: string) => parties.find((p) => p.id === id)?.name ?? "";

  return (
    <Panel title={t("core.price.customers")} testId="price-customers">
      <div className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
        <SelectField
          searchable
          label={t("core.price.customer")}
          placeholder={t("core.price.customer_pick")}
          value={party}
          onChange={setParty}
          options={parties.map((p) => ({ value: p.id, label: p.name }))}
        />
        <SelectField
          label={t("core.price.pays")}
          value={level}
          onChange={(v) => setLevel(v as PriceList)}
          options={LISTS.filter((l) => l !== "retail").map((l) => ({ value: l, label: names[l] }))}
        />
        <Button
          variant="outline"
          disabled={!party || set.isPending}
          onClick={() => {
            put(party, level);
            setParty("");
          }}
        >
          {t("core.common.add")}
        </Button>
      </div>
      {levels.length ? (
        <ul className="divide-y">
          {levels.map((l) => (
            <li key={l.party_id} className="flex min-h-11 flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{nameOf(l.party_id)}</strong> · {names[l.level]}
              </span>
              <Button variant="ghost" size="sm" onClick={() => put(l.party_id, "retail")}>
                {t("core.common.remove")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-small text-muted-foreground">{t("core.price.everyone_retail", { name: names.retail })}</p>
      )}
    </Panel>
  );
}

/** Change many prices at once: by percent or amount, rounded, seen before it happens, and undone after. */
function Bulk() {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const names = usePriceNames();
  const unit = baseUnit();
  const categories = useCoreQuery("core.item.query", { page_size: 1 }).data?.categories ?? [];
  const batches = useCoreQuery("core.price.batches", {}).data ?? [];
  const preview = useCoreMutation("core.price.bulk");
  const apply = useCoreMutation("core.price.bulk");
  const undo = useCoreMutation("core.price.undo");
  const [f, setF] = useState({
    category: "all",
    search: "",
    list: "retail" as PriceList,
    from: "retail" as PriceList | "cost",
    mode: "percent" as BulkPriceInput["mode"],
    way: "up" as "up" | "down",
    value: "",
    round: "",
  });
  const [tried, setTried] = useState(false);
  // any change to the question makes the old answer stale
  const set = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }));
    preview.reset();
  };

  const question = (): BulkPriceInput | null => {
    const text = f.value.trim();
    const amount = f.mode === "amount" ? toMinor(text, unit) : parseUserDecimal(text);
    const step = f.round.trim() ? toMinor(f.round, unit) : "1";
    if (!text || !amount || Number(amount) <= 0 || !step) return null;
    return {
      category: f.category === "all" ? undefined : f.category,
      search: f.search.trim() || undefined,
      list: f.list,
      from: f.from,
      mode: f.mode,
      value: f.way === "down" ? `-${amount}` : amount,
      round: step,
    };
  };
  const show = () => {
    setTried(true);
    const q = question();
    if (q) preview.mutate(q, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) });
  };
  const cell = (m: Money | null) => (m ? <Amount value={money.amount(m)} /> : t("core.common.none"));
  const result = preview.data;

  return (
    <>
      <Panel title={t("core.price.bulk")} testId="price-bulk">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <SelectField
            label={t("core.item.category")}
            value={f.category}
            onChange={(category) => set({ category })}
            options={[
              { value: "all", label: t("core.item.all_categories") },
              ...categories.map((c) => ({ value: c, label: c })),
            ]}
          />
          <TextField label={t("core.price.only_named")} value={f.search} onChange={(search) => set({ search })} />
          <SelectField
            label={t("core.price.change")}
            value={f.list}
            onChange={(v) => set({ list: v as PriceList, from: v as PriceList })}
            options={LISTS.map((l) => ({ value: l, label: names[l] }))}
          />
          <SelectField
            label={t("core.price.based_on")}
            value={f.from}
            onChange={(v) => set({ from: v as PriceList | "cost" })}
            options={[
              ...LISTS.map((l) => ({ value: l as string, label: names[l] })),
              { value: "cost", label: t("core.item.buy_price") },
            ]}
          />
          <div className="grid grid-cols-2 gap-2">
            <ToggleGroup
              value={[f.way]}
              onValueChange={(v) => v[0] && set({ way: v[0] as "up" | "down" })}
              aria-label={t("core.price.way")}
              variant="outline"
              className="grid grid-cols-2 self-end"
            >
              <ToggleGroupItem value="up" className="min-h-11">
                {t("core.price.up")}
              </ToggleGroupItem>
              <ToggleGroupItem value="down" className="min-h-11">
                {t("core.price.down")}
              </ToggleGroupItem>
            </ToggleGroup>
            <ToggleGroup
              value={[f.mode]}
              onValueChange={(v) => v[0] && set({ mode: v[0] as BulkPriceInput["mode"] })}
              aria-label={t("core.price.mode")}
              variant="outline"
              className="grid grid-cols-2 self-end"
            >
              <ToggleGroupItem value="percent" className="min-h-11">
                {t("core.price.percent")}
              </ToggleGroupItem>
              <ToggleGroupItem value="amount" className="min-h-11">
                {t("core.price.amount")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <TextField
            label={t(f.mode === "percent" ? "core.price.how_percent" : "core.price.how_amount")}
            value={f.value}
            onChange={(value) => set({ value })}
            inputMode="decimal"
            entry={f.mode === "percent" ? "number" : "money"}
            error={tried && !question() ? t("core.validation.number") : null}
            testId="price-value"
          />
          <TextField
            label={t("core.price.round")}
            value={f.round}
            onChange={(round) => set({ round })}
            inputMode="decimal"
            entry="money"
            hint={t("core.price.round_hint")}
          />
        </div>
        <Button
          className="self-start"
          variant="outline"
          disabled={preview.isPending}
          onClick={show}
          data-testid="price-preview"
        >
          {t("core.price.preview")}
        </Button>
        {result ? (
          result.changed === 0 ? (
            <EmptyState title={t("core.price.nothing")} />
          ) : (
            <div className="flex flex-col gap-3" data-testid="price-result">
              <p className="font-medium">{t("core.price.will_change", { count: fmt.number(result.changed) })}</p>
              {result.skipped ? (
                <p className="text-small text-muted-foreground">
                  {t("core.price.skipped", { count: fmt.number(result.skipped) })}
                </p>
              ) : null}
              <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
                {result.rows.map((r) => (
                  <li key={r.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3">
                    <span>{r.name}</span>
                    <span>
                      {cell(r.old)} → <strong>{cell(r.new)}</strong>
                    </span>
                  </li>
                ))}
              </ul>
              <Button
                className="self-start"
                disabled={apply.isPending}
                data-testid="price-apply"
                onClick={() => {
                  const q = question();
                  if (q)
                    apply.mutate(
                      { ...q, apply: true },
                      {
                        onSuccess: (r) => {
                          toast.add({
                            title: t("core.price.changed", { count: fmt.number(r.changed) }),
                            type: "success",
                          });
                          set({ value: "" });
                          setTried(false);
                        },
                        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                      },
                    );
                }}
              >
                {t("core.price.apply", { count: fmt.number(result.changed) })}
              </Button>
            </div>
          )
        ) : null}
      </Panel>
      {batches.length ? (
        <Panel title={t("core.price.recent")} testId="price-batches">
          <ul className="divide-y">
            {batches.map((b) => (
              <li key={b.batch} className="flex min-h-11 flex-wrap items-center justify-between gap-2">
                <span>
                  {fmt.date(b.date)} · {names[b.list]} · {t("core.price.items_count", { count: fmt.number(b.count) })}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="price-undo"
                  disabled={undo.isPending}
                  onClick={() =>
                    undo.mutate(
                      { batch: b.batch },
                      {
                        onSuccess: (r) =>
                          toast.add({
                            title: t("core.price.undone", {
                              count: fmt.number(r.restored),
                              kept: fmt.number(r.kept),
                            }),
                            type: "success",
                          }),
                        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                      },
                    )
                  }
                >
                  {t("core.price.undo")}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}

/** The shop's price lists. */
export function ShopPricesScreen() {
  const t = useT();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.price.settings_get", {});
  return (
    <Screen title={t("core.price.title")} description={t("core.price.description")}>
      <QueryState
        pending={settings.isPending}
        error={settings.error ? errorText(settings.error) : null}
        onRetry={() => settings.refetch()}
        rows={4}
      >
        <Bulk />
        <Names />
        <Customers />
      </QueryState>
    </Screen>
  );
}
