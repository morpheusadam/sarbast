import { type MessageKey, type Translate } from "@sarbast/i18n";
import { Button, Checkbox, matchKey, useToast } from "@sarbast/ui-kit";
import { devicePref } from "@sotun/kit";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { useGoldT } from "./lib";
import { Panel, TextField, walkForm } from "./ui";
import { DESC_IDS, type DescId } from "./voucher-tabs";

/** Tahesab "تغییر شرح اسناد": the description each kind of voucher line starts with. Kept on this device. */
export interface DescDefaults {
  on: boolean;
  printOnly: boolean;
  text: Partial<Record<DescId, string>>;
}
const EMPTY: DescDefaults = { on: false, printOnly: false, text: {} };
export const descPref = devicePref<DescDefaults>("sarbast.voucher-descs");

const captionKey = (id: DescId) => `gold.voucher.desc.${id}` as MessageKey;

/** The description a new line gets, or "" when the defaults are off, print-only or this kind has none. */
export function descDefault(id: DescId | null, t: Translate): string {
  if (!id) return "";
  const d = descPref.read(EMPTY);
  if (!d.on || d.printOnly) return "";
  return (d.text[id] ?? t(captionKey(id))).trim();
}

/** Settings page: one text per kind of voucher line, two ticks, F6 saves. */
export function VoucherDefaultsPage() {
  const t = useGoldT();
  const toast = useToast();
  const [state, setState] = useState<DescDefaults>(() => descPref.read(EMPTY));
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    descPref.write(state);
    toast.add({ title: t("gold.voucher.defaults.saved"), type: "success" });
  };
  const keys = (e: KeyboardEvent) => {
    if (matchKey(e.nativeEvent, "save")) {
      e.preventDefault();
      save();
      return;
    }
    walkForm(e);
  };
  return (
    <Panel
      title={t("gold.voucher.defaults.title")}
      testId="voucher-defaults"
      actions={
        <Button type="submit" form="voucher-defaults-form" data-testid="voucher-defaults-save">
          {t("gold.voucher.defaults.save")}
        </Button>
      }
    >
      <p className="text-small text-muted-foreground">{t("gold.voucher.defaults.description")}</p>
      <form id="voucher-defaults-form" onSubmit={save} onKeyDown={keys} className="grid gap-4 md:grid-cols-2">
        <label className="flex items-center gap-2 text-small font-medium">
          <Checkbox
            checked={state.on}
            onCheckedChange={(on) => setState((s) => ({ ...s, on: on === true }))}
            data-testid="voucher-defaults-on"
          />
          {t("gold.voucher.defaults.enable")}
        </label>
        <label className="flex items-center gap-2 text-small font-medium">
          <Checkbox
            checked={state.printOnly}
            onCheckedChange={(on) => setState((s) => ({ ...s, printOnly: on === true }))}
            data-testid="voucher-defaults-print-only"
          />
          {t("gold.voucher.defaults.print_only")}
        </label>
        {DESC_IDS.map((id) => (
          <TextField
            key={id}
            label={t(captionKey(id))}
            value={state.text[id] ?? t(captionKey(id))}
            onChange={(v) => setState((s) => ({ ...s, text: { ...s.text, [id]: v } }))}
            testId={`voucher-defaults-${id}`}
          />
        ))}
      </form>
    </Panel>
  );
}
