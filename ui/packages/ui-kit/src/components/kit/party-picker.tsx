import { type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from "react";
import { IDLE, minCharsFor, type RunnerState, SearchRunner, usePartyTiers } from "../../lib/party-search";
import { Lookup, type LookupOption } from "./lookup";

/** What a picker row needs from a person. */
export interface PartyPickerHit {
  id: string;
  code: string;
  name: string;
  phone: string;
}
/** The two server calls the picker makes; the caller binds them to the app client. */
export interface PartyPickerApi<H extends PartyPickerHit, F extends object> {
  search: (input: F & { q: string; limit: number; ids?: string[] }) => Promise<{ items: H[]; total_matches: number }>;
  count: (filter: F) => Promise<{ total: number }>;
}
export interface PartyPickerTexts {
  typeMore: (count: number) => string;
  searching: string;
  failed: string;
  empty: string;
  name: string;
  phone: string;
  balance: string;
}
/** A list shows at most this many people. */
const ROWS = 8;
/**
 * Picks a person by searching on the server: the people used last when the box is empty, then
 * the matches as you type (after as many letters as the size of the list asks for). It sits on
 * `Lookup`, so the keys are the same: arrows, Enter, Tab, Esc and Alt+N.
 */
export function PartyPicker<H extends PartyPickerHit, F extends object>({
  api,
  filter,
  texts,
  balance,
  value,
  onSelect,
  onNext,
  label,
  placeholder,
  invalid,
  autoFocus,
  className,
  testId,
  id,
  ref,
  action,
  extra,
  debounceMs = 200,
}: {
  api: PartyPickerApi<H, F>;
  /** Which people: kind, staff, role, hidden ones. */
  filter: F;
  texts: PartyPickerTexts;
  /** The balance cell of a row; without it the list has no balance column. */
  balance?: (hit: H) => ReactNode;
  value: string;
  onSelect: (id: string, hit?: H) => void;
  onNext?: () => void;
  label: string;
  placeholder?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  className?: string;
  testId?: string;
  id?: string;
  ref?: Ref<HTMLInputElement>;
  action?: { label: string; onRun: (query: string) => void };
  /** Extra rows kept above the matches (a walk-in customer, for example). */
  extra?: readonly LookupOption[];
  debounceMs?: number;
}) {
  const tiers = usePartyTiers();
  const [total, setTotal] = useState<number | null>(null);
  const [state, setState] = useState<RunnerState<H>>(IDLE);
  const [picked, setPicked] = useState<H | null>(null);
  const filterKey = JSON.stringify(filter);
  const latest = useRef({ api, filter, tiers, total, query: "" });
  useEffect(() => {
    latest.current = { api, filter, tiers, total, query: state.query };
  });
  const [runner] = useState(
    () =>
      new SearchRunner<H>({
        search: async () => ({ items: [], total: 0 }),
        minChars: () => 1,
        debounceMs,
        onChange: setState,
      }),
  );
  useEffect(() => {
    runner.configure({
      search: async (q) => {
        const r = await api.search({ ...filter, q, limit: ROWS });
        return { items: r.items, total: r.total_matches };
      },
      minChars: () => minCharsFor(total, tiers),
      debounceMs,
    });
  });
  // The people used last are fetched once the box exists, so opening it shows them at once.
  useEffect(() => {
    runner.query("");
    return () => runner.cancel();
  }, [runner]);
  // The person count arrives after the first keys may have been typed: ask again with the right tier.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new total matters
  useEffect(() => {
    const q = latest.current.query;
    if (total !== null && q !== "") runner.query(q);
  }, [total, runner]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filterKey stands for the filter's content
  useEffect(() => {
    let live = true;
    api
      .count(latest.current.filter)
      .then((r) => live && setTotal(r.total))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, filterKey]);
  // A value set from outside (a restored draft) still needs its name in the box.
  const known = picked?.id === value || state.items.some((h) => h.id === value);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new value matters
  useEffect(() => {
    if (!value || known) return;
    let live = true;
    api
      .search({ ...latest.current.filter, q: "", limit: 1, ids: [value], all: true } as never)
      .then((r) => {
        const hit = r.items.find((h) => h.id === value);
        if (live && hit) setPicked(hit);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [value, known, api]);
  const options = useMemo(() => {
    const rows: LookupOption[] = [...(extra ?? [])];
    const hits = [...state.items];
    if (picked && !hits.some((h) => h.id === picked.id)) hits.push(picked);
    for (const h of hits) {
      rows.push({
        id: h.id,
        label: h.name,
        cells: [
          <span key="n" className="flex min-w-0 items-baseline gap-2">
            <span className="truncate">{h.name}</span>
            <bdi dir="ltr" className="shrink-0 text-caption text-muted-foreground">
              {h.code}
            </bdi>
          </span>,
          <bdi key="p" dir="ltr">
            {h.phone}
          </bdi>,
          ...(balance ? [balance(h)] : []),
        ],
      });
    }
    return rows;
  }, [state.items, picked, extra, balance]);
  const hint =
    state.status === "short"
      ? texts.typeMore(state.need)
      : state.status === "error"
        ? texts.failed
        : state.status === "loading" && state.items.length === 0
          ? texts.searching
          : undefined;
  return (
    <Lookup
      id={id}
      ref={ref}
      label={label}
      placeholder={placeholder}
      empty={texts.empty}
      options={options}
      columns={[
        { label: texts.name },
        { label: texts.phone },
        ...(balance ? [{ label: texts.balance, end: true }] : []),
      ]}
      value={value}
      onSelect={(next) => {
        const hit = state.items.find((h) => h.id === next);
        if (hit) setPicked(hit);
        onSelect(next, hit);
      }}
      onNext={onNext}
      invalid={invalid}
      autoFocus={autoFocus}
      className={className}
      testId={testId}
      action={action}
      remote
      onQueryChange={(q) => runner.query(q)}
      hint={hint}
      busy={state.status === "loading" || state.status === "idle"}
      firstMatch={state.items[0]?.id}
    />
  );
}
