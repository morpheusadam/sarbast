import { type CurrencyRate, decMul, decSub, decSum, intStr, isoDate, parseUserDecimal } from "@sarbast/client-core";
import { PartyField } from "../party-field";
import { baseUnit, currencyScale, dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  KEYS,
  Lookup,
  matchKey,
  NumberInput,
  SearchSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  lastOr,
  useSheetPrefs,
  useToast,
  writeLast,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import { Link } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { FxRateBlock } from "../fx";
import { iqdOf, useCoreMutation, useCoreQuery, useErrorText, useMoney, useQuotedRates, workingDate } from "../lib";
import { DrCrFooter } from "../drcr-footer";
import { useShop } from "../shop";
import { Panel, Screen, SelectField, TextField, toMinor } from "../ui";
import { OpeningHub } from "./opening-hub";
import { ShopOpening } from "./shop-opening";
import { baseFromRate, type LineProblem, lineProblem } from "./opening-logic";
import { QuickParty } from "./quick-party";

type Kind = "cash" | "owes_us" | "we_owe";

interface OLine {
  key: number;
  kind: Kind;
  ref: string;
  amount: string;
  /** Unit of the chosen cash box; empty means the base currency. */
  unit?: string;
  /** Worth in the base currency, for a box held in another currency. */
  base?: string;
}

const KINDS: readonly Kind[] = ["cash", "owes_us", "we_owe"];
type Doc = "opening" | "capital_in" | "capital_out";
const DOCS: readonly Doc[] = ["opening", "capital_in", "capital_out"];
const blank = (key: number, kind: Kind = "cash"): OLine => ({ key, kind, ref: "", amount: "" });
const isEmpty = (l: OLine) => !l.ref && !l.amount.trim();
const foreign = (l: OLine) => !!l.unit && l.unit !== baseUnit();

/** Cash, bank and party balances against capital: the opening document, a capital increase or a withdrawal. */
export function OpeningScreen() {
  // a shop is asked in plain words; the books' opening document stays for the other editions
  return useShop() ? <ShopOpening /> : <BooksOpening />;
}

function BooksOpening() {
  const t = useT();
  const locale = useLocale();
  const money = useMoney();
  const toast = useToast();
  const fmt = useFormat();
  const [posted, setPosted] = useState<{ number: string } | null>(null);
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const currencies = (useCoreQuery("core.currency.list", {}).data ?? []).filter((c) => c.active && !c.base);
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const post = useCoreMutation("core.opening.post");
  const sheet = useSheetPrefs();
  const closeDraft = useDraftClose();
  const [date, setDate] = useDraftState<string>("date", () => workingDate());
  // G-C56: document and line kind start on what was used last on this device
  const [doc, setDoc] = useDraftState<Doc>("doc", lastOr("opening.doc", DOCS, "opening") as Doc);
  const lineKinds: readonly Kind[] = doc === "capital_out" ? ["cash"] : KINDS;
  const [memo, setMemo] = useDraftState("memo", "");
  const [lines, setLines] = useDraftState<OLine[]>("lines", [
    blank(1, doc === "capital_out" ? "cash" : (lastOr("opening.kind", KINDS, "cash") as Kind)),
  ]);
  // the document's own currency and rate: party lines are held in it unless a line picks another
  const [docCur, setDocCur] = useDraftState("docCur", "");
  const [docRate, setDocRate] = useDraftState("docRate", "");
  const [docRateMeta, setDocRateMeta] = useState({ source: "", at: "" });
  const [hubUnit, setHubUnit] = useState(baseUnit());
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pending = useRef<number | null>(null);

  const docRateValue = docCur ? parseUserDecimal(docRate) : null;
  // the rate typed on the document wins over the company table for its currency on the document day
  // the table rates come from the central rate service (core.rate.quote), never read per screen
  const quoted = useQuotedRates([docCur, ...lines.map((l) => l.unit ?? "")], isoDate(date));
  const rates: readonly CurrencyRate[] = quoted.rows;
  const effRates: readonly CurrencyRate[] =
    docCur && docRateValue ? [...rates, { code: docCur, rate: docRateValue, date: isoDate(date) }] : rates;
  const minor = (v: string, unit = baseUnit()) => (v.trim() ? toMinor(v, unit) : null);
  // the company rate in force on the document day: the latest dated row up to it, else an undated one
  const rateOf = (code: string) => {
    const day = isoDate(date);
    const rows = effRates.filter((r) => r.code === code);
    const dated = rows
      .filter((r) => r.date && r.date <= day)
      .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
    return (dated.at(-1) ?? rows.find((r) => !r.date))?.rate ?? null;
  };
  // what a foreign line is worth in the base currency when the user did not type it (FX-6): its amount at the rate
  const estimate = (l: OLine) => {
    const am = l.unit ? minor(l.amount, l.unit) : null;
    const rate = l.unit ? rateOf(l.unit) : null;
    if (am === null || rate === null) return null;
    const diff = currencyScale(baseUnit()) - currencyScale(l.unit ?? baseUnit());
    const factor = diff >= 0 ? `1${"0".repeat(diff)}` : `0.${"0".repeat(-diff - 1)}1`;
    return intStr(decMul(decMul(am, rate, 12), factor, 0));
  };
  // what a line is worth in the base currency: the typed value, else the amount at the company rate
  const baseOf = (l: OLine) => (foreign(l) ? (l.base?.trim() ? minor(l.base) : estimate(l)) : minor(l.amount));
  const sum = (kinds: readonly Kind[]) =>
    decSum(lines.filter((l) => !!l.ref && kinds.includes(l.kind)).map((l) => baseOf(l) ?? "0"));
  const assets = sum(["cash", "owes_us"]);
  const debts = sum(["we_owe"]);
  const capital = doc === "capital_out" ? decSub("0", assets) : decSub(assets, debts);
  // a withdrawal takes money lines only
  const chooseDoc = (next: Doc) => {
    setDoc(next);
    writeLast("opening.doc", next);
    if (next === "capital_out") setLines((ls) => ls.map((l) => (l.kind === "cash" ? l : blank(l.key))));
  };

  const used = lines.filter((l) => !isEmpty(l));
  const problemOf = (l: OLine): LineProblem | null =>
    lineProblem({
      ref: l.ref,
      amountMinor: minor(l.amount, l.unit || baseUnit()),
      foreign: foreign(l),
      baseMinor: foreign(l) ? baseOf(l) : null,
    });
  const badLine = (l: OLine) => problemOf(l) !== null;

  // a box in another currency is posted in its own unit and needs its worth in the base currency
  const options = (kind: Kind) =>
    kind === "cash"
      ? (accounts.data ?? [])
          .filter((a) => (a.balance.unit ?? baseUnit()) === hubUnit)
          .map((a) => ({ id: a.id, label: a.name, cells: [a.name, money.amount(a.balance)] }))
      : (parties.data ?? []).map((p) => ({
          id: p.id,
          label: p.name,
          search: p.code,
          cells: [p.name, money.amount(p.balance)],
        }));
  const nameOf = (l: OLine) => options(l.kind).find((o) => o.id === l.ref)?.label ?? "";

  const focusPending = () => {
    const row = grid.current?.querySelector<HTMLElement>(`[data-row="${pending.current}"] select`);
    if (!row) return;
    pending.current = null;
    row.focus();
  };
  // a new row exists only after the next draw
  useEffect(focusPending);

  const unitOf = (id: string) => accounts.data?.find((a) => a.id === id)?.balance.unit;
  const setLine = (key: number, patch: Partial<OLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => {
    const key = Math.max(0, ...lines.map((l) => l.key)) + 1;
    const kind = lines.at(-1)?.kind;
    setLines([...lines, { ...blank(key, kind), unit: kind && kind !== "cash" ? docCur || undefined : undefined }]);
    pending.current = key;
  };
  /** A foreign line starts with its worth from the rate table; a value the user typed is kept. */
  const withAuto = (l: OLine, patch: Partial<OLine>): Partial<OLine> => {
    const n = { ...l, ...patch };
    if (!foreign(n)) return patch;
    const scale = currencyScale(baseUnit());
    const calc = (x: OLine) => baseFromRate(x.amount, x.unit ?? "", effRates, isoDate(date), scale);
    const typed = !!l.base && (!foreign(l) || l.base !== calc(l));
    return typed && !("base" in patch) ? patch : { ...patch, base: calc(n) };
  };
  // choosing the document currency moves every party line into it; a cash box keeps its own unit
  const chooseCur = (code: string) => {
    const cur = code && code !== baseUnit() ? code : "";
    setDocCur(cur);
    if (!cur) setDocRate("");
    setLines((ls) => ls.map((l) => (l.kind === "cash" ? l : { ...l, unit: cur || undefined, base: undefined })));
  };
  const removeLine = (key: number) => setLines(lines.length > 1 ? lines.filter((l) => l.key !== key) : [blank(key)]);
  const focusAmount = (key: number) =>
    grid.current?.querySelector<HTMLInputElement>(`[data-row="${key}"] input[inputmode="decimal"]`)?.focus();

  const askPost = () => {
    setTried(true);
    if (used.length === 0 || used.some(badLine)) {
      toast.add({ title: t("core.opening.incomplete"), type: "error" });
      // F19: bring the first failing row into view and focus its field, so the message is not off-screen
      const bad = used.find(badLine);
      const row = bad ? grid.current?.querySelector<HTMLElement>(`[data-row="${bad.key}"]`) : null;
      row?.scrollIntoView?.({ block: "nearest" });
      row
        ?.querySelector<HTMLElement>(problemOf(bad as OLine) === "ref" ? "select" : 'input[inputmode="decimal"]')
        ?.focus();
      return;
    }
    setReview(true);
  };

  // only a value the user typed goes to the server; otherwise it computes the base value from its rate table
  const typedBase = (l: OLine) => (l.base?.trim() ? { base_minor: minor(l.base) ?? intStr("0") } : {});

  const submit = () => {
    setReview(false);
    post.mutate(
      {
        date: isoDate(date),
        memo,
        kind: doc,
        ...(docCur ? { currency: docCur, ...(docRateValue ? { rate: docRateValue } : {}) } : {}),
        lines: used.map((l) => {
          const amount_minor = minor(l.amount, l.unit || baseUnit()) ?? intStr("0");
          return l.kind === "cash"
            ? foreign(l)
              ? { account_id: l.ref, amount_minor, ...typedBase(l) }
              : { account_id: l.ref, amount_minor }
            : foreign(l)
              ? { party_id: l.ref, side: l.kind, amount_minor, unit: l.unit, ...typedBase(l) }
              : { party_id: l.ref, side: l.kind, amount_minor };
        }),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.opening.posted_toast", { number: done.number }), type: "success" });
          closeDraft();
          setLines([blank(1)]);
          setMemo("");
          setTried(false);
          // stay on the opening page with a «posted» banner instead of jumping to the documents list (exam 33)
          setPosted({ number: String(done.number) });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const onWindowKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (matchKey(event, "save")) event.preventDefault();
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    if (matchKey(event, "post")) {
      event.preventDefault();
      askPost();
    } else if (matchKey(event, "newLine")) {
      event.preventDefault();
      addLine();
    }
  };
  const keyHandler = useRef(onWindowKey);
  useEffect(() => {
    keyHandler.current = onWindowKey;
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const onAmountKey = (event: ReactKeyboardEvent, line: OLine) => {
    // Spreadsheet-style input (Settings): Ctrl+D copies the amount above.
    if (sheet.fillDown && event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
      const above = lines[lines.findIndex((l) => l.key === line.key) - 1];
      if (above) setLine(line.key, { amount: above.amount });
      return;
    }
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const next = lines[lines.findIndex((l) => l.key === line.key) + 1];
    if (next) {
      pending.current = next.key;
      focusPending();
    } else addLine();
  };

  const totals = [
    ["core.opening.assets", assets],
    ["core.opening.debts", debts],
    [doc === "opening" ? "core.opening.capital" : "core.opening.capital_change", capital],
  ] as const;

  return (
    <Screen
      title={t("core.opening.title")}
      description={t(doc === "opening" ? "core.opening.description" : "core.opening.capital_description")}
      testId="opening"
      actions={
        <Button onClick={askPost} disabled={post.isPending} title={KEYS.post.label} data-testid="opening-post">
          {t(doc === "opening" ? "core.opening.post" : "core.opening.post_capital")}
        </Button>
      }
    >
      {quoted.stale.length > 0 ? (
        <div
          role="status"
          className="rounded-lg border border-warning/40 bg-warning/10 p-2 text-caption"
          data-testid="rates-stale"
        >
          {t("core.rates.stale_warning", { units: quoted.stale.join(", ") })}
        </div>
      ) : null}
      {posted ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/40 bg-success/10 p-3 text-small"
          data-testid="opening-posted"
        >
          <span>{t("core.opening.posted_banner", { number: posted.number })}</span>
          <Link to="/documents" className="font-medium underline">
            {t("core.opening.view_documents")}
          </Link>
        </div>
      ) : null}
      <Panel>
        <div className="grid gap-4 md:grid-cols-4">
          <SelectField
            label={t("core.opening.document")}
            value={doc}
            onChange={(v) => chooseDoc(v as Doc)}
            options={DOCS.map((d) => ({ value: d, label: t(`core.opening.document.${d}`) }))}
            searchable
            testId="opening-document"
          />
          <TextField label={t("core.invoice.date")} type="date" warnDate value={date} onChange={setDate} required />
          <TextField
            className="md:col-span-2"
            label={t("core.journal.memo")}
            value={memo}
            onChange={setMemo}
            example={t("core.example.memo")}
          />
        </div>
        {currencies.length > 0 && doc !== "capital_out" ? (
          <div className="mt-4 grid gap-4 md:grid-cols-4">
            <SelectField
              label={t("core.opening.doc_currency")}
              value={docCur || baseUnit()}
              onChange={chooseCur}
              options={[baseUnit(), ...currencies.map((c) => c.code)].map((c) => ({ value: c, label: c }))}
              searchable
              testId="opening-doc-currency"
            />
            {docCur ? (
              <FxRateBlock
                unit={docCur}
                date={isoDate(date)}
                amount=""
                defaultLive={false}
                value={{ rate: docRate, source: docRateMeta.source, at: docRateMeta.at }}
                onChange={(n) => {
                  setDocRate(n.rate);
                  setDocRateMeta({ source: n.source, at: n.at });
                  setLines((ls) => ls.map((l) => (l.kind === "cash" ? l : { ...l, base: undefined })));
                }}
              />
            ) : null}
          </div>
        ) : null}
      </Panel>
      <OpeningHub unit={hubUnit} onUnit={setHubUnit} />
      <div id="opening-lines" />
      <Panel
        title={t("core.invoice.lines")}
        actions={
          <Button variant="outline" size="sm" onClick={addLine} title={KEYS.newLine.label}>
            <Plus aria-hidden />
            {t("core.invoice.add_line")}
          </Button>
        }
      >
        <div ref={grid} className="overflow-x-auto">
          <Table className="min-w-[36rem]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-48">{t("core.opening.kind")}</TableHead>
                <TableHead>{t("core.opening.who")}</TableHead>
                <TableHead className="w-48 text-end">{t("core.opening.amount")}</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">{t("core.common.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l, n) => (
                <TableRow key={l.key} data-row={l.key}>
                  <TableCell className="py-1">
                    <SearchSelect
                      label={t("core.opening.kind")}
                      empty={t("kit.no_results")}
                      value={l.kind}
                      options={lineKinds.map((k) => ({ value: k, label: t(`core.opening.kind.${k}`) }))}
                      onChange={(v) =>
                        setLine(l.key, {
                          kind: v as Kind,
                          ref: "",
                          unit: v === "cash" ? undefined : docCur || undefined,
                          base: undefined,
                        })
                      }
                      testId={`opening-kind-${n}`}
                    />
                  </TableCell>
                  <TableCell className="py-1">
                    {l.kind === "cash" ? (
                      <Lookup
                        testId={`opening-ref-${n}`}
                        label={t("core.opening.who")}
                        placeholder={t("core.common.choose")}
                        empty={t("kit.no_results")}
                        invalid={tried && !isEmpty(l) && !l.ref}
                        columns={[{ label: t("core.opening.who") }, { label: t("core.contact.balance"), end: true }]}
                        options={options(l.kind)}
                        value={l.ref}
                        onSelect={(id) => setLine(l.key, { ref: id, unit: l.kind === "cash" ? unitOf(id) : l.unit })}
                        onNext={() => focusAmount(l.key)}
                      />
                    ) : (
                      <PartyField
                        testId={`opening-ref-${n}`}
                        label={t("core.opening.who")}
                        placeholder={t("core.common.choose")}
                        invalid={tried && !isEmpty(l) && !l.ref}
                        filter={{ all: true }}
                        value={l.ref}
                        onSelect={(id) => setLine(l.key, { ref: id, unit: l.kind === "cash" ? unitOf(id) : l.unit })}
                        onNext={() => focusAmount(l.key)}
                      />
                    )}
                    {l.kind !== "cash" ? <QuickParty onCreated={(id) => setLine(l.key, { ref: id })} /> : null}
                  </TableCell>
                  <TableCell className="py-1">
                    <NumberInput
                      aria-label={t("core.opening.amount")}
                      aria-invalid={tried && !isEmpty(l) && problemOf(l) === "amount" ? true : undefined}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      spreadsheet="money"
                      value={l.amount}
                      onValueChange={(v) => setLine(l.key, withAuto(l, { amount: v }))}
                      onKeyDown={(e) => onAmountKey(e, l)}
                      data-testid={`opening-amount-${n}`}
                    />
                    {l.kind !== "cash" && currencies.length > 0 ? (
                      <SearchSelect
                        label={t("core.opening.currency")}
                        empty={t("kit.no_results")}
                        className="mt-1"
                        value={l.unit ?? baseUnit()}
                        options={[baseUnit(), ...currencies.map((c) => c.code)].map((c) => ({ value: c, label: c }))}
                        onChange={(v) =>
                          setLine(l.key, withAuto(l, { unit: v && v !== baseUnit() ? v : undefined, base: undefined }))
                        }
                        testId={`opening-currency-${n}`}
                      />
                    ) : null}
                    {foreign(l) ? (
                      <NumberInput
                        aria-label={t("core.opening.base_value")}
                        placeholder={estimate(l) ? t("core.opening.base_value_auto") : t("core.opening.base_value")}
                        aria-invalid={tried && !isEmpty(l) && problemOf(l) === "base" ? true : undefined}
                        inputMode="decimal"
                        dir="ltr"
                        className="mt-1 text-end tabular-nums"
                        spreadsheet="money"
                        value={l.base ?? ""}
                        onValueChange={(v) => setLine(l.key, { base: v })}
                        onKeyDown={(e) => onAmountKey(e, l)}
                        data-testid={`opening-base-${n}`}
                      />
                    ) : null}
                    {tried && !isEmpty(l) && problemOf(l) ? (
                      <p role="alert" className="mt-1 text-caption text-destructive" data-testid={`opening-error-${n}`}>
                        {t(`core.opening.error.${problemOf(l) as LineProblem}`)}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="py-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("core.invoice.remove_line")}
                      disabled={lines.length === 1 && isEmpty(l)}
                      onClick={() => removeLine(l.key)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <DrCrFooter
          debit={doc === "capital_out" ? BigInt(assets) : BigInt(assets)}
          credit={doc === "capital_out" ? BigInt(assets) : BigInt(debts) + BigInt(capital)}
          unit={baseUnit()}
        />
        <dl className="grid gap-2 rounded-lg bg-muted/40 p-3 text-small md:grid-cols-3" data-testid="opening-totals">
          {totals.map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t(key)}</dt>
              <dd className="font-semibold">
                <Amount value={money.amount(iqdOf(value))} />
              </dd>
            </div>
          ))}
        </dl>
      </Panel>
      <Dialog open={review} onOpenChange={setReview}>
        <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} initialFocus={confirmRef}>
          <DialogHeader>
            <DialogTitle>
              {t(doc === "opening" ? "core.opening.review_title" : `core.opening.document.${doc}`)}
            </DialogTitle>
            <DialogDescription>{t("core.journal.review_body")}</DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-small">
            {used.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <span>
                  {t(`core.opening.kind.${l.kind}`)} · <bdi>{nameOf(l)}</bdi>
                </span>
                <span className="flex items-center gap-1">
                  {foreign(l) ? (
                    <bdi>
                      {l.amount} {fmt.currency(l.unit ?? baseUnit())} ≈
                    </bdi>
                  ) : null}
                  <Amount value={money.amount(iqdOf(baseOf(l) ?? "0"))} />
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(false)}>
              {t("core.common.cancel")}
            </Button>
            <Button ref={confirmRef} onClick={submit} data-testid="opening-confirm">
              {t(doc === "opening" ? "core.opening.post" : "core.opening.post_capital")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}
