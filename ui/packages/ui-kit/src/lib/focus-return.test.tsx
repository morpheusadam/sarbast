import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { useFocusReturn } from "./focus-return";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ open }: { open: boolean }) {
  useFocusReturn(open);
  return null;
}

describe("useFocusReturn", () => {
  it("restores focus to the opener after close", () => {
    const b = document.createElement("button");
    document.body.append(b);
    b.focus();
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe open />));
    b.blur();
    act(() => root.render(<Probe open={false} />));
    expect(document.activeElement).toBe(b);
    act(() => root.unmount());
    b.remove();
  });
});
