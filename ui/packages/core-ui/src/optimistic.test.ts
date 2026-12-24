import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { insertPostedDocument } from "./optimistic";

const doc = { id: "d2", number: "S-2", type: "sale" };

describe("insertPostedDocument", () => {
  it("prepends to unfiltered and same-type lists only", () => {
    const qc = new QueryClient();
    qc.setQueryData(["cap", "core.document.list", {}], [{ id: "d1" }]);
    qc.setQueryData(["cap", "core.document.list", { type: "sale" }], []);
    qc.setQueryData(["cap", "core.document.list", { type: "purchase" }], []);
    qc.setQueryData(["cap", "core.document.list", { party_id: "p" }], []);
    expect(insertPostedDocument(qc, doc)).toBe(true);
    expect(qc.getQueryData(["cap", "core.document.list", {}])).toEqual([doc, { id: "d1" }]);
    expect(qc.getQueryData(["cap", "core.document.list", { type: "sale" }])).toEqual([doc]);
    expect(qc.getQueryData(["cap", "core.document.list", { type: "purchase" }])).toEqual([]);
    expect(qc.getQueryData(["cap", "core.document.list", { party_id: "p" }])).toEqual([]);
  });

  it("ignores results that are not documents and duplicates", () => {
    const qc = new QueryClient();
    qc.setQueryData(["cap", "core.document.list", {}], [doc]);
    expect(insertPostedDocument(qc, { ok: true })).toBe(false);
    expect(insertPostedDocument(qc, doc)).toBe(false);
  });
});
