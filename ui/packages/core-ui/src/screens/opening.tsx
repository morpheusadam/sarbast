import { decSub, decSum, intStr, isoDate } from "@sarbast/client-core";
import { dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  KEYS,
  Lookup,
  matchKey,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { useDraftClose, useDraftState } from "@sarbast/sdk";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { iqdOf, todayIso, useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen, TextField, toMinor } from "../ui";

type Kind = "cash" | "owes_us" | "we_owe";

interface OLine {
  key: number;
  kind: Kind;
  ref: string;
  amount: string;
}

const KINDS: readonly Kind[] = ["cash", "owes_us", "we_owe"];
const blank = (key: number, kind: Kind = "cash"): OLine => ({ key, kind, ref: "", amount: "" });
const isEmpty = (l: OLine) => !l.ref && !l.amount.trim();

/** What the business starts with: cash and bank balances and party balances, against opening capital. */
export function OpeningScreen() {
  const t = useT();
  const locale = useLocale();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const accounts = useCoreQuery("core.money.accounts", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const post = useCoreMutation("core.opening.post");
  const closeDraft = useDraftClose();
  const [date, setDate] = useDraftState<string>("date", () => todayIso());
  const [memo, setMemo] = useDraftState("memo", "");
  const [lines, setLines] = useDraftState<OLine[]>("lines", [blank(1)]);
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pending = useRef<number | null>(null);

  const minor = (v: string) => (v.trim() ? toMinor(v, "IQD") : null);
  const sum = (kinds: readonly Kind[]) =>
    decSum(lines.filter((l) => kinds.includes(l.kind)).map((l) => minor(l.amount) ?? "0"));
  const assets = sum(["cash", "owes_us"]);
  const debts = sum(["we_owe"]);
  const capital = decSub(assets, debts);

  const used = lines.filter((l) => !isEmpty(l));
  const badLine = (l: OLine) => {
    const value = minor(l.amount);
    return !l.ref || value === null || value.startsWith("-") || /^0+$/.test(value);
  };

  // base currency only: the opening entry is posted in it
  const options = (kind: Kind) =>
    kind === "cash"
      ? (accounts.data ?? [])
          .filter((a) => a.balance.unit === "IQD")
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

  const setLine = (key: number, patch: Partial<OLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => {
    const key = Math.max(0, ...lines.map((l) => l.key)) + 1;
    setLines([...lines, blank(key, lines.at(-1)?.kind)]);
    pending.current = key;
  };
  const removeLine = (key: number) => setLines(lines.length > 1 ? lines.filter((l) => l.key !== key) : [blank(key)]);
  const focusAmount = (key: number) =>
    grid.current?.querySelector<HTMLInputElement>(`[data-row="${key}"] input[inputmode="decimal"]`)?.focus();

  const askPost = () => {
    setTried(true);
    if (used.length === 0 || used.some(badLine)) {
      toast.add({ title: t("core.opening.incomplete"), type: "error" });
      return;
    }
    setReview(true);
  };

  const submit = () => {
    setReview(false);
    post.mutate(
      {
        date: isoDate(date),
        memo,
        lines: used.map((l) => {
          const amount_minor = minor(l.amount) ?? intStr("0");
          return l.kind === "cash"
            ? { account_id: l.ref, amount_minor }
            : { party_id: l.ref, side: l.kind, amount_minor };
        }),
      },
      {
        onSuccess: (done) => {
          toast.add({ title: t("core.opening.posted_toast", { number: done.number }), type: "success" });
          closeDraft();
          navigate({ to: "/documents" });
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
    ["core.opening.capital", capital],
  ] as const;

  return (
    <Screen
      title={t("core.opening.title")}
      description={t("core.opening.description")}
      testId="opening"
      actions={
        <Button onClick={askPost} disabled={post.isPending} title={KEYS.post.label} data-testid="opening-post">
          {t("core.opening.post")}
        </Button>
      }
    >
      <Panel>
        <div className="grid gap-4 md:grid-cols-3">
          <TextField label={t("core.invoice.date")} type="date" value={date} onChange={setDate} required />
          <TextField className="md:col-span-2" label={t("core.journal.memo")} value={memo} onChange={setMemo} />
        </div>
      </Panel>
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
                    <NativeSelect
                      aria-label={t("core.opening.kind")}
                      value={l.kind}
                      onChange={(e) => setLine(l.key, { kind: e.target.value as Kind, ref: "" })}
                      data-testid={`opening-kind-${n}`}
                    >
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {t(`core.opening.kind.${k}`)}
                        </option>
                      ))}
                    </NativeSelect>
                  </TableCell>
                  <TableCell className="py-1">
                    <Lookup
                      testId={`opening-ref-${n}`}
                      label={t("core.opening.who")}
                      placeholder={t("core.common.choose")}
                      empty={t("kit.no_results")}
                      invalid={tried && !isEmpty(l) && !l.ref}
                      columns={[{ label: t("core.opening.who") }, { label: t("core.contact.balance"), end: true }]}
                      options={options(l.kind)}
                      value={l.ref}
                      onSelect={(id) => setLine(l.key, { ref: id })}
                      onNext={() => focusAmount(l.key)}
                    />
                  </TableCell>
                  <TableCell className="py-1">
                    <Input
                      aria-label={t("core.opening.amount")}
                      aria-invalid={tried && !isEmpty(l) && badLine(l) && !!l.ref ? true : undefined}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      value={l.amount}
                      onChange={(e) => setLine(l.key, { amount: e.target.value })}
                      onKeyDown={(e) => onAmountKey(e, l)}
                      data-testid={`opening-amount-${n}`}
                    />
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
            <DialogTitle>{t("core.opening.review_title")}</DialogTitle>
            <DialogDescription>{t("core.journal.review_body")}</DialogDescription>
          </DialogHeader>
          <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto text-small">
            {used.map((l) => (
              <li key={l.key} className="flex justify-between gap-3">
                <span>
                  {t(`core.opening.kind.${l.kind}`)} · <bdi>{nameOf(l)}</bdi>
                </span>
                <Amount value={money.amount(iqdOf(minor(l.amount) ?? "0"))} />
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReview(false)}>
              {t("core.common.cancel")}
            </Button>
            <Button ref={confirmRef} onClick={submit} data-testid="opening-confirm">
              {t("core.opening.post")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Screen>
  );
}
