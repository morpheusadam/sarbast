/** From what was read (a sentence, a bank message, a slip) to the form it fills. */
import type { Invoice, Item, MoneyAccount, Party } from "@sarbast/client-core";
import { decMul } from "@sarbast/client-core";
import { baseUnit } from "@sarbast/i18n";

import { toBaseAmount } from "../slip/apply";
import { BANK_BY_CODE } from "../slip/banks";
import type { SlipFields } from "../slip/parser";
import { jalaliToIso } from "../slip/slip-review";
import { toMinor } from "../ui";
import type { MoneyDraft } from "./money-card";
import { foldName, type Sentence } from "./sentence";

/** A bank message is several lines, or says the balance; a sentence about money is not one. */
export const isBankMessage = (text: string, f: SlipFields): boolean =>
  !!f.amount && !!f.direction && (/\n/.test(text.trim()) || /مانده|موجودی|balance/i.test(text));

export function slipDraft(f: SlipFields, accounts: readonly MoneyAccount[], parties: readonly Party[]): MoneyDraft {
  const unit = baseUnit();
  const amount = f.amount ? toMinor(toBaseAmount(f.amount.value.digits, f.amount.value.unit, unit), unit) : null;
  const bank = f.bank ? BANK_BY_CODE[f.bank.value] : undefined;
  const names = bank ? [bank.fa, bank.en].map(foldName) : [];
  const account = accounts.find((a) => {
    const own = foldName(`${a.name} ${a.bank ?? ""}`);
    return a.kind === "bank" && names.some((n) => own.includes(n.replace(/^بانک /, "")));
  });
  const kind = f.direction?.value === "out" ? "payment" : "receipt";
  // The other side of the slip: who paid us, or whom we paid.
  const other = foldName((kind === "receipt" ? f.payer?.value : f.payee?.value) ?? "");
  const party = other ? parties.find((p) => foldName(p.name) === other) : undefined;
  const date = f.date ? jalaliToIso(f.date.value) : "";
  return {
    kind,
    method: "bank",
    ...(amount ? { amountMinor: amount } : {}),
    ...(date ? { date } : {}),
    ...(account ? { accountId: account.id } : {}),
    ...(party ? { partyId: party.id } : {}),
    ...(other ? {} : { mayGuess: true }),
    ...(f.ref ? { reference: f.ref.value } : {}),
  };
}

export function sentenceDraft(s: Sentence): MoneyDraft {
  const unit = baseUnit();
  return {
    kind: s.kind as MoneyDraft["kind"],
    ...(s.amount && s.amount.unit === unit ? { amountMinor: s.amount.minor } : {}),
    ...(s.date ? { date: s.date } : {}),
    ...(s.party ? { partyId: s.party.id } : {}),
    ...(s.account ? { accountId: s.account.id } : {}),
    ...(s.toAccount ? { toAccountId: s.toAccount.id } : {}),
    ...(s.method ? { method: s.method } : {}),
    ...(s.reason ? { reason: s.reason } : {}),
  };
}

/** Quantity (thousandths allowed) as an integer of thousandths, for exact division of a total. */
function thousandths(qty: string): bigint {
  const [whole = "0", frac = ""] = qty.split(".");
  return BigInt(whole) * 1000n + BigInt(frac.padEnd(3, "0").slice(0, 3));
}

/** The goods of a sentence as the start of a new sale or purchase, priced only by what was said. */
export function invoiceSource(
  s: {
    kind: "sale" | "purchase";
    partyId?: string;
    lines: readonly { itemId?: string; name: string; qty: string; priceMinor?: string }[];
    totalMinor?: string;
    each?: boolean;
    notes?: string;
  },
  items: readonly Item[],
): Invoice {
  const unit = baseUnit();
  const zero = { unit, minor: "0" };
  const lines = s.lines.map((l) => {
    const item = items.find((i) => i.id === l.itemId);
    let price = l.priceMinor ?? "";
    let discount = 0n;
    if (s.totalMinor && s.each) price = s.totalMinor;
    else if (s.totalMinor && s.lines.length === 1) {
      const qty = thousandths(l.qty);
      if (qty > 0n) {
        // Round the price up and take the difference off the line, so the total stays what was said.
        const total = BigInt(s.totalMinor);
        const each = (total * 1000n + qty - 1n) / qty;
        price = String(each);
        discount = BigInt(decMul(l.qty, String(each), 0)) - total;
      }
    }
    return {
      item_id: item?.id ?? "",
      item_name: item?.name ?? l.name,
      description: item ? null : l.name,
      unit: item?.unit ?? "piece",
      qty: l.qty,
      // Empty: nothing was said, so the form takes the item's own price, converted when foreign.
      unit_price: { unit, minor: price },
      discount: { unit, minor: String(discount) },
      total: zero,
    };
  });
  // The form reads only the fields of a draft: who, what, at which price.
  return {
    party_id: s.partyId ?? "",
    notes: s.notes ?? "",
    lines,
    payments: [],
    discount: zero,
  } as unknown as Invoice;
}
