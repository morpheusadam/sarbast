import type { ExcelApplyRow, ExcelChange, ExcelChangeKind, ExcelChangeset, ExcelSide } from "@sarbast/client-core";
/** Order of the groups on the review screen: safe edits first, rows that need a decision last. */
export const KIND_ORDER: readonly ExcelChangeKind[] = ["update", "conflict", "insert", "remove", "restore", "invalid"];
/** Per change, per conflicting field: which side wins. */
export const SIDES: readonly ExcelSide[] = ["app", "excel"];
export type Choices = Record<string, Record<string, ExcelSide>>;
export interface ReviewState {
  selected: ReadonlySet<string>;
  choices: Choices;
}
export function groupChanges(changes: readonly ExcelChange[]): { kind: ExcelChangeKind; items: ExcelChange[] }[] {
  return KIND_ORDER.map((kind) => ({ kind, items: changes.filter((c) => c.kind === kind) })).filter(
    (g) => g.items.length > 0,
  );
}
/** Invalid rows can never be applied. */
export function isSelectable(change: ExcelChange): boolean {
  return change.kind !== "invalid";
}
/** The review opens with what the server pre-selected; every conflicting field starts on "keep app". */
export function initialReview(changes: readonly ExcelChange[]): ReviewState {
  const choices: Choices = {};
  for (const c of changes) {
    if (c.kind !== "conflict") continue;
    choices[c.id] = Object.fromEntries(
      c.fields.filter((f) => f.class === "conflict").map((f) => [f.key, "app" as const]),
    );
  }
  return { selected: new Set(changes.filter((c) => c.selected && isSelectable(c)).map((c) => c.id)), choices };
}
/** A conflict row has something to apply only when at least one conflicting field takes Excel. */
export function takesExcel(change: ExcelChange, choices: Choices): boolean {
  return Object.values(choices[change.id] ?? {}).includes("excel");
}
export function setChoice(choices: Choices, changeId: string, key: string, side: ExcelSide): Choices {
  return { ...choices, [changeId]: { ...(choices[changeId] ?? {}), [key]: side } };
}
export function toggle(selected: ReadonlySet<string>, id: string, on: boolean): Set<string> {
  const next = new Set(selected);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}
/** The apply body rows, in screen order; conflict rows carry their per-field choice. */
export function buildRows(changes: readonly ExcelChange[], state: ReviewState): ExcelApplyRow[] {
  const rows: ExcelApplyRow[] = [];
  for (const c of changes) {
    if (!isSelectable(c) || !state.selected.has(c.id)) continue;
    if (c.kind === "conflict") rows.push({ change_id: c.id, fields: { ...(state.choices[c.id] ?? {}) } });
    else rows.push({ change_id: c.id });
  }
  return rows;
}
export function selectedRemovals(changes: readonly ExcelChange[], state: ReviewState): number {
  return changes.filter((c) => c.kind === "remove" && state.selected.has(c.id)).length;
}
/** A mass removal needs one explicit yes before the server accepts it. */
export function needsRemovalConfirm(
  cs: Pick<ExcelChangeset, "mass_removal">,
  changes: readonly ExcelChange[],
  state: ReviewState,
): boolean {
  return cs.mass_removal && selectedRemovals(changes, state) > 0;
}
/** Splits "mass_removal:12" or "invalid_number:price" into code and argument. */
export function splitCode(text: string): { code: string; arg: string } {
  const i = text.indexOf(":");
  return i < 0 ? { code: text, arg: "" } : { code: text.slice(0, i), arg: text.slice(i + 1) };
}
