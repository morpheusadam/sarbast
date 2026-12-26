// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { walkFormEnter } from "./ui";

const enter = (target: Element, form: Element) =>
  ({
    key: "Enter",
    defaultPrevented: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    target,
    currentTarget: form,
    preventDefault: vi.fn(),
  }) as never;

describe("walkFormEnter (F14)", () => {
  it("ignores a field of a portalled child dialog", () => {
    document.body.innerHTML = `<form id="f"><input id="a"/><input id="b"/></form><div id="dlg"><input id="x"/><input id="y"/></div>`;
    const form = document.getElementById("f") as HTMLFormElement;
    const foreign = enter(document.getElementById("x") as Element, form) as unknown as {
      preventDefault: ReturnType<typeof vi.fn>;
    };
    (document.getElementById("x") as HTMLElement).focus();
    walkFormEnter(foreign as never);
    expect(foreign.preventDefault).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe("x");
  });
});
