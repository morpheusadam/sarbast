import { useFormat, useT } from "@sarbast/i18n";
import { Card, Checkbox, cn, Input } from "@sarbast/ui-kit";
import { ListChecks, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "sarbast.home.checklist";

interface Item {
  id: string;
  text: string;
  done: boolean;
}

/** Message keys live in src/home/i18n/checklist-clocks.json until the lead merges them into the catalog. */

function load(): Item[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is Item =>
        typeof x === "object" &&
        x !== null &&
        typeof (x as Item).id === "string" &&
        typeof (x as Item).text === "string" &&
        typeof (x as Item).done === "boolean",
    );
  } catch {
    return [];
  }
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const iconButton =
  "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";

function Row({
  item,
  onToggle,
  onSave,
  onDelete,
}: {
  item: Item;
  onToggle: (done: boolean) => void;
  onSave: (text: string) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const editRef = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (editing) editRef.current?.focus();
  }, [editing]);

  function start() {
    setDraft(item.text);
    cancelled.current = false;
    setEditing(true);
  }
  function commit() {
    if (cancelled.current) return;
    const text = draft.trim();
    if (text) onSave(text);
    setEditing(false);
  }

  return (
    <li
      data-testid="checklist-item"
      className="group flex min-h-9 items-center gap-2.5 rounded-lg px-2 py-1 transition-colors hover:bg-accent/60 focus-within:bg-accent/60"
    >
      <Checkbox checked={item.done} onCheckedChange={(v) => onToggle(v === true)} aria-label={item.text} />
      {editing ? (
        <Input
          data-no-ph
          ref={editRef}
          value={draft}
          aria-label={t("core.home.checklist.edit_field")}
          data-testid="checklist-edit-input"
          className="h-8 flex-1"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelled.current = true;
              setEditing(false);
            }
          }}
        />
      ) : (
        <>
          <span
            data-testid="checklist-text"
            className={cn(
              "min-w-0 flex-1 break-words text-body",
              item.done && "text-muted-foreground line-through",
            )}
          >
            {item.text}
          </span>
          <span className="ms-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100">
            <button
              type="button"
              className={iconButton}
              aria-label={t("core.home.checklist.edit")}
              data-testid="checklist-edit"
              onClick={start}
            >
              <Pencil aria-hidden className="size-3.5" />
            </button>
            <button
              type="button"
              className={cn(iconButton, "hover:text-destructive")}
              aria-label={t("core.home.checklist.delete")}
              data-testid="checklist-delete"
              onClick={onDelete}
            >
              <Trash2 aria-hidden className="size-3.5" />
            </button>
          </span>
        </>
      )}
    </li>
  );
}

export function ChecklistWidget() {
  const t = useT();
  const f = useFormat();
  const [items, setItems] = useState<Item[]>(load);
  const [text, setText] = useState("");

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      /* storage full or blocked: the list still works for this session */
    }
  }, [items]);

  function add() {
    const value = text.trim();
    if (!value) return;
    setItems((cur) => [{ id: newId(), text: value, done: false }, ...cur]);
    setText("");
  }

  const done = items.filter((i) => i.done).length;

  return (
    <Card data-testid="widget-checklist" className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-body font-semibold">
          <ListChecks aria-hidden className="size-4 text-muted-foreground" />
          {t("core.home.checklist.title")}
        </h2>
        {items.length > 0 ? (
          <span className="text-small tabular-nums text-muted-foreground">
            {t("core.home.checklist.count", { done: f.number(done), total: f.number(items.length) })}
          </span>
        ) : null}
      </div>
      <Input
        value={text}
        placeholder={t("core.home.checklist.placeholder")}
        aria-label={t("core.home.checklist.input_label")}
        data-testid="checklist-input"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            add();
          }
        }}
      />
      {items.length === 0 ? (
        <p data-testid="checklist-empty" className="py-3 text-center text-small text-muted-foreground">
          {t("core.home.checklist.empty")}
        </p>
      ) : (
        <ul className="-mx-1 flex max-h-64 flex-col gap-0.5 overflow-y-auto px-1">
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              onToggle={(d) => setItems((cur) => cur.map((x) => (x.id === item.id ? { ...x, done: d } : x)))}
              onSave={(v) => setItems((cur) => cur.map((x) => (x.id === item.id ? { ...x, text: v } : x)))}
              onDelete={() => setItems((cur) => cur.filter((x) => x.id !== item.id))}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}
