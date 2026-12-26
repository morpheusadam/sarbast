import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearListStates } from "../../lib/list-state";
import { DataTable } from "./data-table";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rows = [
  { id: "1", n: "Alpha" },
  { id: "2", n: "Beta" },
];
let host: HTMLDivElement;
let root: Root;

const table = () => (
  <DataTable
    viewKey="test-list"
    columns={[{ id: "n", header: "Name", cell: (r: (typeof rows)[number]) => r.n }]}
    rows={rows}
    rowId={(r) => r.id}
    searchText={(r) => r.n}
  />
);
const mount = () => act(() => root.render(table()));
const search = () => host.querySelector("input[type=search]") as HTMLInputElement;

describe("DataTable keeps its state across a remount (FAM-16)", () => {
  beforeEach(() => {
    clearListStates();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("restores the search text and the filtered rows", () => {
    mount();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      set?.call(search(), "bet");
      search().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).not.toContain("Alpha");
    act(() => root.unmount());
    root = createRoot(host);
    mount();
    expect(search().value).toBe("bet");
    expect(host.textContent).toContain("Beta");
    expect(host.textContent).not.toContain("Alpha");
  });
});
