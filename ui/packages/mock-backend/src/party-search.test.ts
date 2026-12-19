import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";
import { foldName } from "./util";

const t = () => new MockTransport({ latencyMs: 0, now: () => new Date(2026, 11, 2, 10, 0, 0) });
type Hit = { id: string; name: string; code: string };
async function call<T>(mt: MockTransport, cap: string, input: unknown): Promise<T> {
  const r = await mt.call(cap, input);
  if (!r.ok) throw new Error(r.error?.code ?? "failed");
  return r.value as T;
}

describe("mock party search parity with the server", () => {
  it("folds the same letters as the server (sarbast-party search::fold)", () => {
    expect(foldName("علي")).toBe("علی");
    expect(foldName("كريم")).toBe("کریم");
    expect(foldName("۱۲۳")).toBe("123");
    expect(foldName("١٢٣")).toBe("123");
    expect(foldName("  Ali   RAZA ")).toBe("ali raza");
    expect(foldName("نـام")).toBe("نام");
    expect(foldName("می‌خواهم")).toBe("میخواهم");
  });

  it("finds an Arabic-letter spelling with the Persian one", async () => {
    const mt = t();
    await call(mt, "core.party.create", { name: "علی رضایی", kind: "customer" });
    const r = await call<{ items: Hit[] }>(mt, "core.party.search", { q: "علي", limit: 8, kind: "customer" });
    expect(r.items.some((p) => p.name === "علی رضایی")).toBe(true);
  });

  it("puts a name prefix before a match inside the name and caps the rows", async () => {
    const mt = t();
    await call(mt, "core.party.create", { name: "Zed Barnaby", kind: "customer" });
    await call(mt, "core.party.create", { name: "Barnaby Zed", kind: "customer" });
    const r = await call<{ items: Hit[] }>(mt, "core.party.search", { q: "barn", limit: 8 });
    const names = r.items.map((p) => p.name);
    expect(names.indexOf("Barnaby Zed")).toBeLessThan(names.indexOf("Zed Barnaby"));
    const all = await call<{ items: Hit[] }>(mt, "core.party.search", { q: "", limit: 3 });
    expect(all.items.length).toBeLessThanOrEqual(3);
  });

  it("counts people", async () => {
    const mt = t();
    const c = await call<{ total: number }>(mt, "core.party.count", {});
    expect(c.total).toBeGreaterThan(0);
  });
});
