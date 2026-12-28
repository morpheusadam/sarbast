import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTORE_WORD, RestoreDialog } from "./restore-dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const restoreCalls: unknown[] = [];
const report = {
  sealed: false,
  checksum: "none",
  app_version: "0",
  schema_version: 1,
  created_at: "",
  company: "",
  tables: [],
  rows: 3,
  target_entries: 0,
  target_empty: true,
  confirm_word: RESTORE_WORD,
};
vi.mock("@sarbast/ui-kit", async (orig) => ({
  ...(await orig<typeof import("@sarbast/ui-kit")>()),
  useToast: () => ({ add: () => undefined }),
}));
vi.mock("../lib", () => ({
  useErrorText: () => String,
  useCoreMutation: (id: string) => ({
    isPending: false,
    mutateAsync: (input: unknown) => {
      if (id === "core.backup.restore") {
        restoreCalls.push(input);
        return Promise.resolve({});
      }
      return Promise.resolve(report);
    },
  }),
}));

let host: HTMLDivElement;
let root: Root;
const q = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
async function mount(canAcceptUnverified: boolean, checksum: "ok" | "none" = "none") {
  report.checksum = checksum;
  await act(async () => {
    root.render(
      <RestoreDialog
        picked={{ name: "a.ndjson", content: "x", sealed: false }}
        onClose={() => undefined}
        onDone={() => undefined}
        testPrefix="r"
        canAcceptUnverified={canAcceptUnverified}
      />,
    );
  });
}
async function typeWord() {
  const input = q("r-word") as HTMLInputElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(input, RESTORE_WORD);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const confirm = () =>
  act(async () => {
    q("r-confirm")?.click();
  });

beforeEach(() => {
  restoreCalls.length = 0;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("restore dialog: unverified backup override", () => {
  it("is hidden when the caller is not an admin", async () => {
    await mount(false);
    expect(q("r-unverified")).toBeNull();
    await typeWord();
    await confirm();
    expect(restoreCalls[0]).not.toHaveProperty("accept_unverified");
  });
  it("is hidden for a verified copy even for an admin", async () => {
    await mount(true, "ok");
    expect(q("r-unverified")).toBeNull();
  });
  it("does not send the flag while the box is unticked", async () => {
    await mount(true);
    expect(q("r-unverified")).not.toBeNull();
    await typeWord();
    await confirm();
    expect(restoreCalls).toHaveLength(1);
    expect(restoreCalls[0]).not.toHaveProperty("accept_unverified");
  });
  it("sends accept_unverified once the box is ticked", async () => {
    await mount(true);
    await act(async () => {
      q("r-unverified-accept")?.click();
    });
    await typeWord();
    await confirm();
    expect(restoreCalls[0]).toMatchObject({ accept_unverified: true, confirm: RESTORE_WORD });
  });
});
