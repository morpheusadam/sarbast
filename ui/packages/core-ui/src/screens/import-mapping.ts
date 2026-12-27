/**
 * Import wizard engine: a pure column-mapping layer between a pasted/exported contact list (Holoo, Sepidar,
 * Mahak, Tahesab or any CSV) and opening balances. No floats: amounts become minor-unit strings through the
 * caller's `toMinor`. Nothing here talks to the server, so every step is a dry run until the user confirms.
 */

export type ImportField = "ref" | "name" | "phone" | "city" | "balance" | "debit" | "credit" | "currency";
export const IMPORT_FIELDS: readonly ImportField[] = [
  "ref",
  "name",
  "phone",
  "city",
  "balance",
  "debit",
  "credit",
  "currency",
];

export interface Table {
  headers: string[];
  rows: string[][];
}

/** Column index per target field; a missing key means "not in the file". */
export type Mapping = Partial<Record<ImportField, number>>;

/** Which way a single signed balance column reads: positive = the contact owes us, or we owe the contact. */
export type BalanceSign = "positive_owes_us" | "positive_we_owe";

export interface Preset {
  id: string;
  /** Message key of the source's display name. */
  labelKey: string;
  /** Written into the idempotency key so two sources never clash on the same id. */
  source: string;
  sign: BalanceSign;
  /** Lower-case header texts (Persian, Arabic and English spellings) per field. */
  synonyms: Partial<Record<ImportField, readonly string[]>>;
}

export const GENERIC_PRESET: Preset = {
  id: "generic",
  labelKey: "core.import_wizard.source.generic",
  source: "csv",
  sign: "positive_owes_us",
  synonyms: {
    ref: ["id", "ref", "code", "کد", "شناسه", "رمز"],
    name: ["name", "title", "نام", "نام حساب", "عنوان", "الاسم"],
    phone: ["phone", "mobile", "tel", "تلفن", "موبایل", "همراه", "الهاتف"],
    city: ["city", "شهر", "المدينة"],
    balance: ["balance", "مانده", "الرصيد"],
    debit: ["debit", "بدهکار", "مدين"],
    credit: ["credit", "بستانکار", "دائن"],
    currency: ["currency", "unit", "ارز", "واحد پول", "العملة"],
  },
};

export const IMPORT_PRESETS: readonly Preset[] = [
  GENERIC_PRESET,
  {
    id: "holoo",
    labelKey: "core.import_wizard.source.holoo",
    source: "holoo",
    sign: "positive_owes_us",
    synonyms: {
      ref: ["کد حساب", "کد مشتری"],
      name: ["نام مشتری", "نام حساب", "نام و نام خانوادگی"],
      phone: ["تلفن", "تلفن همراه", "موبایل"],
      city: ["شهر"],
      debit: ["بدهکار", "مانده بدهکار"],
      credit: ["بستانکار", "مانده بستانکار"],
    },
  },
  {
    id: "sepidar",
    labelKey: "core.import_wizard.source.sepidar",
    source: "sepidar",
    sign: "positive_owes_us",
    synonyms: {
      ref: ["کد طرف حساب", "کد", "کد تفصیلی"],
      name: ["عنوان طرف حساب", "عنوان", "نام طرف حساب"],
      phone: ["تلفن", "شماره موبایل", "موبایل"],
      city: ["شهر"],
      balance: ["مانده", "مانده نهایی"],
      currency: ["ارز", "نوع ارز"],
    },
  },
  {
    id: "mahak",
    labelKey: "core.import_wizard.source.mahak",
    source: "mahak",
    sign: "positive_owes_us",
    synonyms: {
      ref: ["کد مشتری", "شناسه مشتری"],
      name: ["نام مشتری", "نام فروشگاه", "عنوان"],
      phone: ["موبایل", "شماره تماس", "تلفن"],
      city: ["شهر"],
      balance: ["بدهی مشتری", "مانده حساب", "مانده"],
    },
  },
  {
    id: "tahesab",
    labelKey: "core.import_wizard.source.tahesab",
    source: "tahesab",
    sign: "positive_we_owe",
    synonyms: {
      ref: ["کد", "کد حساب", "شماره حساب"],
      name: ["نام", "نام حساب", "نام شخص"],
      phone: ["تلفن", "موبایل", "همراه"],
      city: ["شهر"],
      balance: ["مانده", "مانده ریالی", "مانده حساب"],
      currency: ["واحد", "ارز"],
    },
  },
];

export function presetById(id: string): Preset {
  return IMPORT_PRESETS.find((p) => p.id === id) ?? GENERIC_PRESET;
}

/** Lower-cases, folds Arabic ی/ک to Persian, drops zero-width marks and extra spaces. */
export function normHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/\u200c|\u200d|\u200e|\u200f/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Reads pasted or exported text: the separator (tab, semicolon, comma) is the one the header line uses most. */
export function parseTable(text: string): Table {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "");
  const first = lines[0];
  if (first === undefined) return { headers: [], rows: [] };
  const count = (c: string) => first.split(c).length - 1;
  const sep = (
    [
      ["\t", count("\t")],
      [";", count(";")],
      [",", count(",")],
    ] as const
  ).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const [head = [], ...body] = lines.map((l) => splitLine(l, sep));
  return { headers: head, rows: body };
}

/** Guesses the column of each field from the header names of the chosen source. */
export function autoMap(headers: readonly string[], preset: Preset): Mapping {
  const heads = headers.map(normHeader);
  const mapping: Mapping = {};
  const taken = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const names = [...(preset.synonyms[field] ?? []), ...(GENERIC_PRESET.synonyms[field] ?? [])].map(normHeader);
    const at = heads.findIndex((h, i) => !taken.has(i) && names.includes(h));
    if (at >= 0) {
      mapping[field] = at;
      taken.add(at);
    }
  }
  return mapping;
}

/** A mapping is usable when it has a name and some way to read a balance. */
export function mappingProblem(m: Mapping): "name" | "balance" | null {
  if (m.name === undefined) return "name";
  if (m.balance === undefined && m.debit === undefined && m.credit === undefined) return "balance";
  return null;
}

export type RowError = "name_required" | "amount_invalid" | "both_sides" | "duplicate_ref" | "base_missing";

export interface MappedRow {
  /** 1-based data row number, for the preview. */
  line: number;
  /** Idempotency key: `<source>:<id>` (the id column, else the name). */
  key: string;
  name: string;
  phone: string;
  city: string;
  /** null when the balance is zero (the contact is created, no opening line). */
  side: "owes_us" | "we_owe" | null;
  amountMinor: string;
  unit: string;
  baseMinor?: string;
  errors: RowError[];
}

export interface MapContext {
  source: string;
  baseUnit: string;
  sign: BalanceSign;
  /** Text to minor units of `unit`; null when it is not a number. */
  toMinor: (text: string, unit: string) => string | null;
  /** Base-currency minor value of a foreign amount (rate table); null when no rate is known. */
  baseOf?: (amountText: string, unit: string) => string | null;
}

const cell = (row: readonly string[], at: number | undefined) => (at === undefined ? "" : (row[at] ?? "").trim());
const isZero = (m: string) => /^-?0+$/.test(m);

/** Turns the table into candidate rows with per-row errors (the dry run). */
export function mapRows(table: Table, m: Mapping, ctx: MapContext): MappedRow[] {
  const seen = new Set<string>();
  return table.rows.map((row, i) => {
    const errors: RowError[] = [];
    const name = cell(row, m.name);
    const id = cell(row, m.ref) || name;
    const key = `${ctx.source}:${id}`;
    const unit = cell(row, m.currency).toUpperCase() || ctx.baseUnit;
    if (!name) errors.push("name_required");
    if (seen.has(key)) errors.push("duplicate_ref");
    seen.add(key);
    let side: MappedRow["side"] = null;
    let amount = "0";
    const read = (text: string) => {
      if (!text) return "0";
      const v = ctx.toMinor(text.replace(/^-/, ""), unit);
      if (v === null) {
        errors.push("amount_invalid");
        return "0";
      }
      return v;
    };
    if (m.debit !== undefined || m.credit !== undefined) {
      const d = read(cell(row, m.debit));
      const c = read(cell(row, m.credit));
      if (!isZero(d) && !isZero(c)) errors.push("both_sides");
      else if (!isZero(d)) [side, amount] = ["owes_us", d];
      else if (!isZero(c)) [side, amount] = ["we_owe", c];
    } else {
      const text = cell(row, m.balance);
      const v = read(text);
      if (!isZero(v)) {
        const negative = text.trim().startsWith("-") || /^\(.*\)$/.test(text.trim());
        const positiveOwes = ctx.sign === "positive_owes_us";
        side = negative === positiveOwes ? "we_owe" : "owes_us";
        amount = v;
      }
    }
    let baseMinor: string | undefined;
    if (side && unit !== ctx.baseUnit) {
      const amountText = cell(row, m.balance) || cell(row, m.debit) || cell(row, m.credit);
      const b = ctx.baseOf?.(amountText.replace(/^-/, ""), unit) ?? null;
      if (b === null) errors.push("base_missing");
      else baseMinor = b;
    }
    return {
      line: i + 1,
      key,
      name,
      phone: cell(row, m.phone),
      city: cell(row, m.city),
      side,
      amountMinor: amount,
      unit,
      ...(baseMinor === undefined ? {} : { baseMinor }),
      errors,
    };
  });
}

export interface Plan {
  /** Rows that will be created / posted. */
  fresh: MappedRow[];
  /** Rows whose key was imported before: skipped, so importing the same file twice changes nothing. */
  already: MappedRow[];
  /** Rows with errors: never imported. */
  invalid: MappedRow[];
}

export function planImport(rows: readonly MappedRow[], importedKeys: ReadonlySet<string>): Plan {
  const plan: Plan = { fresh: [], already: [], invalid: [] };
  for (const r of rows) {
    if (r.errors.length) plan.invalid.push(r);
    else if (importedKeys.has(r.key)) plan.already.push(r);
    else plan.fresh.push(r);
  }
  return plan;
}

export interface TieOutRow {
  unit: string;
  owesUs: string;
  weOwe: string;
  /** owesUs - weOwe, in the unit's minor units. */
  net: string;
}

/** The trial-balance check of the batch: what contacts owe us against what we owe them, per currency. */
export function tieOut(rows: readonly MappedRow[]): TieOutRow[] {
  const by = new Map<string, { a: bigint; b: bigint }>();
  for (const r of rows) {
    if (!r.side) continue;
    const e = by.get(r.unit) ?? { a: 0n, b: 0n };
    if (r.side === "owes_us") e.a += BigInt(r.amountMinor);
    else e.b += BigInt(r.amountMinor);
    by.set(r.unit, e);
  }
  return [...by.entries()]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([unit, e]) => ({ unit, owesUs: String(e.a), weOwe: String(e.b), net: String(e.a - e.b) }));
}

/** The opening lines of the fresh rows; `partyIds` maps each row key to its contact id. */
export function openingLines(fresh: readonly MappedRow[], partyIds: ReadonlyMap<string, string>) {
  const lines: {
    party_id: string;
    side: "owes_us" | "we_owe";
    amount_minor: string;
    unit?: string;
    base_minor?: string;
  }[] = [];
  for (const r of fresh) {
    const id = partyIds.get(r.key);
    if (!r.side || !id) continue;
    lines.push({
      party_id: id,
      side: r.side,
      amount_minor: r.amountMinor,
      ...(r.baseMinor ? { unit: r.unit, base_minor: r.baseMinor } : {}),
    });
  }
  return lines;
}

export const isCutoffDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** Where the wizard remembers what it imported, and the column mapping of each source (per company). */
export interface ImportMemory {
  /** Keys whose opening balance was posted. */
  keys: string[];
  /** Contacts created for a key, so a retry after a failed post does not create them twice. */
  parties: Record<string, string>;
  mappings: Record<string, Mapping>;
}
export interface KeyValueStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}
const memoryKey = (company: string) => `sarbast.import.${company}`;
export function loadMemory(store: KeyValueStore, company: string): ImportMemory {
  try {
    const raw = store.getItem(memoryKey(company));
    const v = raw ? (JSON.parse(raw) as Partial<ImportMemory>) : {};
    return {
      keys: Array.isArray(v.keys) ? v.keys : [],
      parties: v.parties && typeof v.parties === "object" ? v.parties : {},
      mappings: v.mappings && typeof v.mappings === "object" ? v.mappings : {},
    };
  } catch {
    return { keys: [], parties: {}, mappings: {} };
  }
}
export function saveMemory(store: KeyValueStore, company: string, mem: ImportMemory): void {
  store.setItem(memoryKey(company), JSON.stringify(mem));
}
