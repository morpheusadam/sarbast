import type { Account, AccountType, Currency } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import { Button, Checkbox, Dialog, DialogContent, DialogHeader, DialogTitle, StatusChip } from "@sarbast/ui-kit";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useFieldErrors } from "../lib";
import { nextAccountCode } from "../next-code";
import { FormDialog, SelectField, TextField } from "../ui";

export const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "income", "expense"];

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="text-small text-destructive">
      {text}
    </p>
  ) : null;
}

/** Add an account to the chart or edit one. */
export function AccountDialog({
  account,
  accounts,
  onClose,
}: {
  account: Account | null;
  accounts: readonly Account[];
  onClose: () => void;
}) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.account.save");
  const errors = useFieldErrors(save.error);
  const [code, setCode] = useState(account?.code ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "asset");
  const [parent, setParent] = useState(account?.parent_id ?? "");
  const [group, setGroup] = useState(account?.is_group ?? false);
  const [active, setActive] = useState(account?.active !== false);
  const parents = accounts.filter((a) => a.is_group && a.type === type && a.id !== account?.id);
  // a new account starts with the next free code under the chosen parent, until the user types one
  const [typed, setTyped] = useState(false);
  const suggested = account ? "" : nextAccountCode(accounts, type, parent);
  const shownCode = account || typed ? code : suggested;

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(account ? "core.account.edit" : "core.account.new")}
      description={account?.system ? t("core.account.system_note") : undefined}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      onSubmit={() =>
        save.mutate(
          { id: account?.id, code: shownCode, name, type, parent_id: parent || null, is_group: group, active },
          { onSuccess: onClose },
        )
      }
      testId="account-form"
    >
      <TextField
        label={t("core.account.code")}
        value={shownCode}
        onChange={(v) => {
          setTyped(true);
          setCode(v);
        }}
        error={errors.code}
        dir="ltr"
        required
        autoFocus
        example={t("core.example.acct_code")}
        testId="account-code"
      />
      <TextField
        label={t("core.account.name")}
        value={name}
        onChange={setName}
        error={errors.name}
        required
        example={t("core.example.acct_name")}
        testId="account-name"
      />
      {account?.system ? null : (
        <>
          <SelectField
            label={t("core.account.type_label")}
            value={type}
            onChange={(v) => {
              setType(v as AccountType);
              setParent("");
            }}
            options={ACCOUNT_TYPES.map((a) => ({ value: a, label: t(`core.account.type.${a}`) }))}
            error={errors.type}
          />
          <SelectField
            label={t("core.account.parent")}
            value={parent}
            onChange={setParent}
            options={parents.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))}
            placeholder={t("core.common.none")}
            searchable
            error={errors.parent_id}
            testId="account-parent"
          />
          <label className="flex min-h-touch items-center gap-2">
            <Checkbox checked={group} onCheckedChange={(on) => setGroup(on === true)} />
            {t("core.account.is_group")}
          </label>
          {account ? (
            <label className="flex min-h-touch items-center gap-2">
              <Checkbox checked={active} onCheckedChange={(on) => setActive(on === true)} />
              {t("core.account.in_use_label")}
            </label>
          ) : null}
        </>
      )}
      <Problem text={save.error ? (errors.active ?? errorText(save.error)) : null} />
    </FormDialog>
  );
}

function CurrencyDialog({ currency, onClose }: { currency: Currency | null; onClose: () => void }) {
  const t = useT();
  const errorText = useErrorText();
  const save = useCoreMutation("core.currency.save");
  const errors = useFieldErrors(save.error);
  const [code, setCode] = useState(currency?.code ?? "");
  const [name, setName] = useState(currency?.name ?? "");
  const [active, setActive] = useState(currency?.active !== false);
  // Amounts are stored in minor units, so the scale follows the code and is never typed.
  const scale = currency?.scale ?? (["IQD", "IRR", "IRT"].includes(code.trim().toUpperCase()) ? 0 : 2);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(currency ? "core.currency.edit" : "core.currency.new")}
      submitLabel={t("core.common.save")}
      pending={save.isPending}
      onSubmit={() => save.mutate({ id: currency?.id, code, name, scale, active }, { onSuccess: onClose })}
      testId="currency-form"
    >
      {currency ? null : (
        <TextField
          label={t("core.currency.code")}
          value={code}
          onChange={setCode}
          error={errors.code}
          dir="ltr"
          required
          autoFocus
          example={t("core.example.cur_code")}
          testId="currency-code"
        />
      )}
      <TextField
        label={t("core.currency.name")}
        value={name}
        onChange={setName}
        error={errors.name}
        required
        example={t("core.example.cur_name")}
        testId="currency-name"
      />
      {currency && !currency.base ? (
        <label className="flex min-h-touch items-center gap-2">
          <Checkbox checked={active} onCheckedChange={(on) => setActive(on === true)} />
          {t("core.account.in_use_label")}
        </label>
      ) : null}
      <Problem text={save.error ? (errors.active ?? errorText(save.error)) : null} />
    </FormDialog>
  );
}

/** The currencies of the books, with add and edit. */
export function CurrenciesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const list = useCoreQuery("core.currency.list", {});
  const [editing, setEditing] = useState<{ currency: Currency | null } | null>(null);

  if (editing) return <CurrencyDialog currency={editing.currency} onClose={() => setEditing(null)} />;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} data-testid="currencies">
        <DialogHeader>
          <DialogTitle>{t("core.currency.title")}</DialogTitle>
        </DialogHeader>
        <ul className="flex flex-col divide-y">
          {(list.data ?? []).map((c) => (
            <li key={c.id} className="flex min-h-touch items-center gap-2 py-1">
              <bdi dir="ltr" className="font-medium">
                {c.code}
              </bdi>
              <span className="grow truncate text-muted-foreground">{c.name || fmt.currency(c.code)}</span>
              {c.base ? <StatusChip tone="info">{t("core.currency.base")}</StatusChip> : null}
              {c.active ? null : <StatusChip tone="draft">{t("core.account.hidden")}</StatusChip>}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`${t("core.currency.edit")}: ${c.code}`}
                onClick={() => setEditing({ currency: c })}
              >
                <Pencil aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <Button variant="outline" onClick={() => setEditing({ currency: null })} data-testid="currency-add">
          <Plus aria-hidden />
          {t("core.currency.new")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
