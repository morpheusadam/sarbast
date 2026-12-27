import { dirOf, useLocale, useT } from "@sarbast/i18n";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, QueryState, useToast } from "@sarbast/ui-kit";
import { useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { SelectField, TextField } from "../ui";
import { Group, KeyLabel, useFormKeys } from "./master-lists";

/** The settings of the credit-payment company, in Tahesab's field order (TCREDIT_PAY_FORM). */
export const CREDIT_FIELDS = [
  "client_id",
  "client_secret",
  "username",
  "password",
  "branch",
  "terminal",
  "group_code",
  "group_title",
  "url",
] as const;
export type CreditField = (typeof CREDIT_FIELDS)[number];
// client_secret and password never go into the master list: they live in the server secret store (OS keychain).
const SECRET: readonly CreditField[] = ["client_secret", "password"];
const COMPANIES = ["snappay"] as const;

type Values = Record<CreditField | "company" | "log", string>;

const EMPTY: Values = {
  company: "snappay",
  client_id: "",
  client_secret: "",
  username: "",
  password: "",
  branch: "",
  terminal: "",
  group_code: "",
  group_title: "",
  url: "",
  log: "",
};

/** «پرداخت اعتباری»: where credit sales are sent. Stored as one master-list row per setting. */
export function CreditPayDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const all = useCoreQuery("core.list.list", {});
  const save = useCoreMutation("core.list.save");
  const saveSecret = useCoreMutation("core.secret.set");
  const secretState = useCoreQuery("core.secret.status", {});
  const isSet = (key: CreditField) => secretState.data?.slots[`credit_pay.${key}`] === true;
  const rows = (all.data ?? []).filter((x) => x.kind === "credit_pay");
  // Older versions kept the secrets as plain list rows: move them into the secret store once, then blank the row.
  const migrated = useRef(false);
  useEffect(() => {
    if (migrated.current || !all.data || !secretState.data) return;
    const legacy = rows.filter((r) => SECRET.includes(r.name as CreditField) && r.note);
    if (legacy.length === 0) return;
    migrated.current = true;
    void (async () => {
      for (const r of legacy) {
        if (!secretState.data.slots[`credit_pay.${r.name}`])
          await saveSecret.mutateAsync({ slot: `credit_pay.${r.name}`, value: r.note });
        await save.mutateAsync({ id: r.id, kind: "credit_pay", name: r.name, note: "" });
      }
    })();
    // runs once when both reads arrive; the saves are stable mutations
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all.data, secretState.data]);
  const [draft, setDraft] = useState<Partial<Values>>({});
  const stored = (key: keyof Values) =>
    SECRET.includes(key as CreditField) ? "" : (rows.find((r) => r.name === key)?.note ?? EMPTY[key]);
  const value = (key: keyof Values) => draft[key] ?? stored(key);
  const set = (key: keyof Values) => (v: string) => setDraft((d) => ({ ...d, [key]: v }));

  const submit = async () => {
    try {
      for (const key of Object.keys(draft) as (keyof Values)[]) {
        const row = rows.find((r) => r.name === key);
        if (SECRET.includes(key as CreditField)) {
          // a blank box means "unchanged"; the value goes to the secret store, never the list
          if ((draft[key] ?? "") !== "")
            await saveSecret.mutateAsync({ slot: `credit_pay.${key}`, value: draft[key] ?? "" });
          if (row && row.note) await save.mutateAsync({ id: row.id, kind: "credit_pay", name: key, note: "" });
          continue;
        }
        await save.mutateAsync({
          ...(row ? { id: row.id } : {}),
          kind: "credit_pay",
          name: key,
          note: (draft[key] ?? "").slice(0, 300),
        });
      }
      toast.add({ title: t("gold.ppeople.credit.saved"), type: "success" });
      onClose();
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };
  useFormKeys({ F6: () => void submit() });

  const field = (key: CreditField) => (
    <TextField
      noExample
      key={key}
      label={t(`gold.ppeople.credit.${key}`)}
      value={value(key)}
      onChange={set(key)}
      type={SECRET.includes(key) ? "password" : "text"}
      hint={
        SECRET.includes(key)
          ? t(isSet(key) ? "gold.ppeople.credit.secret_set" : "gold.ppeople.credit.secret_unset")
          : undefined
      }
      dir="ltr"
      testId={`credit-${key}`}
    />
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-2xl"
        data-testid="credit-pay"
      >
        <DialogHeader>
          <DialogTitle>{t("gold.ppeople.credit.title")}</DialogTitle>
        </DialogHeader>
        <QueryState
          pending={all.isPending}
          error={all.error ? errorText(all.error) : null}
          onRetry={() => all.refetch()}
        >
          <form
            className="flex flex-col gap-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void submit();
            }}
          >
            <Group title={t("gold.ppeople.credit.settings")}>
              <div className="grid gap-3 md:grid-cols-2">
                <SelectField
                  label={t("gold.ppeople.credit.company")}
                  value={value("company")}
                  onChange={set("company")}
                  options={COMPANIES.map((c) => ({ value: c, label: t(`gold.ppeople.credit.company_${c}`) }))}
                  testId="credit-company"
                />
                {CREDIT_FIELDS.map(field)}
              </div>
              <label className="flex items-center gap-2 text-small">
                <input
                  type="checkbox"
                  checked={value("log") === "1"}
                  onChange={(e) => set("log")(e.target.checked ? "1" : "0")}
                  data-testid="credit-log"
                />
                {t("gold.ppeople.credit.log")}
              </label>
            </Group>
            <Group title={t("gold.ppeople.credit.notes")}>
              <ul className="list-disc ps-5 text-small text-muted-foreground">
                <li>{t("gold.ppeople.credit.note1")}</li>
                <li>{t("gold.ppeople.credit.note2")}</li>
                <li>{t("gold.ppeople.credit.note3")}</li>
              </ul>
            </Group>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled data-testid="credit-show-log">
                {t("gold.ppeople.credit.show_log")}
              </Button>
              <Button type="submit" disabled={save.isPending} data-testid="credit-save">
                <KeyLabel text={t("gold.ppeople.credit.save_exit")} keyName="F6" />
              </Button>
            </div>
          </form>
        </QueryState>
      </DialogContent>
    </Dialog>
  );
}
