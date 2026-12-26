import type { GoldTag, TagCountResult } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, foldText, localToday, useToast } from "@sarbast/ui-kit";
import { useCodeScan } from "@sotun/kit/react";
import { ArrowLeftRight, Camera, ClipboardCheck, X } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { findTag } from "./find-tag";
import { useGoldErrorText, useGoldMutation, useGoldQuery, useListNames } from "./lib";
import { TAG_SEARCH_BY, type TagSearchBy, findTagBy } from "./tag-search";
import { FormDialog, LookupField, TextField } from "./ui";
import { PickField } from "./pick-field";

/** A value the user cannot type, shown under its caption. */
function Shown({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-caption text-muted-foreground">{label}</span>
      <span className="text-small font-medium" data-testid={testId}>
        {value || "-"}
      </span>
    </div>
  );
}

/** Codes read one after another by a barcode or chip reader (or typed). */
function ScanList({
  tags,
  codes,
  onChange,
}: {
  tags: readonly GoldTag[];
  codes: readonly string[];
  onChange: (next: readonly string[]) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const [text, setText] = useState("");
  const [by, setBy] = useState<TagSearchBy>("tag");
  const [missed, setMissed] = useState(false);
  const [selected, setSelected] = useState("");
  const addCode = useCallback(
    (raw: string) => {
      const typed = foldText(raw);
      if (!typed) return;
      // a lookup by sale code, base code or chip adds the piece's own work id
      const hit = by === "tag" ? undefined : findTagBy(tags, typed, by);
      if (by !== "tag" && !hit) {
        setMissed(true);
        return;
      }
      setMissed(false);
      const code = hit ? foldText(hit.tag) : typed;
      const tag = findTag(tags, code);
      if (codes.some((c) => c === code || (tag && findTag(tags, c)?.id === tag.id))) return;
      onChange([...codes, code]);
    },
    [tags, codes, onChange, by],
  );
  const add = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    addCode(text);
    setText("");
  };
  const [camera, setCamera] = useState(false);
  const { attach, failed, supported } = useCodeScan(camera, addCode);
  return (
    <div className="flex flex-col gap-2">
      <LookupField
        label={t("gold.ptags.doc.search_by")}
        value={by}
        onChange={(v) => {
          setBy(v as TagSearchBy);
          setMissed(false);
        }}
        options={TAG_SEARCH_BY.map((k) => ({ value: k, label: t(`gold.ptags.doc.by.${k}`) }))}
        testId="tagdoc-by"
      />
      {/* Enter adds the scanned code and must not send the form around it */}
      <div onKeyDown={(e) => e.key === "Enter" && add(e)}>
        <TextField
          example={t("gold.example.count")}
          label={t("gold.tagdoc.scan")}
          value={text}
          onChange={setText}
          dir="ltr"
          autoFocus
          testId="tagdoc-scan"
        />
      </div>
      {missed ? (
        <p className="text-small text-loss" data-testid="tagdoc-missed">
          {t("gold.ptags.doc.not_found")}
        </p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!supported}
        onClick={() => setCamera((c) => !c)}
        data-testid="tagdoc-camera"
      >
        <Camera aria-hidden />
        {camera ? t("kit.scan_camera_off") : t("kit.scan_camera")}
      </Button>
      {!supported ? <p className="text-small text-muted-foreground">{t("kit.scan_unsupported")}</p> : null}
      {camera && failed ? <p className="text-small text-loss">{t("kit.camera_failed")}</p> : null}
      {camera && supported && !failed ? (
        <video ref={attach} autoPlay muted playsInline className="aspect-video w-full rounded-md bg-black" />
      ) : null}
      <p className="text-small font-bold" data-testid="tagdoc-count">
        {t("gold.tagdoc.scanned")}: {fmt.number(String(codes.length))}
      </p>
      <ul className="flex max-h-48 flex-col gap-1 overflow-auto text-small">
        {codes.map((c) => {
          const tag = findTag(tags, c);
          return (
            <li key={c} className={`flex items-center gap-2 rounded px-1 ${selected === c ? "bg-muted" : ""}`}>
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-start"
                aria-pressed={selected === c}
                onClick={() => setSelected(selected === c ? "" : c)}
                data-testid="tagdoc-row"
              >
                <bdi dir="ltr" className="font-mono">
                  {tag?.tag ?? c}
                </bdi>
                <span className={`flex-1 truncate ${tag ? "" : "text-loss"}`}>
                  {tag ? tag.name : t("gold.counter.not_found")}
                </span>
              </button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(codes.filter((x) => x !== c))}
                aria-label={`${t("gold.tagdoc.remove")} ${c}`}
              >
                <X aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        disabled={!selected}
        onClick={() => {
          onChange(codes.filter((x) => x !== selected));
          setSelected("");
        }}
        data-testid="tagdoc-remove-selected"
      >
        {t("gold.ptags.doc.remove_selected")}
      </Button>
    </div>
  );
}

/** The latest movements or counts. */
function History({ kind }: { kind: "move" | "count" }) {
  const t = useT();
  const fmt = useFormat();
  const docs = useGoldQuery("gold.tag.docs", { kind });
  if (!docs.data?.length) return null;
  return (
    <section data-testid="tagdoc-history">
      <h3 className="text-small font-bold">{t("gold.tagdoc.history")}</h3>
      <ul className="max-h-32 overflow-auto text-caption text-muted-foreground">
        {docs.data.map((d) => (
          <li key={d.id} className="flex flex-wrap gap-2">
            <bdi dir="ltr">{d.number}</bdi>
            <span>{fmt.date(d.date)}</span>
            <span>{[d.place, d.person].filter(Boolean).join(" · ")}</span>
            <span>
              {t("gold.tagdoc.pieces")}: {fmt.number(String(d.pieces))}
            </span>
            {kind === "count" ? (
              <span>
                {t("gold.rfid.missing")}: {fmt.number(String(d.missing))}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Move pieces to another showcase, or hand them to a person. */
export function MoveDialog({ tags, onClose }: { tags: readonly GoldTag[]; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const showcases = useListNames("showcase");
  const move = useGoldMutation("gold.tag.move");
  const [codes, setCodes] = useState<readonly string[]>([]);
  const [to, setTo] = useState("");
  const [person, setPerson] = useState("");
  const [note, setNote] = useState("");
  const picked = codes.map((c) => findTag(tags, c)).filter((x): x is GoldTag => !!x);
  const ready = picked.length > 0 && picked.length === codes.length && !!(to.trim() || person.trim());
  const fmt = useFormat();
  const today = localToday();
  const from = [...new Set(picked.map((x) => x.showcase).filter((v): v is string => !!v))].join("، ");
  const submit = () => {
    if (!ready) return;
    move.mutate(
      { tag_ids: picked.map((x) => x.id), to: to.trim(), person: person.trim(), note: note.trim() },
      {
        onSuccess: (r) => {
          toast.add({ title: t("gold.tagdoc.moved", { number: r.number }), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.tagdoc.move")}
      submitLabel={t("gold.tagdoc.move")}
      pending={move.isPending}
      onSubmit={submit}
      testId="tag-move"
    >
      <fieldset className="grid grid-cols-2 gap-3 rounded-lg border p-3" data-testid="tagdoc-general">
        <legend className="px-1 text-caption text-muted-foreground">{t("gold.ptags.doc.general")}</legend>
        <Shown label={t("gold.ptags.doc.date")} value={fmt.date(today)} testId="tagdoc-date" />
        <TextField
          label={t("gold.tagdoc.note")}
          value={note}
          onChange={setNote}
          example={t("gold.example.note")}
          autoFocus
        />
      </fieldset>
      <fieldset className="grid grid-cols-2 gap-3 rounded-lg border p-3" data-testid="tagdoc-section">
        <legend className="px-1 text-caption text-muted-foreground">{t("gold.ptags.doc.section")}</legend>
        <Shown label={t("gold.ptags.doc.from")} value={from} testId="tagdoc-from" />
        <TextField
          example={t("gold.example.code")}
          label={t("gold.tagdoc.to")}
          value={to}
          onChange={setTo}
          suggestions={showcases}
          testId="tagdoc-to"
        />
        <TextField
          example={t("gold.example.name")}
          label={t("gold.tagdoc.person")}
          value={person}
          onChange={setPerson}
          testId="tagdoc-person"
        />
      </fieldset>
      <fieldset className="rounded-lg border p-3">
        <legend className="px-1 text-caption text-muted-foreground">{t("gold.ptags.doc.details")}</legend>
        <ScanList tags={tags} codes={codes} onChange={setCodes} />
      </fieldset>
      <History kind="move" />
    </FormDialog>
  );
}

/** Count what is really in a showcase (or the shop) against what the books hold there. */
export function CountDialog({ tags, onClose }: { tags: readonly GoldTag[]; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const count = useGoldMutation("gold.tag.count");
  const [codes, setCodes] = useState<readonly string[]>([]);
  const [showcase, setShowcase] = useState("");
  const [result, setResult] = useState<TagCountResult | null>(null);
  const showcases = [...new Set(tags.map((x) => x.showcase).filter((v): v is string => !!v))];
  const submit = () => {
    if (codes.length === 0) return;
    count.mutate(
      { codes: [...codes], showcase },
      {
        onSuccess: setResult,
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const lists = result
    ? ([
        ["missing", result.missing],
        ["unknown", result.extra],
      ] as const)
    : [];
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gold.tagdoc.count")}
      submitLabel={t("gold.tagdoc.finish")}
      pending={count.isPending}
      onSubmit={submit}
      testId="tag-count"
    >
      <PickField
        label={t("gold.tags.showcase")}
        value={showcase}
        onChange={(v) => {
          setShowcase(v);
          setResult(null);
        }}
        options={[{ value: "", label: t("gold.tagdoc.all") }, ...showcases.map((v) => ({ value: v, label: v }))]}
        testId="tagdoc-showcase"
        autoFocus
      />
      <ScanList
        tags={tags}
        codes={codes}
        onChange={(next) => {
          setCodes(next);
          setResult(null);
        }}
      />
      {result ? (
        <div className="flex max-h-60 flex-col gap-2 overflow-auto" aria-live="polite" data-testid="tagdoc-result">
          <p className="text-small font-bold">
            <bdi dir="ltr">{result.number}</bdi> · {t("gold.rfid.found")}: {fmt.number(String(result.found))} /{" "}
            {fmt.number(String(result.expected))}
          </p>
          {lists.map(([name, rows]) => (
            <section key={name} data-testid={`tagdoc-${name}`}>
              <h3 className={`text-small font-bold ${rows.length ? "text-loss" : ""}`}>
                {t(name === "missing" ? "gold.rfid.missing" : "gold.tagdoc.extra")}: {fmt.number(String(rows.length))}
              </h3>
              <ul className="text-small">
                {rows.map((r) => (
                  <li key={r.tag} className="flex gap-2">
                    <bdi dir="ltr" className="font-mono">
                      {r.tag}
                    </bdi>
                    <span className="truncate">{r.name}</span>
                    <span className="text-muted-foreground">
                      {r.status === "unknown" ? t("gold.counter.not_found") : r.showcase}
                      {r.status === "unknown" || r.status === "in_stock" ? "" : ` ${t(`gold.tags.st.${r.status}`)}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
      <History kind="count" />
    </FormDialog>
  );
}

/** The two toolbar buttons of the tag screen. */
export function TagDocs({ tags }: { tags: readonly GoldTag[] }) {
  const t = useT();
  const [open, setOpen] = useState<"move" | "count" | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen("move")} data-testid="tags-move">
        <ArrowLeftRight aria-hidden />
        {t("gold.tagdoc.move")}
      </Button>
      <Button variant="outline" size="sm" onClick={() => setOpen("count")} data-testid="tags-count">
        <ClipboardCheck aria-hidden />
        {t("gold.tagdoc.count")}
      </Button>
      {open === "move" ? <MoveDialog tags={tags} onClose={close} /> : null}
      {open === "count" ? <CountDialog tags={tags} onClose={close} /> : null}
    </>
  );
}
