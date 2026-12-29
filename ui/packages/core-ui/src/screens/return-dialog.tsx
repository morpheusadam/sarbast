import { decCmp, decStr, type Invoice, intStr, isoDate } from "@sarbast/client-core";
import { baseUnit, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  NumberInput,
  useToast,
  useFocusReturnOnUnmount,
} from "@sarbast/ui-kit";
import { useState } from "react";
import { workingDate, useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { WALK_IN } from "./shop-invoice";
import { useShop } from "../shop";
import { SelectField } from "../ui";

/** Persian and Arabic digits (and the decimal mark) typed on a local keyboard. */
const latin = (s: string) => s.replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) & 0xf)).replace("٫", ".");

/** Give goods of a posted invoice back: the quantity left of each line, at its own price. */
export function ReturnDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: Invoice;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.invoice.save");
  const shop = useShop();
  const parties = useCoreQuery("core.party.list", { kind: "all" }).data ?? [];
  const cashBack = invoice.kind === "sale" && parties.find((p) => p.id === invoice.party_id)?.code === WALK_IN;
  // it goes back out of the money the sale took; when that cannot cover it, the user picks the account
  const unit = invoice.owed_unit ?? baseUnit();
  const covered = invoice.payments.some((p) => p.method !== "cheque" && p.amount.unit === unit);
  const [short, setShort] = useState(false);
  const choose = cashBack && (!covered || short);
  const accounts = (useCoreQuery("core.money.accounts", {}, choose).data ?? []).filter((a) => a.balance.unit === unit);
  const [from, setFrom] = useState("");
  const refundFrom = from || accounts[0]?.id;
  // what is left per item is shared out over its lines, in order
  const [rows] = useState(() => {
    const left = new Map((invoice.returnable ?? []).map((r) => [r.item_id, Number(r.qty)]));
    return invoice.lines.flatMap((line) => {
      const max = Math.min(Number(line.qty), left.get(line.item_id) ?? 0);
      if (max <= 0) return [];
      left.set(line.item_id, (left.get(line.item_id) ?? 0) - max);
      return [{ line, max: String(Number(max.toFixed(6))) }];
    });
  });
  const [qty, setQty] = useState(() => rows.map((r) => r.max));
  const clean = qty.map((q) => latin(q).trim() || "0");
  const bad = clean.map((q, n) => !/^\d+(\.\d+)?$/.test(q) || decCmp(q, rows[n]?.max ?? "0") > 0);
  const empty = clean.every((q) => Number(q) === 0);

  const submit = () => {
    if (empty || bad.some(Boolean) || save.isPending) return;
    const date = isoDate(workingDate());
    save.mutate(
      {
        kind: invoice.kind === "purchase" ? "purchase_return" : "sale_return",
        return_of: invoice.id,
        party_id: invoice.party_id,
        date,
        due_date: date,
        notes: "",
        post: true,
        ...(choose && refundFrom ? { refund_account_id: refundFrom } : {}),
        tax_exempt: Number(invoice.tax.minor) === 0,
        // Sales & Inventory sends no price: the server gives back the line's own part of what was
        // charged, in its currency
        lines: rows.flatMap(({ line }, n) => {
          const q = clean[n] ?? "0";
          if (Number(q) === 0) return [];
          // the line's discount follows the share of the quantity given back
          const share = Math.floor((Number(line.discount.minor) * Number(q)) / Number(line.qty));
          return [
            {
              item_id: line.item_id,
              ...(line.item_id ? {} : { description: line.description ?? line.item_name }),
              qty: decStr(q),
              ...(shop ? {} : { unit_price_minor: line.unit_price.minor, discount_minor: intStr(String(share)) }),
            },
          ];
        }),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.invoice.returned_toast", { number: done.number }), type: "success" });
          onClose();
          onDone(done.id);
        },
        onError: (e) => {
          const { envelope } = e as { envelope?: { errors?: { code?: string }[] } };
          if (envelope?.errors?.some((x) => x.code === "invoice.walk_in_refund")) setShort(true);
          toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  useFocusReturnOnUnmount();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")}>
        <DialogHeader>
          <DialogTitle>{t("core.invoice.return_title", { number: invoice.number })}</DialogTitle>
          <DialogDescription>{invoice.party_name}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {rows.map(({ line, max }, n) => (
            <label key={`${line.item_id}-${n}`} className="flex items-center justify-between gap-3 text-small">
              <span>
                <span className="font-medium">{line.item_name}</span>{" "}
                <span className="text-muted-foreground">
                  {t("core.invoice.return_left", { qty: fmt.number(decStr(max)) })}
                </span>
              </span>
              <NumberInput
                className="w-24 text-end"
                dir="ltr"
                inputMode="decimal"
                spreadsheet="number"
                aria-label={`${t("core.invoice.return_qty")} ${line.item_name}`}
                aria-invalid={bad[n] ? true : undefined}
                value={qty[n] ?? ""}
                onValueChange={(v) => setQty((all) => all.map((q, i) => (i === n ? v : q)))}
                onFocus={(e) => e.target.select()}
                data-testid={`return-qty-${n}`}
              />
            </label>
          ))}
          {cashBack && !choose && (
            <p className="text-small text-muted-foreground">{t("core.invoice.return_cash_back")}</p>
          )}
          {choose && (
            <>
              <p className="text-small text-muted-foreground">{t("core.error.invoice.walk_in_refund")}</p>
              <SelectField
                label={t("core.invoice.return_refund_from")}
                value={refundFrom ?? ""}
                onChange={setFrom}
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                testId="return-refund-from"
              />
            </>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>{t("core.common.cancel")}</DialogClose>
            <Button type="submit" disabled={empty || bad.some(Boolean) || save.isPending} data-testid="return-confirm">
              {t("core.invoice.return_confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
