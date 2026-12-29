import { pickStt, type PartySearchHit, usePartyApi } from "@sarbast/client-core";
import { baseUnit, dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  SearchSelect,
  NumberInput,
  Textarea,
  useDevicePref,
} from "@sarbast/ui-kit";
import { Mic, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useExample } from "../shop";
import { workingDate } from "../lib";
import { DateBox } from "../ui";
import { type ItemRef, type LineFields, lineAmountMinor, matchItems, parseVoiceLine } from "./line";
import { minorToText, parseVoice, type Scored, textToMinor, type VoiceFields, type VoiceKind } from "./parse";

/** Per-device switch: voice entry is off until the person turns it on in Settings. */
export const VOICE_PREF = "voice.enabled";

/** What the review hands back for a receipt or payment; the payment form is filled from it and nothing is posted. */
export interface MoneyApply {
  kind: "receipt" | "payment";
  partyId: string;
  date: string;
  unit: string;
  amountMinor: string;
  rate: string;
  description: string;
}

/** A journal voucher draft: memo, date, person and the amount (base unit only); the accounts stay the person's to pick. */
export interface VoucherApply {
  kind: "voucher";
  partyId: string;
  date: string;
  unit: string;
  amountMinor: string;
  description: string;
}

/** One draft invoice line: the item picked from the item list, the quantity and the unit price in the base unit. */
export interface LineApply {
  kind: "line";
  itemId: string;
  qty: string;
  /** Empty when no price was given: the form keeps the item's own price. */
  priceMinor: string;
  unit: string;
}

export type VoiceApply = MoneyApply | VoucherApply | LineApply;

const LANG: Record<string, string> = {
  fa: "fa-IR",
  en: "en-GB",
  ar: "ar-IQ",
  ckb: "ckb-IQ",
  tr: "tr-TR",
  fr: "fr-FR",
};
const MONEY_KINDS: readonly VoiceKind[] = ["receipt", "payment"];
const FOREIGN = ["USD", "EUR", "AED", "TRY", "GBP"] as const;
/** A press longer than this is push-to-talk (release stops); a short tap toggles. */
const HOLD_MS = 450;

function level(confidence: number | undefined): "high" | "mid" | "low" {
  if (confidence === undefined) return "low";
  return confidence >= 0.9 ? "high" : confidence >= 0.7 ? "mid" : "low";
}

function Chip({ value }: { value: number | undefined }) {
  const t = useT();
  if (value === undefined) return <Badge variant="outline">{t("core.voice.not_found")}</Badge>;
  const l = level(value);
  return (
    <Badge
      variant={l === "high" ? "secondary" : l === "mid" ? "outline" : "destructive"}
      data-testid="voice-confidence"
      data-level={l}
    >
      {t(`core.voice.confidence_${l}`)} {Math.round(value * 100)}%
    </Badge>
  );
}

/**
 * Speak or type a sentence, see it as an editable transcript, parse it, and check every field before it goes to
 * the receipt/payment form. The speech engine is behind `SpeechToText`; nothing is posted from here.
 */
export function VoiceEntry({
  kinds = MONEY_KINDS,
  items = [],
  autoStart = false,
  onApply,
  onClose,
}: {
  /** The kinds this screen can enter; a single one is the default when nothing was recognised. */
  kinds?: readonly VoiceKind[];
  /** The invoice screen's item list, searched locally for a «line». */
  items?: readonly ItemRef[];
  /** Opened by the push-to-talk keys: listening starts at once, parsing follows, releasing the keys stops it. */
  autoStart?: boolean;
  onApply: (v: VoiceApply) => void;
  onClose: () => void;
}) {
  const example = useExample();
  const t = useT();
  const locale = useLocale();
  const parties = usePartyApi();
  const base = baseUnit();
  const stt = useMemo(() => pickStt(LANG[locale] ?? "en-GB"), [locale]);

  const [transcript, setTranscript] = useState("");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [parsed, setParsed] = useState<VoiceFields | null>(null);
  const [kind, setKind] = useState<VoiceKind | "">("");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState(base);
  const [rate, setRate] = useState("");
  const [date, setDate] = useState("");
  const [description, setDescription] = useState("");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<PartySearchHit[]>([]);
  const [partyId, setPartyId] = useState("");
  const [touched, setTouched] = useState({ amount: false, date: false, qty: false });
  const [itemQuery, setItemQuery] = useState("");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [lineParsed, setLineParsed] = useState<LineFields | null>(null);
  const abort = useRef<AbortController | null>(null);
  const pressedAt = useRef(0);

  useEffect(() => () => abort.current?.abort(), []);

  // the candidates come from the same person search the entry screens use
  useEffect(() => {
    const q = query.trim();
    if (!parsed || !q) return;
    let live = true;
    parties
      .search({ q, limit: 5, all: true })
      .then((r) => live && setCandidates(r.items))
      .catch(() => live && setCandidates([]));
    return () => {
      live = false;
    };
  }, [parties, parsed, query]);

  const parse = (text = transcript) => {
    const ctx = { base, today: workingDate() };
    const f = parseVoice(text, ctx);
    const l = parseVoiceLine(text, ctx);
    setParsed(f);
    setLineParsed(l);
    setKind(f.kind && kinds.includes(f.kind.value) ? f.kind.value : kinds.length === 1 ? (kinds[0] ?? "") : "");
    setItemQuery(l.item?.value.query ?? "");
    setItemId("");
    setQty(l.qty?.value ?? "1");
    setPrice(l.unitPrice ? minorToText(l.unitPrice.value.minor, l.unitPrice.value.unit) : "");
    setUnit(f.amount?.value.unit ?? base);
    setAmount(f.amount ? minorToText(f.amount.value.minor, f.amount.value.unit) : "");
    setRate(f.rate?.value ?? "");
    setDate(f.date?.value ?? workingDate());
    setDescription(f.description?.value ?? "");
    setQuery(f.party?.value.query ?? "");
    setCandidates([]);
    setPartyId("");
    setTouched({ amount: false, date: false, qty: false });
  };
  const start = async (autoParse = false) => {
    if (!stt || listening) return;
    setError("");
    const ctl = new AbortController();
    abort.current = ctl;
    setListening(true);
    try {
      const text = await stt.listen({ lang: LANG[locale] ?? "en-GB", onPartial: setTranscript, signal: ctl.signal });
      setTranscript(text);
      if (autoParse && text.trim()) parse(text);
    } catch {
      setError(t("core.voice.stt_failed"));
    } finally {
      setListening(false);
    }
  };
  const stop = () => abort.current?.abort();

  // push-to-talk keys: listening starts with the dialog and stops when Space or Ctrl is released
  useEffect(() => {
    if (!autoStart) return;
    queueMicrotask(() => void start(true));
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === "Control") abort.current?.abort();
    };
    window.addEventListener("keyup", up);
    return () => window.removeEventListener("keyup", up);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const minor = textToMinor(amount, unit);
  const amountOk = minor !== null && minor !== "0";
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const isLine = kind === "line";
  const isVoucher = kind === "voucher";
  const enterable = kind !== "" && kinds.includes(kind);
  const foreign = unit !== base;
  const itemHits = useMemo(() => matchItems(itemQuery, items), [itemQuery, items]);
  const qtyOk = /^\d+(\.\d{1,3})?$/.test(qty.trim()) && Number(qty) > 0;
  const priceMinor = price.trim() ? textToMinor(price, base) : "";
  const priceOk = priceMinor !== null;
  const lineTotal = qtyOk && priceMinor ? lineAmountMinor(qty.trim(), priceMinor) : null;
  const canApply =
    !!parsed &&
    enterable &&
    (isLine
      ? !!itemId && qtyOk && priceOk && touched.qty
      : amountOk && dateOk && touched.amount && touched.date && (!isVoucher || !foreign));
  const units = [...new Set([base, ...FOREIGN, unit])];

  const field = (label: string, conf: Scored<unknown> | undefined, control: React.ReactNode) => (
    <label className="grid gap-1">
      <span className="flex items-center justify-between gap-2 text-caption">
        {label}
        <Chip value={conf?.confidence} />
      </span>
      {control}
    </label>
  );
  const ring = (conf: Scored<unknown> | undefined) =>
    level(conf?.confidence) === "high" ? undefined : "ring-2 ring-ring/60";

  const lineFields = (
    <>
      {field(
        t("core.voice.item"),
        lineParsed?.item,
        <Input
          value={itemQuery}
          className={ring(lineParsed?.item)}
          example={example("item_name")}
          data-testid="voice-item-query"
          onChange={(e) => setItemQuery(e.target.value)}
        />,
      )}
      {field(
        t("core.voice.qty"),
        lineParsed?.qty,
        <NumberInput
          value={qty}
          dir="ltr"
          group={false}
          spreadsheet="number"
          aria-invalid={(!qtyOk && touched.qty) || undefined}
          className={ring(lineParsed?.qty)}
          data-testid="voice-qty"
          onFocus={() => setTouched((s) => ({ ...s, qty: true }))}
          onValueChange={(v) => {
            setQty(v);
            setTouched((s) => ({ ...s, qty: true }));
          }}
        />,
      )}
      {field(
        t("core.voice.unit_price", { unit: base }),
        lineParsed?.unitPrice,
        <NumberInput
          value={price}
          dir="ltr"
          group={false}
          spreadsheet="money"
          aria-invalid={!priceOk || undefined}
          className={ring(lineParsed?.unitPrice)}
          data-testid="voice-price"
          onValueChange={setPrice}
        />,
      )}
      <div className="grid gap-1" data-testid="voice-line-total">
        <span className="text-caption">{t("core.voice.line_total")}</span>
        <span dir="ltr" className="text-body tabular-nums">
          {lineTotal ? `${minorToText(lineTotal, base)} ${base}` : "-"}
        </span>
      </div>
      <div className="grid gap-1 sm:col-span-2" data-testid="voice-item-candidates">
        <span className="text-caption">{t("core.voice.item_candidates")}</span>
        {itemHits.length === 0 ? (
          <span className="text-caption text-muted-foreground">{t("core.voice.no_items")}</span>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {itemHits.map((it) => (
              <li key={it.id}>
                <Button
                  type="button"
                  size="sm"
                  variant={itemId === it.id ? "default" : "outline"}
                  aria-pressed={itemId === it.id}
                  data-testid={`voice-item-${it.id}`}
                  onClick={() => setItemId(it.id)}
                >
                  {it.name}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-xl"
        data-testid="voice-dialog"
      >
        <DialogHeader>
          <DialogTitle>{t("core.voice.title")}</DialogTitle>
          <DialogDescription>{t("core.voice.hint")}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            {stt ? (
              <Button
                type="button"
                variant={listening ? "destructive" : "secondary"}
                size="sm"
                data-testid="voice-mic"
                aria-pressed={listening}
                // hold = push-to-talk (release stops); a short tap starts and the next tap stops
                onPointerDown={() => {
                  pressedAt.current = Date.now();
                  if (listening) stop();
                  else void start();
                }}
                onPointerUp={() => {
                  if (listening && Date.now() - pressedAt.current >= HOLD_MS) stop();
                }}
                onClick={(e) => {
                  // a keyboard activation has no pointer press: it toggles
                  if (e.detail === 0) {
                    if (listening) stop();
                    else void start();
                  }
                }}
              >
                {listening ? <Square aria-hidden /> : <Mic aria-hidden />}
                {listening ? t("core.voice.listening") : t("core.voice.record")}
              </Button>
            ) : (
              <span className="text-caption text-muted-foreground" data-testid="voice-no-stt">
                {t("core.voice.no_stt")}
              </span>
            )}
            {listening ? (
              <Button type="button" size="sm" variant="ghost" onClick={stop} data-testid="voice-stop">
                {t("core.voice.stop")}
              </Button>
            ) : null}
          </div>
          <Textarea
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            rows={3}
            placeholder={t("core.voice.placeholder")}
            aria-label={t("core.voice.transcript")}
            data-testid="voice-transcript"
          />
          {error ? (
            <p role="alert" className="text-caption text-destructive" data-testid="voice-error">
              {error}
            </p>
          ) : null}
          <div>
            <Button
              type="button"
              size="sm"
              disabled={!transcript.trim()}
              onClick={() => parse()}
              data-testid="voice-parse"
            >
              {t("core.voice.parse")}
            </Button>
          </div>
        </div>

        {parsed ? (
          <section
            className="grid gap-3 rounded-lg border p-3"
            aria-label={t("core.voice.review")}
            data-testid="voice-review"
          >
            <p className="text-caption text-muted-foreground">{t("core.voice.banner")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {field(
                t("core.voice.kind"),
                parsed.kind,
                <SearchSelect
                  label={t("core.voice.kind")}
                  empty={t("kit.no_results")}
                  value={kind}
                  onChange={(v) => setKind(v as VoiceKind | "")}
                  options={kinds.map((k) => ({ value: k, label: t(`core.voice.kind_${k}`) }))}
                  testId="voice-kind"
                />,
              )}
              {isLine ? lineFields : null}
              {isLine
                ? null
                : field(
                    t("core.voice.amount"),
                    parsed.amount,
                    <div className="flex gap-2">
                      <NumberInput
                        value={amount}
                        dir="ltr"
                        spreadsheet="money"
                        aria-invalid={(!amountOk && touched.amount) || undefined}
                        className={ring(parsed.amount)}
                        data-testid="voice-amount"
                        onFocus={() => setTouched((s) => ({ ...s, amount: true }))}
                        onValueChange={(v) => {
                          setAmount(v);
                          setTouched((s) => ({ ...s, amount: true }));
                        }}
                      />
                      <SearchSelect
                        label={t("core.voice.unit")}
                        empty={t("kit.no_results")}
                        value={unit}
                        onChange={setUnit}
                        options={units.map((u) => ({ value: u, label: u }))}
                        testId="voice-unit"
                      />
                    </div>,
                  )}
              {foreign && !isVoucher && !isLine
                ? field(
                    t("core.voice.rate", { unit: base }),
                    parsed.rate,
                    <NumberInput
                      value={rate}
                      dir="ltr"
                      spreadsheet="number"
                      className={ring(parsed.rate)}
                      data-testid="voice-rate"
                      onValueChange={setRate}
                    />,
                  )
                : null}
              {isLine
                ? null
                : field(
                    t("core.voice.date"),
                    parsed.date,
                    <DateBox
                      value={date}
                      aria-invalid={(!dateOk && touched.date) || undefined}
                      className={ring(parsed.date)}
                      data-testid="voice-date"
                      onFocus={() => setTouched((s) => ({ ...s, date: true }))}
                      onChange={(v) => {
                        setDate(v);
                        setTouched((s) => ({ ...s, date: true }));
                      }}
                    />,
                  )}
              {isLine
                ? null
                : field(
                    t("core.voice.party"),
                    parsed.party,
                    <Input
                      value={query}
                      className={ring(parsed.party)}
                      example={t("core.example.person")}
                      data-testid="voice-party-query"
                      onChange={(e) => setQuery(e.target.value)}
                    />,
                  )}
              {isLine
                ? null
                : field(
                    t("core.voice.description"),
                    parsed.description,
                    <Input
                      value={description}
                      className={ring(parsed.description)}
                      example={t("core.example.note")}
                      data-testid="voice-description"
                      onChange={(e) => setDescription(e.target.value)}
                    />,
                  )}
            </div>

            <div className="grid gap-1" data-testid="voice-candidates" hidden={isLine}>
              <span className="text-caption">{t("core.voice.candidates")}</span>
              {candidates.length === 0 ? (
                <span className="text-caption text-muted-foreground">{t("core.voice.no_candidates")}</span>
              ) : (
                <ul className="flex flex-wrap gap-2">
                  {candidates.map((p) => (
                    <li key={p.id}>
                      <Button
                        type="button"
                        size="sm"
                        variant={partyId === p.id ? "default" : "outline"}
                        aria-pressed={partyId === p.id}
                        data-testid={`voice-party-${p.id}`}
                        onClick={() => setPartyId(p.id)}
                      >
                        {p.name}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={!canApply}
                data-testid="voice-apply"
                onClick={() => {
                  if (kind === "line") {
                    onApply({ kind: "line", itemId, qty: qty.trim(), priceMinor: priceMinor ?? "", unit: base });
                  } else if (kind === "voucher") {
                    onApply({
                      kind: "voucher",
                      partyId,
                      date,
                      unit,
                      amountMinor: minor ?? "0",
                      description: description.trim(),
                    });
                  } else if (kind === "receipt" || kind === "payment") {
                    onApply({
                      kind,
                      partyId,
                      date,
                      unit,
                      amountMinor: minor ?? "0",
                      rate: foreign ? rate.trim() : "",
                      description: description.trim(),
                    });
                  }
                }}
              >
                {t("core.voice.apply")}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={onClose} data-testid="voice-cancel">
                {t("core.voice.cancel")}
              </Button>
              {!enterable ? (
                <span className="text-caption text-muted-foreground" data-testid="voice-kind-note">
                  {t("core.voice.kind_unsupported")}
                </span>
              ) : isVoucher && foreign ? (
                <span className="text-caption text-muted-foreground" data-testid="voice-base-only">
                  {t("core.voice.base_only", { unit: base })}
                </span>
              ) : !canApply ? (
                <span className="text-caption text-muted-foreground">{t("core.voice.check_first")}</span>
              ) : null}
            </div>
          </section>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The mic button of an entry screen plus its dialog and the push-to-talk keys (hold Ctrl+Space). Nothing shows
 * until the Settings voice switch is on and the device has a speech engine; the result only prefills a form.
 */
export function VoiceLauncher({
  kinds,
  items,
  onApply,
  testId,
}: {
  kinds: readonly VoiceKind[];
  items?: readonly ItemRef[];
  onApply: (v: VoiceApply) => void;
  testId: string;
}) {
  const t = useT();
  const [voiceOn] = useDevicePref(VOICE_PREF, false);
  const [open, setOpen] = useState(false);
  const [byKey, setByKey] = useState(false);
  const usable = voiceOn && !!pickStt();

  useEffect(() => {
    if (!usable) return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      // never while another dialog is open (that includes this one: its own keys stop the recording)
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setByKey(true);
      setOpen(true);
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [usable]);

  if (!usable) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setByKey(false);
          setOpen(true);
        }}
        data-testid={testId}
        aria-label={t("core.voice.open")}
        aria-keyshortcuts="Control+Space"
        title={t("core.voice.shortcut")}
      >
        <Mic aria-hidden />
        {t("core.voice.open")}
      </Button>
      {open ? (
        <VoiceEntry
          kinds={kinds}
          items={items}
          autoStart={byKey}
          onClose={() => setOpen(false)}
          onApply={(v) => {
            setOpen(false);
            onApply(v);
          }}
        />
      ) : null}
    </>
  );
}
