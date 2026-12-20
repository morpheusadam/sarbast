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
  NativeSelect,
  Textarea,
} from "@sarbast/ui-kit";
import { Mic, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { workingDate } from "../lib";
import { minorToText, parseVoice, type Scored, textToMinor, type VoiceFields, type VoiceKind } from "./parse";

/** Per-device switch: voice entry is off until the person turns it on in Settings. */
export const VOICE_PREF = "voice.enabled";

/** What the review hands back; the payment form is filled from it and nothing is posted. */
export interface VoiceApply {
  kind: "receipt" | "payment";
  partyId: string;
  date: string;
  unit: string;
  amountMinor: string;
  rate: string;
  description: string;
}

const LANG: Record<string, string> = {
  fa: "fa-IR",
  en: "en-GB",
  ar: "ar-IQ",
  ckb: "ckb-IQ",
  tr: "tr-TR",
  fr: "fr-FR",
};
const KINDS: readonly VoiceKind[] = ["receipt", "payment", "voucher", "line"];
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
    <Badge variant={l === "high" ? "secondary" : l === "mid" ? "outline" : "destructive"} data-testid="voice-confidence" data-level={l}>
      {t(`core.voice.confidence_${l}`)} {Math.round(value * 100)}%
    </Badge>
  );
}

/**
 * Speak or type a sentence, see it as an editable transcript, parse it, and check every field before it goes to
 * the receipt/payment form. The speech engine is behind `SpeechToText`; nothing is posted from here.
 */
export function VoiceEntry({ onApply, onClose }: { onApply: (v: VoiceApply) => void; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const parties = usePartyApi();
  const base = baseUnit();
  const stt = useMemo(() => pickStt(), []);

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
  const [touched, setTouched] = useState({ amount: false, date: false });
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

  const start = async () => {
    if (!stt || listening) return;
    setError("");
    const ctl = new AbortController();
    abort.current = ctl;
    setListening(true);
    try {
      const text = await stt.listen({ lang: LANG[locale] ?? "en-GB", onPartial: setTranscript, signal: ctl.signal });
      setTranscript(text);
    } catch {
      setError(t("core.voice.stt_failed"));
    } finally {
      setListening(false);
    }
  };
  const stop = () => abort.current?.abort();

  const parse = () => {
    const f = parseVoice(transcript, { base, today: workingDate() });
    setParsed(f);
    setKind(f.kind?.value ?? "");
    setUnit(f.amount?.value.unit ?? base);
    setAmount(f.amount ? minorToText(f.amount.value.minor, f.amount.value.unit) : "");
    setRate(f.rate?.value ?? "");
    setDate(f.date?.value ?? workingDate());
    setDescription(f.description?.value ?? "");
    setQuery(f.party?.value.query ?? "");
    setCandidates([]);
    setPartyId("");
    setTouched({ amount: false, date: false });
  };

  const minor = textToMinor(amount, unit);
  const amountOk = minor !== null && minor !== "0";
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date);
  const enterable = kind === "receipt" || kind === "payment";
  const canApply = !!parsed && enterable && amountOk && dateOk && touched.amount && touched.date;
  const foreign = unit !== base;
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
  const ring = (conf: Scored<unknown> | undefined) => (level(conf?.confidence) === "high" ? undefined : "ring-2 ring-ring/60");

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent dir={dirOf(locale)} closeLabel={t("kit.close")} className="max-h-[90dvh] overflow-y-auto md:max-w-xl" data-testid="voice-dialog">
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
            <Button type="button" size="sm" disabled={!transcript.trim()} onClick={parse} data-testid="voice-parse">
              {t("core.voice.parse")}
            </Button>
          </div>
        </div>

        {parsed ? (
          <section className="grid gap-3 rounded-lg border p-3" aria-label={t("core.voice.review")} data-testid="voice-review">
            <p className="text-caption text-muted-foreground">{t("core.voice.banner")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {field(
                t("core.voice.kind"),
                parsed.kind,
                <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as VoiceKind | "")} data-testid="voice-kind">
                  <option value="" />
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`core.voice.kind_${k}`)}
                    </option>
                  ))}
                </NativeSelect>,
              )}
              {field(
                t("core.voice.amount"),
                parsed.amount,
                <div className="flex gap-2">
                  <Input
                    value={amount}
                    dir="ltr"
                    inputMode="decimal"
                    aria-invalid={(!amountOk && touched.amount) || undefined}
                    className={ring(parsed.amount)}
                    data-testid="voice-amount"
                    onFocus={() => setTouched((s) => ({ ...s, amount: true }))}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setTouched((s) => ({ ...s, amount: true }));
                    }}
                  />
                  <NativeSelect value={unit} onChange={(e) => setUnit(e.target.value)} data-testid="voice-unit" aria-label={t("core.voice.unit")}>
                    {units.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </NativeSelect>
                </div>,
              )}
              {foreign
                ? field(
                    t("core.voice.rate", { unit: base }),
                    parsed.rate,
                    <Input value={rate} dir="ltr" inputMode="decimal" className={ring(parsed.rate)} data-testid="voice-rate" onChange={(e) => setRate(e.target.value)} />,
                  )
                : null}
              {field(
                t("core.voice.date"),
                parsed.date,
                <Input
                  type="date"
                  value={date}
                  dir="ltr"
                  aria-invalid={(!dateOk && touched.date) || undefined}
                  className={ring(parsed.date)}
                  data-testid="voice-date"
                  onFocus={() => setTouched((s) => ({ ...s, date: true }))}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setTouched((s) => ({ ...s, date: true }));
                  }}
                />,
              )}
              {field(
                t("core.voice.party"),
                parsed.party,
                <Input value={query} className={ring(parsed.party)} data-testid="voice-party-query" onChange={(e) => setQuery(e.target.value)} />,
              )}
              {field(
                t("core.voice.description"),
                parsed.description,
                <Input value={description} className={ring(parsed.description)} data-testid="voice-description" onChange={(e) => setDescription(e.target.value)} />,
              )}
            </div>

            <div className="grid gap-1" data-testid="voice-candidates">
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
                onClick={() =>
                  onApply({
                    kind: kind as "receipt" | "payment",
                    partyId,
                    date,
                    unit,
                    amountMinor: minor ?? "0",
                    rate: foreign ? rate.trim() : "",
                    description: description.trim(),
                  })
                }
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
