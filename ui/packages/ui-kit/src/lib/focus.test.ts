// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { focusFieldByPath, focusFirstInvalid, formFields, ownsTarget } from "./focus";

function dom(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

describe("focus manager", () => {
  it("a portalled dialog is not part of the form", () => {
    const root = dom('<form id="f"><input id="a"></form><div id="dlg"><input id="b"></div>');
    const form = root.querySelector("#f") as HTMLElement;
    expect(ownsTarget(form, root.querySelector("#a"))).toBe(true);
    expect(ownsTarget(form, root.querySelector("#b"))).toBe(false);
    expect(ownsTarget(form, null)).toBe(false);
  });

  it("lists enabled fields, skipping disabled and hidden", () => {
    const root = dom(
      '<form><input id="a"><input disabled><input type="hidden"><select tabindex="-1"></select><select id="s"></select></form>',
    );
    expect(formFields(root.querySelector("form") as HTMLElement).map((e) => e.id)).toEqual(["a", "s"]);
  });

  it("focuses the first invalid field", () => {
    const root = dom('<form><input id="a"><input id="b" aria-invalid="true"><input id="c" aria-invalid="true"></form>');
    expect(focusFirstInvalid(root)).toBe(true);
    expect(document.activeElement?.id).toBe("b");
    expect(focusFirstInvalid(dom("<form><input></form>"))).toBe(false);
  });

  it("focuses a field by server issue path", () => {
    const root = dom('<form><input name="lines.0.amount" id="x"><input data-field="rate" id="y"></form>');
    expect(focusFieldByPath(root, "/lines.0.amount")).toBe(true);
    expect(document.activeElement?.id).toBe("x");
    expect(focusFieldByPath(root, "rate")).toBe(true);
    expect(document.activeElement?.id).toBe("y");
    expect(focusFieldByPath(root, "nope")).toBe(false);
  });
});
