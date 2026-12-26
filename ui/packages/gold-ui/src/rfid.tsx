import type { GoldTag } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  foldText,
  useToast,
} from "@sarbast/ui-kit";
import { Radio, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { findTag } from "./find-tag";
import { useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { TextField } from "./ui";

const MODES = ["check", "link"] as const;
const held = (t: GoldTag) => t.status === "in_stock" || t.status === "consigned_in";

/** RFID readers in keyboard mode type the chip id and press Enter, so a text box is the reader. */
export function Rfid() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="rfid">
        <Radio aria-hidden />
        {t("gold.rfid.title")}
      </Button>
      {open ? <RfidDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function RfidDialog({
  onClose,
  initialMode = "check",
}: {
  onClose: () => void;
  initialMode?: "check" | "link";
}) {
  const t = useT();
  const [mode, setMode] = useState<"check" | "link">(initialMode);
  const tags = useGoldQuery("gold.tag.list", {});
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("gold.rfid.title")}</DialogTitle>
          <DialogDescription>{t("gold.rfid.hint")}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          {MODES.map((m) => (
            <Button
              key={m}
              size="sm"
              variant={mode === m ? "default" : "outline"}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              data-testid={`rfid-mode-${m}`}
            >
              {t(`gold.rfid.${m}`)}
            </Button>
          ))}
        </div>
        {mode === "check" ? <TrayCheck tags={tags.data ?? []} /> : <LinkChips tags={tags.data ?? []} />}
      </DialogContent>
    </Dialog>
  );
}

/** Read the tray: what is there, what should be there and is not, and chips nobody knows. */
function TrayCheck({ tags }: { tags: readonly GoldTag[] }) {
  const t = useT();
  const fmt = useFormat();
  const [text, setText] = useState("");
  const [read, setRead] = useState<readonly string[]>([]);
  const stock = tags.filter((x) => held(x) && x.rfid);
  const found = new Map<string, GoldTag>();
  const unknown: string[] = [];
  for (const code of read) {
    const tag = findTag(tags, code);
    if (tag) found.set(tag.id, tag);
    else unknown.push(code);
  }
  const missing = stock.filter((x) => !found.has(x.id));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = foldText(text);
    if (code && !read.includes(code)) setRead([...read, code]);
    setText("");
  };
  const lists = [
    [
      "found",
      [...found.values()].map((x) => ({
        key: x.id,
        code: x.tag,
        name: held(x) ? x.name : `${x.name} (${t(`gold.tags.st.${x.status}`)})`,
      })),
    ],
    ["missing", missing.map((x) => ({ key: x.id, code: x.tag, name: x.name }))],
    ["unknown", unknown.map((c) => ({ key: c, code: c, name: "" }))],
  ] as const;
  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit}>
        <TextField
          example={t("gold.example.code")}
          label={t("gold.rfid.chip")}
          value={text}
          onChange={setText}
          dir="ltr"
          autoFocus
          testId="rfid-read"
        />
      </form>
      <div className="flex max-h-72 flex-col gap-3 overflow-auto" aria-live="polite">
        {lists.map(([name, rows]) => (
          <section key={name} data-testid={`rfid-${name}`}>
            <h3 className={`text-small font-bold ${name !== "found" && rows.length ? "text-loss" : ""}`}>
              {t(`gold.rfid.${name}`)}: {fmt.number(String(rows.length))}
            </h3>
            <ul className="text-small">
              {rows.map((r) => (
                <li key={r.key} className="flex gap-2">
                  <bdi dir="ltr" className="font-mono">
                    {r.code}
                  </bdi>
                  <span className="truncate">{r.name}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Button variant="ghost" size="sm" className="self-end" onClick={() => setRead([])} disabled={read.length === 0}>
        <Trash2 aria-hidden />
        {t("gold.rfid.clear")}
      </Button>
    </div>
  );
}

/** Scan the label of a piece, then its chip; repeat for the next piece. */
function LinkChips({ tags }: { tags: readonly GoldTag[] }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useGoldMutation("gold.tag.set_rfid");
  const [text, setText] = useState("");
  const [pieceId, setPieceId] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const piece = tags.find((x) => x.id === pieceId);

  const link = (rfid: string) => {
    if (!piece) return;
    save.mutate(
      { id: piece.id, rfid },
      {
        onSuccess: () => {
          toast.add({
            title: t(rfid ? "gold.rfid.linked" : "gold.rfid.unlinked", { tag: piece.tag }),
            type: "success",
          });
          setPieceId(null);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const code = foldText(text);
    if (!code || save.isPending) return;
    setText("");
    if (piece) return link(code);
    const next = findTag(tags.filter(held), code);
    setPieceId(next?.id ?? null);
    setUnknown(!next);
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={submit}>
        <TextField
          example={t("gold.example.code")}
          label={t(piece ? "gold.rfid.chip" : "gold.rfid.piece")}
          value={text}
          onChange={setText}
          error={unknown ? t("gold.counter.not_found") : null}
          dir="ltr"
          autoFocus
          testId="rfid-link"
        />
      </form>
      {piece ? (
        <div className="flex items-center justify-between gap-2 text-small" data-testid="rfid-piece">
          <span>
            <bdi dir="ltr" className="font-mono">
              {piece.tag}
            </bdi>{" "}
            {piece.name} · {g.grams(piece.weight)}
            {piece.rfid ? (
              <>
                {" · "}
                <bdi dir="ltr" className="font-mono">
                  {piece.rfid}
                </bdi>
              </>
            ) : null}
          </span>
          {piece.rfid ? (
            <Button variant="ghost" size="sm" onClick={() => link("")} disabled={save.isPending}>
              {t("gold.rfid.unlink")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
