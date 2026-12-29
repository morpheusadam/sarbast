import {
  type ChangeEvent,
  type ComponentProps,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Input } from "../ui/input";
import { cn } from "../../lib/utils";
import { recentValues, recordValue } from "../../lib/field-history";
import {
  groupInteger,
  liveNumber,
  normalizePersianText,
  parseNumber,
  type NumberParseOptions,
} from "../../lib/input-parse";
import { fastOptionsFor, type SheetKind, useSheetPrefs } from "../../lib/sheet-prefs";
import { matchesText } from "../../lib/text";
import { useKitLabels } from "./labels";

type BaseProps = Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  /** R1 example hint, shown as the placeholder while the example-hints setting is on. */
  example?: string;
};

/** Move focus to the next field of the same form; false when this was the last one. */
export function focusNextField(from: HTMLElement): boolean {
  const scope = from.closest("form") ?? document;
  const all = Array.from(
    scope.querySelectorAll<HTMLElement>(
      "input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])",
    ),
  ).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null && !el.hasAttribute("readonly"));
  const i = all.indexOf(from);
  const next = i >= 0 ? all[i + 1] : undefined;
  if (!next) return false;
  next.focus();
  if (next instanceof HTMLInputElement) next.select();
  return true;
}

const NUMBER_CHARS = /^[\d,.٬٫/۰-۹٠-٩\s-]*$/;

/**
 * Number field: accepts Persian/Arabic digits and separators, groups thousands
 * live, `10/2` style decimals, brackets for negatives where `signed`. The value
 * is always a plain ASCII string ("-1234.5"). Plain typing is never reinterpreted.
 */
export function NumberInput({
  value,
  onValueChange: emitValue,
  signed,
  percent,
  fieldUnit,
  decimalMark = ".",
  group = true,
  spreadsheet,
  settle,
  className,
  onKeyDown,
  onFocus,
  onBlur,
  ref: outerRef,
  ...rest
}: BaseProps &
  Omit<NumberParseOptions, "fast"> & {
    /** Where the Settings "Spreadsheet-style input" group applies: money gets `*`, k/m/b, 1e3 and formulas, number only formulas. */
    spreadsheet?: SheetKind;
    /** Spreadsheet-only: turns the typed text into the stored plain value (e.g. an ayar "18k" into 750), or null to use the normal reading. */
    settle?: (text: string) => string | null;
    value: string;
    onValueChange: (plain: string) => void;
    /** Group thousands while typing (default true). */
    group?: boolean;
  }) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const startValue = useRef(value);
  const lastEmitted = useRef(value);
  const onValueChange = (v: string) => {
    lastEmitted.current = v;
    emitValue(v);
  };
  const undo = useRef<string[]>([]);
  const [rejected, setRejected] = useState(false);
  // a value set from outside (a reset, a copy) must not be hidden behind a stale draft, rejected or not
  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setDraft(null);
    setRejected(false);
  }, [value]);
  const labels = useKitLabels();
  const caret = useRef<number | null>(null);
  const sheet = useSheetPrefs();
  const fast = fastOptionsFor(sheet, spreadsheet);
  const opts: NumberParseOptions = {
    signed,
    percent: percent || (sheet.on && spreadsheet === "percent"),
    decimalMark,
    fast,
    fieldUnit,
  };
  const settleText = (text: string): string | null => (sheet.on && settle && text.trim() !== "" ? settle(text) : null);
  const grouping = group && decimalMark === ".";
  const shown = draft ?? (grouping ? groupInteger(value) : value);
  const settled = draft !== null ? settleText(draft) : null;
  const parsed =
    draft !== null
      ? settled !== null
        ? { ok: true as const, value: settled, unit: undefined }
        : parseNumber(draft, opts)
      : null;

  useLayoutEffect(() => {
    if (caret.current !== null && ref.current) {
      ref.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  });

  // A form that empties its fields after saving a row starts them afresh: Escape must not bring the
  // saved row's number back (the field may have been focused before the emptying was drawn).
  const typed = useRef(value);
  useLayoutEffect(() => {
    if (value === "" && typed.current !== "") {
      startValue.current = "";
      undo.current = [];
    }
    typed.current = value;
  }, [value]);

  const push = (next: string) => {
    if (next === value) return;
    typed.current = next;
    undo.current.push(value);
    if (undo.current.length > 50) undo.current.shift();
    onValueChange(next);
  };
  const commitDraft = () => {
    const custom = settleText(draft ?? value);
    if (custom === null && draft !== null && draft.trim() !== "" && !parseNumber(draft, opts).ok) {
      // keep the typed text and say why it was not taken (the stored value is already empty)
      setRejected(true);
      return;
    }
    if (draft !== null) setDraft(null);
    if (custom !== null) {
      push(decimalMark === "," ? custom.replace(".", ",") : custom);
      return;
    }
    if (draft === null) {
      // leave no half-typed "5." / ".5" / "-" behind: the parents read plain decimals
      if (decimalMark === "." && /^-?\.?\d*\.?$/.test(value) && /[.-]/.test(value)) {
        const r = parseNumber(value, opts);
        push(r.ok ? r.value : "");
      }
      return;
    }
    const r = parseNumber(draft, opts);
    if (r.ok) push(decimalMark === "," ? r.value.replace(".", ",") : r.value);
  };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    let raw = e.target.value;
    let pos = e.target.selectionStart ?? raw.length;
    if (fast?.zeros && raw.includes("*") && !raw.trimStart().startsWith("=")) {
      // `*` is the 000 key: 5* -> 5000
      pos += 2 * (raw.slice(0, pos).match(/\*/g)?.length ?? 0);
      raw = raw.replace(/\*/g, "000");
    }
    // Text that cannot be read as one number ("-500" in an unsigned field,
    // "1.234,56", "1.2.3", "5k") is never cleaned up silently: it stays as typed, the stored
    // value becomes empty (so nothing stale is saved) and the field shows the error on leave.
    const unreadable = /[^\s,.٫٬/-]/.test(raw) && settleText(raw) === null && !parseNumber(raw, opts).ok;
    if ((!NUMBER_CHARS.test(raw) && !(signed && raw.startsWith("-"))) || unreadable) {
      // brackets, unit words, %: keep what was typed until the field is left
      setRejected(false);
      setDraft(raw);
      if (unreadable) push("");
      return;
    }
    const significant = (t: string) => t.replace(/[,٬\s]/g, "").length;
    const before = significant(raw.slice(0, pos));
    const live = liveNumber(raw, opts);
    const next = grouping ? live.shown : live.plain;
    let seen = 0;
    let at = next.length;
    if (before === 0) at = 0;
    else
      for (let i = 0; i < next.length; i++) {
        if (!/[,\s]/.test(next[i] ?? "")) seen++;
        if (seen === before) {
          at = i + 1;
          break;
        }
      }
    caret.current = at;
    setRejected(false);
    setDraft(null);
    push(live.plain);
  };

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter") {
      commitDraft();
      if (!e.ctrlKey && !e.metaKey && e.currentTarget && focusNextField(e.currentTarget)) e.preventDefault();
    } else if (e.key === "Escape") {
      if (draft !== null || value !== startValue.current) {
        e.preventDefault();
        e.stopPropagation();
        setRejected(false);
        setDraft(null);
        undo.current = [];
        onValueChange(startValue.current);
      }
    } else if (e.key === "F2") {
      e.preventDefault();
      e.stopPropagation();
      const n = e.currentTarget.value.length;
      e.currentTarget.setSelectionRange(n, n);
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && undo.current.length) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      onValueChange(undo.current.pop() ?? "");
    }
  };

  return (
    <div className="relative w-full min-w-0">
      <Input
        {...rest}
        ref={(node) => {
          ref.current = node;
          if (typeof outerRef === "function") outerRef(node);
          else if (outerRef) outerRef.current = node;
        }}
        type="text"
        inputMode={rest.inputMode ?? "decimal"}
        dir={rest.dir ?? "ltr"}
        autoComplete="off"
        aria-invalid={rest["aria-invalid"] ?? (rejected && draft !== null ? true : undefined)}
        // FLOW-4.5: every number field reads the same: right-aligned tabular digits.
        className={cn("text-end tabular-nums", className)}
        value={shown}
        onChange={onChange}
        onFocus={(e) => {
          startValue.current = value;
          undo.current = [];
          e.target.select();
          onFocus?.(e);
        }}
        onBlur={(e) => {
          commitDraft();
          onBlur?.(e);
        }}
        onKeyDown={keyDown}
      />
      {rejected && draft !== null ? (
        <span
          className="pointer-events-none absolute start-0 top-full z-10 mt-0.5 whitespace-nowrap rounded bg-popover px-1.5 py-0.5 text-xs text-destructive shadow"
          data-testid="number-error"
          role="alert"
        >
          {rest["aria-label"] ? `${rest["aria-label"]}: ` : ""}
          {labels.numberInvalid}
        </span>
      ) : null}
      {parsed?.ok && parsed.value !== "" ? (
        <span
          className="pointer-events-none absolute start-0 top-full z-10 mt-0.5 whitespace-nowrap rounded bg-popover px-1 text-xs text-muted-foreground shadow-sm"
          data-testid="number-preview"
          dir="ltr"
        >
          = {decimalMark === "," ? parsed.value.replace(".", ",") : groupInteger(parsed.value)}
          {parsed.unit ? ` (${parsed.unit})` : ""}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Text field with a column AutoComplete: names offered by the caller plus this
 * device's recent values. Alt+Down (or Down on an empty field) or the arrow
 * button opens the list of at most 8 rows. Free text stays allowed.
 */
export function SuggestInput({
  value,
  onValueChange,
  suggestions = [],
  history,
  className,
  onKeyDown,
  onFocus,
  onBlur,
  ...rest
}: BaseProps & {
  value: string;
  onValueChange: (value: string) => void;
  suggestions?: readonly string[];
  /** Key for this device's recent values; leave out to keep none. */
  history?: string;
}) {
  const labels = useKitLabels();
  const ref = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [box, setBox] = useState<{ left: number; top?: number; bottom?: number; width: number; dir: string } | null>(
    null,
  );
  const startValue = useRef(value);

  const pool = history
    ? [...suggestions, ...recentValues(history).filter((r) => !suggestions.includes(r))]
    : [...suggestions];
  const needle = value.trim();
  const rows = pool.filter((s) => s !== value && (needle === "" || matchesText(s, needle))).slice(0, 8);

  const place = useCallback(() => {
    const node = ref.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const dir = getComputedStyle(node).direction;
    const width = Math.min(Math.max(rect.width, 220), window.innerWidth - 16);
    const start = dir === "rtl" ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(start, window.innerWidth - width - 8));
    const below = window.innerHeight - rect.bottom;
    setBox(
      below < 260 && rect.top > below
        ? { left, bottom: window.innerHeight - rect.top + 4, width, dir }
        : { left, top: rect.bottom + 4, width, dir },
    );
  }, []);
  useEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);

  const accept = (v: string) => {
    onValueChange(v);
    setOpen(false);
    setActive(-1);
    if (history) recordValue(history, v);
  };
  const remember = () => {
    if (history && value.trim()) recordValue(history, value);
  };

  const keyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if ((e.altKey && e.key === "ArrowDown") || (e.key === "ArrowDown" && !open && value === "" && rows.length)) {
      e.preventDefault();
      setOpen(true);
      setActive(0);
    } else if (open && e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, rows.length - 1));
    } else if (open && e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (open && (e.key === "Enter" || e.key === "Tab") && active >= 0 && rows[active] !== undefined) {
      e.preventDefault();
      accept(rows[active]!);
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (value !== startValue.current) {
        e.preventDefault();
        e.stopPropagation();
        onValueChange(startValue.current);
      }
    } else if (e.key === "Enter") {
      remember();
      // Ctrl+Enter belongs to the form: it saves from any field
      if (!e.ctrlKey && !e.metaKey && focusNextField(e.currentTarget)) e.preventDefault();
    } else if (e.key === "F2") {
      e.preventDefault();
      e.stopPropagation();
      const n = e.currentTarget.value.length;
      e.currentTarget.setSelectionRange(n, n);
    }
  };

  return (
    <div className="relative flex w-full min-w-0 items-center">
      <Input
        {...rest}
        ref={ref}
        type="text"
        autoComplete="off"
        className={cn("pe-7", className)}
        value={value}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        onChange={(e) => {
          onValueChange(normalizePersianText(e.target.value));
          if (open) setActive(-1);
        }}
        onFocus={(e) => {
          startValue.current = value;
          e.target.select();
          onFocus?.(e);
        }}
        onBlur={(e) => {
          remember();
          setOpen(false);
          onBlur?.(e);
        }}
        onKeyDown={keyDown}
      />
      {pool.length ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={labels.suggestOpen}
          title={labels.suggestOpen}
          className="absolute end-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted"
          onMouseDown={(e) => {
            e.preventDefault();
            ref.current?.focus();
            setOpen((o) => !o);
            setActive(-1);
          }}
        >
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
            <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
      ) : null}
      {open && box && rows.length
        ? createPortal(
            <div
              id={listId}
              role="listbox"
              dir={box.dir}
              style={{ left: box.left, top: box.top, bottom: box.bottom, width: box.width }}
              className="pointer-events-auto fixed z-50 flex max-h-64 flex-col overflow-y-auto rounded-lg border bg-popover py-1 text-small text-popover-foreground shadow-md"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {rows.map((s, i) => (
                <div
                  key={s}
                  role="option"
                  aria-selected={i === active}
                  className={cn(
                    "cursor-pointer truncate px-2.5 py-1",
                    i === active && "bg-accent text-accent-foreground",
                  )}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => accept(s)}
                >
                  {s}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
