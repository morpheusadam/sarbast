import type { IsoDate } from "@sarbast/client-core";
import { type Store, nextNumber } from "./store";
import { big, iqd } from "./util";

/**
 * Double-entry posting for the mock. The mock is not a ledger, but a screen that
 * lists journals or sums the trial balance has to move when a document is saved,
 * so gold documents post balanced journals here, on the same accounts the server's
 * gold posting rules use (see server/crates/sarbast-gold).
 */
export const ACC = {
  cash: "1110",
  bank: "1120",
  receivable: "1200",
  goldStock: "1310",
  payable: "2100",
  tax: "2200",
  goldSales: "4200",
  wage: "4300",
  costOfSales: "5100",
} as const;

export interface PostLine {
  code: string;
  debit?: bigint;
  credit?: bigint;
}

/** Ledger account for a money account id ("acc-1110"), or for the tender method when none was picked. */
export function moneyCode(accountId: string | undefined, method: string): string {
  if (accountId?.startsWith("acc-")) return accountId.slice(4);
  return method === "cash" ? ACC.cash : ACC.bank;
}

/** Posts one balanced journal; returns null when every line is zero. Throws when debits differ from credits. */
export function postJournal(
  store: Store,
  entry: { date: IsoDate; memo: string; lines: PostLine[] },
): { id: string; number: string } | null {
  const lines = entry.lines.filter((l) => (l.debit ?? 0n) !== 0n || (l.credit ?? 0n) !== 0n);
  if (lines.length === 0) return null;
  const dr = lines.reduce((s, l) => s + (l.debit ?? 0n), 0n);
  const cr = lines.reduce((s, l) => s + (l.credit ?? 0n), 0n);
  if (dr !== cr) throw new Error(`mock journal is unbalanced: ${dr} debit, ${cr} credit (${entry.memo})`);
  for (const l of lines) {
    const acc = store.accounts.find((a) => a.code === l.code && !a.is_group);
    if (!acc) throw new Error(`mock journal: unknown account ${l.code}`);
    const net = (l.debit ?? 0n) - (l.credit ?? 0n);
    const delta = acc.type === "asset" || acc.type === "expense" ? net : -net;
    const bump = (a: { balance: ReturnType<typeof iqd> }, by: bigint) => {
      a.balance = iqd(big(a.balance) + by);
    };
    bump(acc, delta);
    for (
      let p = store.accounts.find((a) => a.id === acc.parent_id);
      p;
      p = store.accounts.find((a) => a.id === p?.parent_id)
    ) {
      bump(p, delta);
    }
    const box = store.moneyAccounts.find((m) => m.id === acc.id);
    if (box) bump(box, net);
  }
  const number = nextNumber(store, "journal", "J-");
  const id = `jr-${number}`;
  store.journals.unshift({ id, number, date: entry.date, memo: entry.memo, total: dr });
  return { id, number };
}
