import { type ChequeStatus, type CoreCapabilityTable, type IsoDate, shopDemo } from "@sarbast/client-core";
import { type Store, today } from "./store";
import { iqd } from "./util";

type Handlers = Readonly<Record<string, (input: never) => unknown>>;

/** Turns the gold demo store into the made-up household goods shop of the Sales & Inventory edition. */
export function seedShop(store: Store, handlers: Handlers, empty = false): void {
  store.parties.length = 0;
  store.items.length = 0;
  store.invoices.length = 0;
  store.payments.length = 0;
  store.moves.length = 0;
  store.cheques.length = 0;
  store.instalments.length = 0;
  store.transfers.length = 0;
  store.stockCounts.length = 0;
  store.journals.length = 0;
  store.inbox.length = 0;
  store.levels.clear();
  store.warehouses.splice(1);
  store.settings.rates = [];
  store.settings.numbering = store.settings.numbering.filter((rule) => !rule.doc_type.startsWith("gold"));
  for (const a of store.moneyAccounts) a.balance = { ...a.balance, minor: iqd(0).minor };
  for (const a of store.accounts) a.balance = { ...a.balance, minor: iqd(0).minor };
  // a shop's books have no account of the gold trade
  for (const code of ["1310", "4200", "4300"]) {
    store.accounts.splice(
      store.accounts.findIndex((a) => a.code === code),
      1,
    );
  }

  store.companyName = "فروشگاه لوازم خانگی نمونه";
  Object.assign(store.settings.company, {
    name: store.companyName,
    legal_name: "",
    tax_id: "",
    address: "خیابان اصلی، پلاک ۱۲",
  });
  const desk = handlers["core.home.desk"] as (input: never) => object;
  (handlers as Record<string, unknown>)["core.home.desk"] = (input: never) => ({
    ...desk(input),
    open_documents: String(store.invoices.filter((i) => i.status === "draft").length),
  });
  // a brand-new shop has nothing in it yet
  if (empty) return;

  const run = shopDemo(today(store), iqd(0).unit, 0);
  let sent: unknown;
  for (let step = run.next(); !step.done; step = run.next(sent)) {
    const { id, input } = step.value;
    const handler = handlers[id];
    if (!handler) throw new Error(`the mock cannot seed with ${id}`);
    sent = handler(input as never);
    if (id === "core.money.save")
      keepCheque(store, input as unknown as CoreCapabilityTable["core.money.save"]["input"]);
  }
}

/** The mock keeps cheques apart from the payments that brought them. */
function keepCheque(store: Store, p: CoreCapabilityTable["core.money.save"]["input"]) {
  if (p.method !== "cheque" || !p.cheque_due_date) return;
  const received = p.kind === "receipt";
  // old ones have been dealt with; the recent past stays waiting, so there is something overdue
  const settled = p.cheque_due_date < new Date(Date.parse(today(store)) - 6 * 86_400_000).toISOString().slice(0, 10);
  const status: ChequeStatus = settled ? (received ? "cleared" : "paid") : received ? "on_hand" : "issued";
  store.cheques.push({
    id: `chq-${store.cheques.length + 1}`,
    number: String(700100 + store.cheques.length),
    bank: p.cheque_bank ?? "",
    party_name: store.parties.find((x) => x.id === p.party_id)?.name ?? "",
    amount: iqd(BigInt(p.amount_minor)),
    due_date: p.cheque_due_date as IsoDate,
    received_date: p.date,
    direction: received ? "received" : "issued",
    status,
    endorsed_to: "",
  });
}
