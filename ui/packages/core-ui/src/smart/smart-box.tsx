import { type AssistantAnswer, CapabilityError, type InvoiceKind, pickStt, useCoreClient } from "@sarbast/client-core";
import { baseUnit, useLocale, useT } from "@sarbast/i18n";
import { Button, Progress, Textarea, useToast } from "@sarbast/ui-kit";
import { Link, useNavigate } from "@tanstack/react-router";
import { Camera, FileText, Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { prepareFile } from "../attachments/compress";
import { useCoreQuery, useErrorText, workingDate } from "../lib";
import { parseSlip } from "../slip/parser";
import { slipProvider } from "../slip/provider";
import { Panel, Screen } from "../ui";
import { AnswerCard } from "./answer-card";
import { invoiceSource, isBankMessage, sentenceDraft, slipDraft } from "./drafts";
import { dataUrl } from "./image";
import { keepPrefill, setIntake, useIntake } from "./intake";
import { toBaseAmount } from "../slip/apply";
import { toMinor } from "../ui";
import { MoneyCard, type MoneyDraft } from "./money-card";
import { foldName, parseSentence } from "./sentence";

const SPEECH: Record<string, string> = {
  fa: "fa-IR",
  en: "en-GB",
  ckb: "ckb-IQ",
  ar: "ar-IQ",
  tr: "tr-TR",
  fr: "fr-FR",
};
const EXAMPLES = ["sale", "expense", "receipt", "question_sales", "question_debtor", "question_stock"] as const;

type Result =
  | { type: "money"; key: number; draft: MoneyDraft }
  | { type: "answer"; question: string; answer: AssistantAnswer }
  | { type: "reading"; progress: number }
  | { type: "picture"; image: File; url: string; draft: MoneyDraft | null }
  | null;

const itemOf = (items: readonly { id: string; name: string }[], name: string) => {
  const found = items.find((i) => foldName(i.name) === foldName(name));
  return found ? { itemId: found.id } : {};
};

/**
 * One box for the whole shop: type or say what happened, ask a question, paste a bank message or give a
 * picture of a slip or of a purchase invoice. Nothing is recorded before a button is pressed.
 */
export function SmartBoxScreen() {
  const t = useT();
  const locale = useLocale();
  const navigate = useNavigate();
  const client = useCoreClient();
  const errorText = useErrorText();
  const toast = useToast();
  const intake = useIntake();
  const items = useCoreQuery("core.item.list", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const accounts = useCoreQuery("core.money.accounts", {});
  const ready = !!(items.data && parties.data && accounts.data);

  const [text, setText] = useState("");
  const [result, setResult] = useState<Result>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState<AbortController | null>(null);
  const serial = useRef(0);
  const stt = pickStt(SPEECH[locale] ?? "en-GB");

  const money = (draft: MoneyDraft) => setResult({ type: "money", key: ++serial.current, draft });

  const openInvoice = (kind: InvoiceKind, source: Parameters<typeof keepPrefill>[0]) => {
    const quick = keepPrefill(source);
    void navigate({ to: kind === "purchase" ? "/purchases/new" : "/sales/new", search: { quick } as never });
  };

  const run = async (input: string) => {
    const said = input.trim();
    if (!said || !ready) return;
    setError("");
    const message = parseSlip(said);
    if (isBankMessage(said, message)) {
      money(slipDraft(message, accounts.data, parties.data));
      return;
    }
    const s = parseSentence(said, {
      base: baseUnit(),
      today: workingDate(),
      items: items.data,
      parties: parties.data,
      accounts: accounts.data,
    });
    if (s?.kind === "sale" || s?.kind === "purchase") {
      openInvoice(s.kind, {
        said: {
          ...(s.date ? { date: s.date } : {}),
          ...(s.method ? { method: s.method } : {}),
          // A named box or bank in home money; a foreign one is left for the form to choose.
          ...(accounts.data.some((a) => a.id === s.account?.id && a.balance.unit === baseUnit())
            ? { accountId: s.account?.id }
            : {}),
        },
        source: invoiceSource(
          {
            kind: s.kind,
            ...(s.party ? { partyId: s.party.id } : {}),
            lines: s.lines.map((l) => ({ itemId: l.item.id, name: l.item.name, qty: l.qty })),
            ...(s.amount && s.amount.unit === baseUnit() ? { totalMinor: s.amount.minor } : {}),
            ...(s.each ? { each: true } : {}),
          },
          items.data,
        ),
      });
      return;
    }
    if (s) {
      money(sentenceDraft(s));
      return;
    }
    setBusy(true);
    try {
      const answer = await client.call("core.assistant.ask", { question: said });
      if (!answer.ok) throw new CapabilityError(answer.error);
      setResult({ type: "answer", question: said, answer: answer.value });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const readPicture = async (image: File) => {
    setError("");
    setResult({ type: "reading", progress: 0 });
    const url = await dataUrl(image);
    try {
      const fields = await slipProvider().read(url, (progress) => setResult({ type: "reading", progress }));
      const draft = fields.amount ? slipDraft(fields, accounts.data ?? [], parties.data ?? []) : null;
      setResult({ type: "picture", image, url, draft });
    } catch {
      setResult({ type: "picture", image, url, draft: null });
    }
  };

  // A picture dropped or pasted anywhere in the app arrives here.
  const dropped = intake?.image;
  useEffect(() => {
    if (!dropped || !ready) return;
    setIntake(null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the picture is an outside event, read once
    void readPicture(dropped);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one read per dropped picture
  }, [dropped, ready]);

  const listen = async () => {
    if (!stt) return;
    if (listening) {
      listening.abort();
      return;
    }
    const ctl = new AbortController();
    setListening(ctl);
    try {
      const said = await stt.listen({ lang: SPEECH[locale] ?? "en-GB", onPartial: setText, signal: ctl.signal });
      setText(said);
      await run(said);
    } catch {
      setError(t("core.voice.stt_failed"));
    } finally {
      setListening(null);
    }
  };

  const purchaseFromPicture = async (image: File) => {
    setError("");
    setBusy(true);
    try {
      // Shrunk first: a phone photo is larger than what the reader takes.
      const small = await prepareFile(image);
      const result = await client.call("core.ai.purchase.read", {
        image: `data:${small.content_type};base64,${small.data_base64}`,
      });
      if (!result.ok) throw new CapabilityError(result.error);
      const read = result.value;
      const list = items.data ?? [];
      const supplier = parties.data?.find((p) => foldName(p.name) === foldName(read.supplier ?? ""));
      const unit = baseUnit();
      openInvoice("purchase", {
        photo: image,
        source: invoiceSource(
          {
            kind: "purchase",
            ...(supplier ? { partyId: supplier.id } : {}),
            lines: read.lines.map((l) => ({
              ...itemOf(list, l.name),
              name: l.name,
              qty: l.qty,
              ...(l.price
                ? {
                    priceMinor:
                      toMinor(
                        /^\d+$/.test(l.price) ? toBaseAmount(l.price, read.currency ?? "toman", unit) : l.price,
                        unit,
                      ) ?? "0",
                  }
                : {}),
            })),
            ...(supplier || !read.supplier ? {} : { notes: read.supplier }),
          },
          list,
        ),
      });
    } catch (e) {
      // No key, or the model could not read it: the form opens with the picture beside it.
      if (!(e instanceof CapabilityError && e.envelope.code === "assistant.no_provider"))
        toast.add({ title: errorText(e), type: "error" });
      openInvoice("purchase", { photo: image, source: invoiceSource({ kind: "purchase", lines: [] }, []) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={t("core.smart.title")} description={t("core.smart.hint")} wide={false} testId="smart-box">
      <Panel title={t("core.smart.write")}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(text);
          }}
        >
          <Textarea
            rows={3}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void run(text);
              }
            }}
            placeholder={t("core.smart.placeholder")}
            aria-label={t("core.smart.write")}
            data-testid="smart-text"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={!text.trim() || !ready || busy}
              data-testid="smart-go"
              className="max-md:min-h-11"
            >
              {t("core.smart.go")}
            </Button>
            {stt ? (
              <Button type="button" variant="outline" onClick={() => void listen()} className="max-md:min-h-11">
                {listening ? <Square aria-hidden /> : <Mic aria-hidden />}
                {t(listening ? "core.voice.stop" : "core.voice.record")}
              </Button>
            ) : null}
            <Button variant="outline" className="max-md:min-h-11" render={<label />}>
              <Camera aria-hidden />
              {t("core.smart.picture")}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                data-testid="smart-file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void readPicture(file);
                }}
              />
            </Button>
            <Button variant="ghost" className="max-md:min-h-11" render={<Link to="/assistant" />}>
              <FileText aria-hidden />
              {t("core.smart.ai")}
            </Button>
          </div>
        </form>
        {result === null ? (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label={t("core.smart.examples")}>
            {EXAMPLES.map((key) => (
              <li key={key}>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-auto min-h-9 whitespace-normal text-start max-md:min-h-11"
                  onClick={() => setText(t(`core.smart.example.${key}`))}
                >
                  {t(`core.smart.example.${key}`)}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
      {error ? (
        <p role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
      {result?.type === "reading" ? (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-small">{t("core.smart.reading")}</p>
          <Progress value={Math.round(result.progress * 100)} aria-label={t("core.smart.reading")} />
        </div>
      ) : null}
      {result?.type === "answer" ? <AnswerCard question={result.question} answer={result.answer} /> : null}
      {result?.type === "money" ? (
        <MoneyCard key={result.key} draft={result.draft} onDone={() => (setResult(null), setText(""))} />
      ) : null}
      {result?.type === "picture" ? (
        <div className="flex flex-col gap-4">
          <img
            src={result.url}
            alt={t("core.smart.picture")}
            className="max-h-72 w-full rounded-lg border bg-muted object-contain"
          />
          <div className="flex flex-wrap items-center gap-2">
            {result.draft ? null : <p className="w-full text-small">{t("core.smart.not_read")}</p>}
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void purchaseFromPicture(result.image)}
              data-testid="smart-purchase"
              className="max-md:min-h-11"
            >
              {t("core.smart.is_purchase")}
            </Button>
          </div>
          <MoneyCard
            key={result.url.length}
            draft={result.draft ?? { kind: "receipt", method: "bank" }}
            onDone={() => setResult(null)}
          />
        </div>
      ) : null}
    </Screen>
  );
}
