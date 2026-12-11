import { decAdd, decMul, decStr, intStr, parseUserDecimal } from "@sarbast/client-core";
import type { MakingCharge } from "@sarbast/client-gold";
import { dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  QueryState,
  useToast,
} from "@sarbast/ui-kit";
import { Plus } from "lucide-react";
import { useState } from "react";
import { toMinor, useGoldErrorText, useGoldMutation, useGoldQuery } from "./lib";
import { FormDialog, SelectField, TextField } from "./ui";

/**
 * The wage a rule gives one piece, as the text of the wage box (IQD has no decimals).
 * A percent rule needs the weight and today's sell price of the karat; `null` until both are known.
 */
export function wageFrom(
  rule: MakingCharge,
  weight: string,
  sellPerGram: string | undefined,
): { wage_mode: "per_gram" | "fixed"; wage: string } | null {
  const factor = decMul(decAdd("100", rule.adjust_percent), "0.01", 4);
  if (rule.basis !== "percent") return { wage_mode: rule.basis, wage: decMul(rule.amount_minor, factor, 0) };
  const grams = parseUserDecimal(weight);
  if (grams === null || sellPerGram === undefined) return null;
  const value = decMul(grams, sellPerGram, 3);
  return { wage_mode: "fixed", wage: decMul(decMul(decMul(value, rule.percent, 5), "0.01", 7), factor, 0) };
}

function RuleDialog({ rule, onClose }: { rule: MakingCharge | null; onClose: () => void }) {
  const t = useT();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.making.save");
  const [code, setCode] = useState(rule?.code ?? "");
  const [name, setName] = useState(rule?.name ?? "");
  const [basis, setBasis] = useState<MakingCharge["basis"]>(rule?.basis ?? "per_gram");
  const [amount, setAmount] = useState(rule && rule.amount_minor !== "0" ? rule.amount_minor : "");
  const [percent, setPercent] = useState(rule && rule.basis === "percent" ? rule.percent : "");
  const [adjust, setAdjust] = useState(rule && rule.adjust_percent !== "0" ? rule.adjust_percent : "");
  const [note, setNote] = useState(rule?.note ?? "");
  const [tried, setTried] = useState(false);

  const isPercent = basis === "percent";
  const amountMinor = amount.trim() ? toMinor(amount) : null;
  const pct = parseUserDecimal(percent);
  const adj = adjust.trim() ? parseUserDecimal(adjust) : "0";
  const badValue = isPercent ? pct === null || pct.startsWith("-") : amountMinor === null || amountMinor.startsWith("-");
  const required = t("gold.validation.required");
  const submit = () => {
    setTried(true);
    if (!code.trim() || !name.trim() || badValue || adj === null) return;
    save.mutate(
      {
        ...(rule ? { id: rule.id } : {}),
        code: code.trim(),
        name: name.trim(),
        basis,
        amount_minor: isPercent ? intStr("0") : amountMinor!,
        percent: decStr(isPercent ? pct! : "0"),
        adjust_percent: decStr(adj),
        note: note.trim(),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(rule ? "gold.making.edit" : "gold.making.add")}
      submitLabel={t("gold.common.save")}
      pending={save.isPending}
      onSubmit={submit}
      testId="making-edit"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <TextField
          label={t("gold.making.code")}
          value={code}
          onChange={setCode}
          error={tried && !code.trim() ? required : null}
          required
          testId="making-code"
        />
        <TextField
          label={t("gold.making.name")}
          value={name}
          onChange={setName}
          error={tried && !name.trim() ? required : null}
          required
          testId="making-name"
        />
        <SelectField
          label={t("gold.making.basis")}
          value={basis}
          onChange={(v) => setBasis(v as MakingCharge["basis"])}
          options={(["per_gram", "fixed", "percent"] as const).map((b) => ({
            value: b,
            label: t(`gold.making.basis.${b}`),
          }))}
        />
        <TextField
          label={t(isPercent ? "gold.making.percent" : "gold.making.amount")}
          value={isPercent ? percent : amount}
          onChange={isPercent ? setPercent : setAmount}
          error={tried && badValue ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
          required
          testId="making-value"
        />
        <TextField
          label={t("gold.making.adjust")}
          value={adjust}
          onChange={setAdjust}
          error={tried && adj === null ? t("gold.validation.number") : null}
          dir="ltr"
          inputMode="decimal"
        />
        <TextField label={t("gold.making.note")} value={note} onChange={setNote} />
      </div>
      {save.error ? (
        <p role="alert" className="text-small text-destructive">
          {errorText(save.error)}
        </p>
      ) : null}
    </FormDialog>
  );
}

/** The shop's making-charge rules; one is picked while tagging a piece. */
export function MakingDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.making.list", {});
  const remove = useGoldMutation("gold.making.delete");
  const [editing, setEditing] = useState<{ rule: MakingCharge | null } | null>(null);
  const rules = list.data ?? [];

  if (editing) return <RuleDialog rule={editing.rule} onClose={() => setEditing(null)} />;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} data-testid="making">
        <DialogHeader>
          <DialogTitle>{t("gold.making.title")}</DialogTitle>
        </DialogHeader>
        <QueryState
          pending={list.isPending}
          error={list.error ? errorText(list.error) : null}
          onRetry={() => list.refetch()}
        >
          {rules.length === 0 ? <p className="text-muted-foreground">{t("gold.making.empty")}</p> : null}
          <ul className="flex flex-col divide-y">
            {rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <bdi dir="ltr">{r.code}</bdi>
                <span className="font-medium">{r.name}</span>
                <span className="text-muted-foreground">{t(`gold.making.basis.${r.basis}`)}</span>
                <bdi dir="ltr">{r.basis === "percent" ? `${r.percent}%` : r.amount_minor}</bdi>
                <span className="ms-auto flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditing({ rule: r })}>
                    {t("gold.making.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() =>
                      remove.mutate({ id: r.id }, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) })
                    }
                  >
                    {t("gold.making.delete")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </QueryState>
        <Button type="button" onClick={() => setEditing({ rule: null })} data-testid="making-add">
          <Plus aria-hidden />
          {t("gold.making.add")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
