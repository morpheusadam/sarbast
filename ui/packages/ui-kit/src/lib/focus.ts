/**
 * Focus manager (FAM-10). React forwards keyboard events of a portalled dialog to the form that
 * opened it, so a handler on a form must check the DOM, not the React tree.
 */

const FIELDS = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]):not([tabindex="-1"])';

/** True when the event target lies inside `form` in the DOM (a portalled child dialog does not). */
export function ownsTarget(form: Element, target: EventTarget | null): boolean {
  return target instanceof Node && form.contains(target);
}

/** The enterable fields of a form in tab order. */
export function formFields(form: Element): HTMLElement[] {
  return [...form.querySelectorAll<HTMLElement>(FIELDS)].filter((el) => !el.closest('[aria-hidden="true"]'));
}

/** Focuses the first field marked invalid inside `root`; returns whether one was found. */
export function focusFirstInvalid(root: ParentNode): boolean {
  const el = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!el) return false;
  el.scrollIntoView?.({ block: "center" });
  el.focus();
  return true;
}

/** Focuses the field whose `name` or `data-field` equals the server issue path (leading "/" or "." ignored). */
export function focusFieldByPath(root: ParentNode, path: string): boolean {
  const key = path.replace(/^[/.]+/, "").replace(/\//g, ".");
  if (!key) return false;
  const esc = (s: string) => s.replace(/["\\]/g, "\\$&");
  const el = root.querySelector<HTMLElement>(`[name="${esc(key)}"], [data-field="${esc(key)}"]`);
  if (!el) return false;
  el.scrollIntoView?.({ block: "center" });
  el.focus();
  return true;
}
