/**
 * Adapters of the `money` area package. Owner: the `money` package (not glue).
 *
 * UI capability ids served here (docs/DECISIONS.md, "Capability ownership"), each one a thin call
 * to an `sb_money.*` capability of sarbast-money (docs/decisions/money.md):
 *   - core.money.accounts     -> sb_money.account.list
 *   - core.money.account_save -> sb_money.account.save
 *   - core.money.account_delete -> sb_money.account.delete
 *   - core.bank.list          -> sb_money.bank.list
 *   - core.bank.save          -> sb_money.bank.save
 *   - core.transfer.save      -> sb_money.transfer.save
 *   - core.money.list         -> sb_money.payment.list (receipts, payments and transfers)
 *   - core.exchange.position  -> sb_money.exchange.position
 *   - core.fx.revalue_preview -> sb_money.fx.revalue_preview
 *   - core.fx.revalue         -> sb_money.fx.revalue
 *   - core.money.save         -> sb_money.payment.save (posts to the ledger)
 *   - core.money.page         -> sb_money.payment.page
 *   - core.money.by_reference -> sb_money.payment.by_reference
 *   - core.money.record       -> sb_money.payment.record (invoices oldest first, corrections)
 *   - core.transfer.void      -> sb_money.transfer.void
 *   - core.expense.page       -> sb_money.expense.page
 *   - core.cashcount.day      -> sb_money.cashcount.day
 *   - core.payment.void        -> sb_money.payment.void
 *   - core.cheque.list        -> sb_money.cheque.list
 *   - core.cheque.status      -> sb_money.cheque.set_status (bounced voids the receipt)
 *   - core.instalment.*       -> sb_money.instalment.* (same shape)
 *   - core.instalment.reminder_* -> sb_money.reminder.* (same shape)
 *   - core.cheque.endorse     -> sb_money.cheque.endorse (pays a third party with it)
 *   - core.bankrec.get        -> sb_money.bankrec.get
 *   - core.bankrec.match      -> sb_money.bankrec.match
 *   - core.cashcount.setup    -> sb_money.cashcount.setup
 *   - core.cashcount.save     -> sb_money.cashcount.save (difference posts to cash over/short)
 *   - core.paylink.*          -> sb_money.paylink.* (POS and credit-pay providers, attempts, settlement)
 *
 * Each adapter is `(input, api) => Promise<output>`; errors from `api.cap` are already
 * `SotunError`s carrying the backend envelope.
 */
import type {
  BankRec,
  CashCountSetup,
  Cheque,
  ChequeStatus,
  CashAccountInput,
  MoneyAccount,
  PaymentDoc,
  PaymentInput,
  TransferInput,
} from "@sarbast/client-core";
import type { Adapter, AdapterMap } from "../registry";

type Empty = Record<string, never>;
type Done = { id: string; number: string };
type Ok = { ok: boolean };

const accounts: Adapter<{ all?: boolean }, MoneyAccount[]> = (input, api) =>
  api.cap<MoneyAccount[]>("sb_money.account.list", { all: input.all === true });

const accountSave: Adapter<CashAccountInput, { id: string }> = (input, api) =>
  api.cap<{ id: string }>("sb_money.account.save", { ...input });

const transferSave: Adapter<TransferInput, Done> = (input, api) =>
  api.cap<Done>("sb_money.transfer.save", {
    from_account_id: input.from_id,
    to_account_id: input.to_id,
    amount_minor: input.amount_minor,
    to_amount_minor: input.to_amount_minor,
    fee_minor: input.fee_minor,
    fee_account_id: input.fee_account_id,
    date: input.date,
    memo: input.memo,
    replaces: input.replaces,
  });

const list: Adapter<Empty, PaymentDoc[]> = (_input, api) => api.cap<PaymentDoc[]>("sb_money.payment.list", {});

const save: Adapter<PaymentInput, Done> = (input, api) =>
  api.cap<Done>("sb_money.payment.save", {
    kind: input.kind,
    party_id: input.party_id,
    account_id: input.account_id,
    date: input.date,
    amount_minor: input.amount_minor,
    method: input.method,
    reference: input.reference,
    memo: input.memo,
    destination_account: input.destination_account,
    destination_name: input.destination_name,
    invoice_id: input.invoice_id,
    cheque_due_date: input.cheque_due_date,
    cheque_date: input.cheque_date,
    cheque_note: input.cheque_note,
    cheque_bank: input.cheque_bank,
    value_date: input.value_date,
    rate: input.rate,
    rate_source: input.rate_source,
    rate_at: input.rate_at,
    live_rate: input.live_rate,
    settle_unit: input.settle_unit,
    settle_rate: input.settle_rate,
    settle_minor: input.settle_minor,
  });

const chequeList: Adapter<Empty, Cheque[]> = (_input, api) => api.cap<Cheque[]>("sb_money.cheque.list", {});

const chequeStatus: Adapter<{ id: string; status: ChequeStatus }, Ok> = (input, api) =>
  api.cap<Ok>("sb_money.cheque.set_status", { id: input.id, status: input.status });

const chequeEndorse: Adapter<{ id: string; party_id: string; date: string }, Ok> = (input, api) =>
  api.cap<Ok>("sb_money.cheque.endorse", { id: input.id, party_id: input.party_id, date: input.date });

const bankrecGet: Adapter<{ account_id: string }, BankRec> = (input, api) =>
  api.cap<BankRec>("sb_money.bankrec.get", { account_id: input.account_id });

const bankrecMatch: Adapter<{ statement_id: string; book_id: string | null }, Ok> = (input, api) =>
  api.cap<Ok>("sb_money.bankrec.match", { statement_id: input.statement_id, book_id: input.book_id });

const cashcountSetup: Adapter<Empty, CashCountSetup> = (_input, api) =>
  api.cap<CashCountSetup>("sb_money.cashcount.setup", {});

const cashcountSave: Adapter<{ counted_minor: string; note: string; account_id?: string }, Done> = (input, api) =>
  api.cap<Done>("sb_money.cashcount.save", { ...input });

const paymentVoid: Adapter<{ id: string; date: string; reason?: string }, Ok> = (input, api) =>
  api.cap<Ok>("sb_money.payment.void", {
    id: input.id,
    date: input.date,
    ...(input.reason ? { reason: input.reason } : {}),
  });

/** The instalment contract is the server's own shape, so the input goes through unchanged. */
const pass =
  <I extends object, O>(name: string): Adapter<I, O> =>
  (input, api) =>
    api.cap<O>(name, { ...input });

export const adapters: AdapterMap = {
  "core.pos.terminals": pass("sb_money.pos.terminals") as Adapter<never, unknown>,
  "core.pos.terminal_save": pass("sb_money.pos.terminal_save") as Adapter<never, unknown>,
  "core.pos.charge": pass("sb_money.pos.charge") as Adapter<never, unknown>,
  "core.pos.poll": pass("sb_money.pos.poll") as Adapter<never, unknown>,
  "core.pos.cancel": pass("sb_money.pos.cancel") as Adapter<never, unknown>,
  "core.pos.attempts": pass("sb_money.pos.attempts") as Adapter<never, unknown>,
  "core.pos.log": pass("sb_money.pos.log") as Adapter<never, unknown>,
  "core.pos.settlement": pass("sb_money.pos.settlement") as Adapter<never, unknown>,
  "core.paylink.providers": pass("sb_money.paylink.providers") as Adapter<never, unknown>,
  "core.paylink.provider_save": pass("sb_money.paylink.provider_save") as Adapter<never, unknown>,
  "core.paylink.start": pass("sb_money.paylink.start") as Adapter<never, unknown>,
  "core.paylink.settle": pass("sb_money.paylink.settle") as Adapter<never, unknown>,
  "core.paylink.list": pass("sb_money.paylink.list") as Adapter<never, unknown>,
  "core.expense.list": pass("sb_money.expense.list") as Adapter<never, unknown>,
  "core.expense.save": pass("sb_money.expense.save") as Adapter<never, unknown>,
  "core.party.transfer": pass("sb_money.party.transfer") as Adapter<never, unknown>,
  "core.instalment.list": pass("sb_money.instalment.list") as Adapter<never, unknown>,
  "core.instalment.create": pass("sb_money.instalment.create") as Adapter<never, unknown>,
  "core.instalment.pay": pass("sb_money.instalment.pay") as Adapter<never, unknown>,
  "core.instalment.cancel": pass("sb_money.instalment.cancel") as Adapter<never, unknown>,
  "core.instalment.due": pass("sb_money.instalment.due") as Adapter<never, unknown>,
  "core.instalment.reminder_settings": pass("sb_money.reminder.settings") as Adapter<never, unknown>,
  "core.instalment.reminder_save": pass("sb_money.reminder.save") as Adapter<never, unknown>,
  "core.instalment.reminder_send": pass("sb_money.reminder.send") as Adapter<never, unknown>,
  "core.transfer_read.list": pass("sb_money.transfer_read.list") as Adapter<never, unknown>,
  "core.transfer_read.create": pass("sb_money.transfer_read.create") as Adapter<never, unknown>,
  "core.transfer_read.assign": pass("sb_money.transfer_read.assign") as Adapter<never, unknown>,
  "core.transfer_read.announce": pass("sb_money.transfer_read.announce") as Adapter<never, unknown>,
  "core.transfer_read.cancel": pass("sb_money.transfer_read.cancel") as Adapter<never, unknown>,
  "core.transfer_read.correct": pass("sb_money.transfer_read.correct") as Adapter<never, unknown>,
  "core.transfer_read.void": pass("sb_money.transfer_read.void") as Adapter<never, unknown>,
  "core.money.accounts": accounts as Adapter<never, unknown>,
  "core.money.account_save": accountSave as Adapter<never, unknown>,
  "core.shop.bank_report": pass("sb_money.account.report") as Adapter<never, unknown>,
  "core.money.account_delete": pass("sb_money.account.delete") as Adapter<never, unknown>,
  "core.bank.list": pass("sb_money.bank.list") as Adapter<never, unknown>,
  "core.bank.save": pass("sb_money.bank.save") as Adapter<never, unknown>,
  "core.transfer.save": transferSave as Adapter<never, unknown>,
  "core.rate.quote": pass("sb_money.rate.quote") as Adapter<never, unknown>,
  "core.rate.set": pass("sb_money.rate.set") as Adapter<never, unknown>,
  "core.money.list": list as Adapter<never, unknown>,
  "core.money.page": pass("sb_money.payment.page") as Adapter<never, unknown>,
  "core.money.by_reference": pass("sb_money.payment.by_reference") as Adapter<never, unknown>,
  "core.money.record": pass("sb_money.payment.record") as Adapter<never, unknown>,
  "core.transfer.void": pass("sb_money.transfer.void") as Adapter<never, unknown>,
  "core.expense.page": pass("sb_money.expense.page") as Adapter<never, unknown>,
  "core.cashcount.day": pass("sb_money.cashcount.day") as Adapter<never, unknown>,
  "core.exchange.position": pass("sb_money.exchange.position") as Adapter<never, unknown>,
  "core.fx.revalue_preview": pass("sb_money.fx.revalue_preview") as Adapter<never, unknown>,
  "core.fx.revalue": pass("sb_money.fx.revalue") as Adapter<never, unknown>,
  "core.money.save": save as Adapter<never, unknown>,
  "core.payment.void": paymentVoid as Adapter<never, unknown>,
  "core.cheque.list": chequeList as Adapter<never, unknown>,
  "core.cheque.status": chequeStatus as Adapter<never, unknown>,
  "core.cheque.endorse": chequeEndorse as Adapter<never, unknown>,
  "core.bankrec.get": bankrecGet as Adapter<never, unknown>,
  "core.bankrec.match": bankrecMatch as Adapter<never, unknown>,
  "core.cashcount.setup": cashcountSetup as Adapter<never, unknown>,
  "core.cashcount.save": cashcountSave as Adapter<never, unknown>,
};
