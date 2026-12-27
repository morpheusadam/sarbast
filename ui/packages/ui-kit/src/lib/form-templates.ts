import { useDevicePref } from "./device-prefs";

/** Saved entries that can be reused as a starting point, with an optional «due every N days» reminder (fix-flow 4.6). */
export type TemplateKind = "journal" | "gold-voucher" | "receipt" | "payment" | "invoice" | "expense" | "contact";

export interface FormTemplate<P = unknown> {
  id: string;
  kind: TemplateKind;
  name: string;
  payload: P;
  /** Recurring template: due again this many days after the last use (or creation). */
  everyDays?: number;
  /** Day (YYYY-MM-DD) it was last applied or created. */
  lastUsed: string;
}

const PREF = "form.templates.v1";
const DAY = 86_400_000;

export const dayNumber = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);

/** True when a recurring template has waited at least `everyDays` days since `lastUsed`. */
export function isDue(template: Pick<FormTemplate, "everyDays" | "lastUsed">, today: string): boolean {
  if (!template.everyDays || template.everyDays < 1) return false;
  const last = dayNumber(template.lastUsed);
  const now = dayNumber(today);
  if (Number.isNaN(last) || Number.isNaN(now)) return false;
  return now - last >= template.everyDays;
}

export function parseTemplates(raw: string): FormTemplate[] {
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.filter(
      (x): x is FormTemplate =>
        !!x && typeof x === "object" && typeof x.id === "string" && typeof x.name === "string" && "payload" in x,
    );
  } catch {
    return [];
  }
}

export function addTemplate(
  all: FormTemplate[],
  next: { kind: TemplateKind; name: string; payload: unknown; everyDays?: number },
  today: string,
  id: string,
): FormTemplate[] {
  const name = next.name.trim();
  if (!name) return all;
  const everyDays = next.everyDays && next.everyDays > 0 ? Math.floor(next.everyDays) : undefined;
  const made: FormTemplate = {
    id,
    kind: next.kind,
    name,
    payload: next.payload,
    lastUsed: today,
    ...(everyDays ? { everyDays } : {}),
  };
  // the same name of the same kind replaces the old one
  return [...all.filter((t) => !(t.kind === next.kind && t.name === name)), made];
}

export const removeTemplate = (all: FormTemplate[], id: string): FormTemplate[] => all.filter((t) => t.id !== id);

export const touchTemplate = (all: FormTemplate[], id: string, today: string): FormTemplate[] =>
  all.map((t) => (t.id === id ? { ...t, lastUsed: today } : t));

const newTemplateId = (n: number) => `${Date.now().toString(36)}${n}`;

export function useFormTemplates<P>(kind: TemplateKind) {
  const [raw, setRaw] = useDevicePref<string>(PREF, "[]");
  const all = parseTemplates(raw);
  const save = (name: string, payload: P, everyDays: number | undefined, today: string) =>
    setRaw(JSON.stringify(addTemplate(all, { kind, name, payload, everyDays }, today, newTemplateId(all.length))));
  const remove = (id: string) => setRaw(JSON.stringify(removeTemplate(all, id)));
  const touch = (id: string, today: string) => setRaw(JSON.stringify(touchTemplate(all, id, today)));
  return { templates: all.filter((t) => t.kind === kind) as FormTemplate<P>[], save, remove, touch };
}
