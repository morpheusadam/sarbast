/**
 * Recent values per field, kept on this device only (localStorage). Used for
 * the column AutoComplete list. Numbers, IDs and long text are never stored.
 */
const KEY = "sarbast.fieldhist.v1";
const PER_FIELD = 30;
const MAX_FIELDS = 200;

type Store = Record<string, string[]>;

function load(): Store {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function save(store: Store): void {
  try {
    const keys = Object.keys(store);
    if (keys.length > MAX_FIELDS) for (const k of keys.slice(0, keys.length - MAX_FIELDS)) delete store[k];
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* private mode or full: history is a convenience only */
  }
}

/** Worth remembering: short free text that is not an ID, card, phone or amount. */
export function isRememberable(value: string): boolean {
  const v = value.trim();
  if (v.length < 2 || v.length > 80) return false;
  const digits = v.replace(/\D/g, "").length;
  return digits < 6;
}

export function recordValue(field: string, value: string): void {
  if (!field || !isRememberable(value)) return;
  const store = load();
  const list = (store[field] ?? []).filter((x) => x !== value.trim());
  list.unshift(value.trim());
  delete store[field];
  store[field] = list.slice(0, PER_FIELD);
  save(store);
}

export function recentValues(field: string, limit = 30): string[] {
  return (load()[field] ?? []).slice(0, limit);
}
