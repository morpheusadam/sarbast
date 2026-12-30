import { type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { KEYS, matchKey } from "../../lib/keys";
import { foldText, matchesText, matchRank } from "../../lib/text";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";

export interface LookupOption {
  id: string;
  /** Shown in the box once chosen. */
  label: string;
  /** Extra text matched while typing (code, phone, barcode). */
  search?: string;
  /** Whole values that rank first when typed exactly. */
  exact?: readonly string[];
  /** One cell per column. */
  cells: readonly ReactNode[];
}

export interface LookupColumn {
  label: string;
  end?: boolean;
}

const LIMIT = 50;
/** A remote list shows at most this many rows. */
const REMOTE_ROWS = 10;

function filterOptions(options: readonly LookupOption[], query: string): readonly LookupOption[] {
  if (!query) return options.slice(0, LIMIT);
  const folded = foldText(query);
  const isExact = (o: LookupOption) => (o.exact ?? []).some((v) => foldText(v) === folded);
  return options
    .filter((o) => matchesText(`${o.label} ${o.search ?? ""}`, query))
    .sort((a, b) => Number(isExact(b)) - Number(isExact(a)) || matchRank(a.label, query) - matchRank(b.label, query))
    .slice(0, LIMIT);
}

/**
 * A combobox for data entry: type any words, a code or a barcode, pick with the
 * arrows and Enter, and carry on to the next field. The list shows several
 * columns and is drawn above everything, so a scrolling grid cannot clip it.
 */
export function Lookup({
  options,
  columns,
  value,
  onSelect,
  onNext,
  label,
  placeholder,
  empty,
  invalid,
  autoFocus,
  className,
  testId,
  id,
  ref,
  action,
  remote,
  onQueryChange,
  hint,
  busy,
  firstMatch,
}: {
  options: readonly LookupOption[];
  columns: readonly LookupColumn[];
  value: string;
  onSelect: (id: string) => void;
  /** Enter on a chosen value: move to the next field. */
  onNext?: () => void;
  label: string;
  placeholder?: string;
  /** Text shown when nothing matches. */
  empty: string;
  invalid?: boolean;
  autoFocus?: boolean;
  className?: string;
  testId?: string;
  id?: string;
  ref?: Ref<HTMLInputElement>;
  /** An extra command under the list, such as "New item" (also Alt+N). */
  action?: { label: string; onRun: (query: string) => void };
  /** The options come from a search the caller runs: they are shown as given, in their order, without local filtering. */
  remote?: boolean;
  /** Called with the text on every change, and with "" when the list opens. */
  onQueryChange?: (query: string) => void;
  /** A quiet line under the list (for example "Type 2 letters"); it replaces the empty text while set. */
  hint?: ReactNode;
  /** A remote search is still on its way: an Enter pressed now waits for the first row. */
  busy?: boolean;
  /** The first row of a remote list that answers the typed text; rows that are always shown do not count. */
  firstMatch?: string;
}) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const waiting = useRef(false);
  const [box, setBox] = useState<{ left: number; top?: number; bottom?: number; width: number; dir: string }>();

  const selected = options.find((o) => o.id === value);
  const rows = open ? (remote ? options.slice(0, REMOTE_ROWS) : filterOptions(options, query ?? "")) : [];
  const template = `minmax(0,2fr) repeat(${Math.max(columns.length - 1, 0)}, minmax(0,1fr))`;

  const setRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  const place = useCallback(() => {
    const node = inputRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const dir = getComputedStyle(node.parentElement ?? node).direction;
    const width = Math.min(Math.max(rect.width, 448), window.innerWidth - 16);
    const start = dir === "rtl" ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(start, window.innerWidth - width - 8));
    const below = window.innerHeight - rect.bottom;
    setBox(
      below < 300 && rect.top > below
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

  const close = () => {
    setOpen(false);
    setQuery(null);
    setActive(0);
  };
  const choose = (option: LookupOption) => {
    waiting.current = false;
    onSelect(option.id);
    close();
  };
  // Enter pressed before the answer came: take the first match as soon as it is there, and nothing
  // at all when the search finds nobody.
  // only the end of the search for the typed text matters
  useEffect(() => {
    if (!waiting.current || busy || firstMatch === undefined) {
      // the search is over and found nobody: that Enter is spent
      if (!busy) waiting.current = false;
      return;
    }
    waiting.current = false;
    onSelect(firstMatch);
    setOpen(false);
    setQuery(null);
    setActive(0);
    // the cursor may have moved on already: then the pick is all that is left to do
    if (document.activeElement === inputRef.current) onNext?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstMatch, busy]);
  const runAction = () => {
    waiting.current = false;
    action?.onRun(query ?? "");
    close();
  };
  const show = () => {
    // the list starts over with another text: an Enter still waiting must not take from it
    waiting.current = false;
    setActive(
      remote
        ? 0
        : Math.max(
            0,
            filterOptions(options, "").findIndex((o) => o.id === value),
          ),
    );
    setOpen(true);
    onQueryChange?.("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (action && matchKey(event, "newRecord")) {
      event.preventDefault();
      event.stopPropagation();
      runAction();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(0, Math.min(rows.length - 1, active + step));
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      // while a remote search runs, the rows on screen still answer the text before this one
      const option = remote && busy ? undefined : rows[active];
      if (open && option) {
        choose(option);
        onNext?.();
      } else if (open && remote && busy) {
        waiting.current = true;
      } else if (!open && value) onNext?.();
      else show();
    } else if (event.key === "Escape" && open) {
      waiting.current = false;
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      const option = remote && busy ? undefined : rows[active];
      if (query && option) choose(option);
    }
  };

  return (
    <>
      <Input
        ref={setRefs}
        id={id}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        aria-invalid={invalid ? true : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        dir="auto"
        placeholder={placeholder}
        className={className}
        data-testid={testId}
        value={query ?? selected?.label ?? ""}
        onFocus={(e) => e.target.select()}
        onClick={() => (open ? undefined : show())}
        onChange={(e) => {
          waiting.current = false;
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
          onQueryChange?.(e.target.value);
        }}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {open && box
        ? createPortal(
            <div
              dir={box.dir}
              style={{ left: box.left, top: box.top, bottom: box.bottom, width: box.width }}
              className="pointer-events-auto fixed z-50 flex max-h-72 flex-col overflow-hidden rounded-lg border bg-popover text-small text-popover-foreground shadow-md"
              // keep the focus in the input while the list is clicked or scrolled; inside a dialog the
              // list sits outside it, so a press must not count as an outside press that closes it
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div
                aria-hidden
                className="grid gap-2 border-b px-2.5 py-1 text-caption text-muted-foreground"
                style={{ gridTemplateColumns: template }}
              >
                {columns.map((c) => (
                  <span key={c.label} className={cn("truncate", c.end && "text-end")}>
                    {c.label}
                  </span>
                ))}
              </div>
              <div id={listId} role="listbox" aria-label={label} className="overflow-y-auto">
                {rows.map((option, i) => (
                  <div
                    key={option.id}
                    id={`${listId}-${i}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === active}
                    className={cn("grid cursor-pointer gap-2 px-2.5 py-1.5", i === active && "bg-muted")}
                    style={{ gridTemplateColumns: template }}
                    onMouseMove={() => setActive(i)}
                    onClick={() => {
                      choose(option);
                      onNext?.();
                    }}
                  >
                    {columns.map((c, n) => (
                      <span key={c.label} className={cn("truncate", c.end && "text-end")}>
                        {option.cells[n]}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
              {hint ? (
                <p className="px-2.5 py-1.5 text-caption text-muted-foreground">{hint}</p>
              ) : rows.length === 0 ? (
                <p className="px-2.5 py-2 text-muted-foreground">{empty}</p>
              ) : null}
              {action ? (
                <button
                  type="button"
                  tabIndex={-1}
                  className="flex min-h-9 items-center justify-between gap-2 border-t px-2.5 py-1.5 text-start font-medium text-primary hover:bg-muted"
                  onClick={runAction}
                >
                  <span>{action.label}</span>
                  <kbd dir="ltr" className="text-caption text-muted-foreground">
                    {KEYS.newRecord.label}
                  </kbd>
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
