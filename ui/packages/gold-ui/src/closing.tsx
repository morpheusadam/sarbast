import type { ClosingOptions } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, Checkbox, Label, QueryState, readLast, useFocusReturn, useToast, writeLast } from "@sarbast/ui-kit";
import { Archive, Check, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  asDate,
  CARRY_KEYS,
  type CarryKey,
  closingKeyAction,
  closingProblem,
  defaultClosing,
  normalizeClosing,
} from "./closing-options";
import { useGoldErrorText, useGoldMutation, useGoldQuery } from "./lib";
import { DateBox, LookupField, Panel, Screen } from "./ui";

const KEY_APPLY = "F6";
const KEY_EXIT = "Esc";

function Toggle({
  id,
  label,
  on,
  change,
  disabled,
}: {
  id: string;
  label: string;
  on: boolean;
  change: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={on} disabled={disabled} onCheckedChange={(c) => change(c === true)} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );
}

/** Closing document («پاکسازی اطلاعات (سند اختتامیه)»): carries balances forward and archives old documents. Nothing is deleted. */
export function ClosingScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const id = useId();
  // G-C113: scope and carry date start from the last values used on this device (closing has no box or currency)
  const [opt, setOpt] = useState<ClosingOptions>(() => {
    const base = defaultClosing("");
    const scope = readLast("gold.closing.scope");
    const carry = readLast("gold.closing.carry_date");
    return normalizeClosing({
      ...base,
      scope: scope === "tags_only" ? "tags_only" : base.scope,
      carry_date: carry === "head" || carry === "cutoff_next" ? carry : base.carry_date,
    });
  });
  const [ask, setAsk] = useState(false);
  useFocusReturn(ask);
  const set = (patch: Partial<ClosingOptions>) => setOpt((o) => normalizeClosing({ ...o, ...patch }));
  const setCarry = (k: CarryKey, on: boolean) => setOpt((o) => ({ ...o, carry: { ...o.carry, [k]: on } }));
  const problem = closingProblem(opt);

  const coins = useGoldQuery("gold.coin.list", {});
  const history = useGoldQuery("gold.closing.list", {});
  const preview = useGoldQuery("gold.closing.preview", opt, opt.cutoff !== "");
  const apply = useGoldMutation("gold.closing.apply");
  const blocked = preview.data?.blocked ?? [];
  const tagsOnly = opt.scope === "tags_only";
  const coinsOnly = opt.coin_codes.length > 0;
  const coinList = useMemo(() => coins.data ?? [], [coins.data]);
  const canRun = !problem && blocked.length === 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = closingKeyAction(e.key);
      if (a === "apply") {
        e.preventDefault();
        if (canRun) setAsk(true);
      } else if (a === "exit") setAsk(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canRun]);

  const run = async () => {
    setAsk(false);
    try {
      const rec = await apply.mutateAsync(normalizeClosing(opt));
      toast.add({
        title: t("gold.closing.done", { number: rec.number, count: fmt.number(String(rec.archived_documents)) }),
        type: "success",
      });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };

  return (
    <Screen title={t("gold.closing.title")} description={t("gold.closing.description")} testId="gold-closing">
      <Panel title={t("gold.closing.box")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <LookupField
            autoFocus
            label={t("gold.closing.scope")}
            value={opt.scope}
            onChange={(v) => {
              writeLast("gold.closing.scope", v);
              set({ scope: v === "tags_only" ? "tags_only" : "all" });
            }}
            options={[
              { value: "all", label: t("gold.closing.scope_all") },
              { value: "tags_only", label: t("gold.closing.scope_tags") },
            ]}
            testId="closing-scope"
          />
          <div className="grid gap-1">
            <Label>{t("gold.closing.cutoff")}</Label>
            <DateBox value={opt.cutoff} onChange={(cutoff) => set({ cutoff: asDate(cutoff) })} />
          </div>
          <LookupField
            label={t("gold.closing.carry_date")}
            value={opt.carry_date}
            onChange={(v) => {
              writeLast("gold.closing.carry_date", v);
              set({ carry_date: v === "head" ? "head" : "cutoff_next" });
            }}
            options={[
              { value: "cutoff_next", label: t("gold.closing.carry_date_next") },
              { value: "head", label: t("gold.closing.carry_date_head") },
            ]}
          />
        </div>
      </Panel>

      <Panel title={t("gold.closing.carry")}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="closing-carry">
          {CARRY_KEYS.map((k) => (
            <Toggle
              key={k}
              id={`${id}-${k}`}
              label={t(`gold.closing.carry.${k}`)}
              on={opt.carry[k]}
              change={(v) => setCarry(k, v)}
              disabled={tagsOnly && k !== "tags"}
            />
          ))}
        </div>
        <Toggle
          id={`${id}-coins-only`}
          label={t("gold.closing.coins_only")}
          on={coinsOnly}
          change={(v) => set({ coin_codes: v ? coinList.slice(0, 1).map((c) => c.id) : [] })}
        />
        {coinsOnly ? (
          <div className="flex flex-wrap gap-3" data-testid="closing-coins">
            {coinList.map((c) => (
              <Toggle
                key={c.id}
                id={`${id}-coin-${c.id}`}
                label={c.name}
                on={opt.coin_codes.includes(c.id)}
                change={(v) =>
                  set({ coin_codes: v ? [...opt.coin_codes, c.id] : opt.coin_codes.filter((x) => x !== c.id) })
                }
              />
            ))}
          </div>
        ) : null}
      </Panel>

      <Panel title={t("gold.closing.archive")}>
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle
            id={`${id}-docs`}
            label={t("gold.closing.archive_documents")}
            on={opt.archive_documents}
            change={(v) => set({ archive_documents: v })}
          />
          <Toggle
            id={`${id}-work`}
            label={t("gold.closing.archive_work_names")}
            on={opt.archive_work_names}
            change={(v) => set({ archive_work_names: v })}
            disabled={tagsOnly}
          />
          <Toggle
            id={`${id}-log`}
            label={t("gold.closing.archive_activity_log")}
            on={opt.archive_activity_log}
            change={(v) => set({ archive_activity_log: v })}
            disabled={tagsOnly}
          />
          <Toggle
            id={`${id}-parties`}
            label={t("gold.closing.archive_parties_no_carry")}
            on={opt.archive_parties_no_carry}
            change={(v) => set({ archive_parties_no_carry: v })}
            disabled={tagsOnly}
          />
        </div>
        <p className="text-small text-muted-foreground">{t("gold.closing.never_deleted")}</p>
      </Panel>

      <Panel title={t("gold.closing.preview")} testId="closing-preview">
        {opt.cutoff === "" ? (
          <p className="text-small">{t("gold.closing.cutoff_required")}</p>
        ) : (
          <QueryState
            pending={preview.isPending}
            error={preview.error ? errorText(preview.error) : null}
            onRetry={() => preview.refetch()}
            rows={3}
          >
            {preview.data ? (
              <div className="grid gap-1 text-small">
                <span>
                  {t("gold.closing.preview_documents", { count: fmt.number(String(preview.data.documents)) })}
                </span>
                <span>{t("gold.closing.preview_tags", { count: fmt.number(String(preview.data.tag_documents)) })}</span>
                <span>
                  {t("gold.closing.preview_balances", { count: fmt.number(String(preview.data.party_balances)) })}
                </span>
                {blocked.includes("gold.closing.balance_not_zero") ? (
                  <span className="text-destructive" role="alert">
                    {t("gold.closing.balance_not_zero")}
                  </span>
                ) : null}
              </div>
            ) : null}
          </QueryState>
        )}
      </Panel>

      {ask ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-lg border p-2"
          role="alertdialog"
          aria-label={t("gold.closing.apply")}
          data-testid="closing-ask"
        >
          <span className="text-small">{t("gold.closing.ask")}</span>
          <Button size="sm" disabled={apply.isPending} onClick={() => void run()}>
            <Check aria-hidden />
            {t("gold.closing.confirm")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAsk(false)}>
            {t("gold.closing.cancel")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button disabled={!canRun || apply.isPending} onClick={() => setAsk(true)} data-testid="closing-apply">
            <Archive aria-hidden />
            {t("gold.closing.apply")} <kbd className="text-caption opacity-70">{KEY_APPLY}</kbd>
          </Button>
          <Button variant="outline" onClick={() => setOpt(defaultClosing(""))}>
            <X aria-hidden />
            {t("gold.closing.exit")} <kbd className="text-caption opacity-70">{KEY_EXIT}</kbd>
          </Button>
        </div>
      )}
      {problem ? (
        <p className="text-small text-muted-foreground">{t(problem as "gold.closing.cutoff_required")}</p>
      ) : null}

      <Panel title={t("gold.closing.history")}>
        <QueryState
          pending={history.isPending}
          error={history.error ? errorText(history.error) : null}
          onRetry={() => history.refetch()}
          rows={2}
        >
          {(history.data ?? []).length === 0 ? (
            <p className="text-small">{t("gold.closing.history_empty")}</p>
          ) : (
            <ul className="grid gap-1 text-small" data-testid="closing-history">
              {(history.data ?? []).map((r) => (
                <li key={r.id}>
                  {r.number} {r.cutoff}{" "}
                  {t("gold.closing.history_row", {
                    docs: fmt.number(String(r.archived_documents)),
                    carried: fmt.number(String(r.carried_lines)),
                  })}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </Panel>
    </Screen>
  );
}
