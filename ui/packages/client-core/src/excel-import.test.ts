import { describe, expect, it } from "vitest";
import { baseName, bytesToB64, ingestStagedWorkbook } from "./excel-import";
import { type ExcelChangedEvent, noopExcelWatcher } from "./desktop";
import type { TypedClient } from "./client";
import type { CoreCapabilities } from "./draft";

describe("excel import helpers", () => {
  it("encodes bytes as base64", () => {
    expect(bytesToB64(new Uint8Array([72, 105]))).toBe("SGk=");
    expect(bytesToB64(new Uint8Array(70000).fill(1)).length).toBeGreaterThan(90000);
  });
  it("takes the file name from a Windows or POSIX path", () => {
    expect(baseName("C:\\Users\\a\\Parties.xlsx")).toBe("Parties.xlsx");
    expect(baseName("/home/a/Parties.xlsx")).toBe("Parties.xlsx");
    expect(baseName("Parties.xlsx")).toBe("Parties.xlsx");
  });
});

describe("watcher to review wiring", () => {
  const ev = { path: "C:\\live\\Parties.xlsx", stagedPath: "/stage/a.xlsx" } as ExcelChangedEvent;
  const fakeClient = (calls: unknown[]) =>
    ({
      call: async (id: string, input: unknown) => {
        calls.push([id, input]);
        return { ok: true, value: { changeset: { id: "cs-1" } } };
      },
    }) as unknown as TypedClient<CoreCapabilities>;

  it("stages the saved workbook for review, then releases the copy", async () => {
    const calls: unknown[] = [];
    const released: string[] = [];
    const watcher = {
      ...noopExcelWatcher,
      supported: true,
      readStaged: async () => new Uint8Array([72, 105]),
      releaseStaged: async (p: string) => {
        released.push(p);
        return true;
      },
    };
    expect(await ingestStagedWorkbook(fakeClient(calls), watcher, ev)).toBe("cs-1");
    expect(calls).toEqual([["core.excel.ingest", { bytes_b64: "SGk=", file_name: "Parties.xlsx" }]]);
    expect(released).toEqual(["/stage/a.xlsx"]);
    expect(calls.some((c) => (c as string[])[0] === "core.excel.apply")).toBe(false);
  });

  it("does nothing on the web twin", async () => {
    const calls: unknown[] = [];
    expect(await ingestStagedWorkbook(fakeClient(calls), noopExcelWatcher, ev)).toBeNull();
    expect(calls).toEqual([]);
  });
});
