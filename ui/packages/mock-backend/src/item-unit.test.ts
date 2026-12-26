import { describe, expect, it } from "vitest";
import { MockTransport } from "./index";

type Res<T> = { ok: true; value: T } | { ok: false; error: { kind: string } };
type It = { id: string; price: { unit: string; minor: string }; cost: { unit: string } };
const base = {
  name: "Ring",
  code: "R1",
  category: "",
  unit: "piece",
  price_minor: "500",
  cost_minor: "300",
  reorder_level: "0",
  barcode: "",
};

describe("item price/cost currency (G-A23)", () => {
  it("a missing unit means the base currency; an explicit one is kept and can be cleared", async () => {
    const t = new MockTransport({ latencyMs: 0 });
    const a = (await t.call("core.item.create", base)) as Res<It>;
    if (!a.ok) throw new Error("create");
    expect(a.value.price.unit).toBe("IQD");
    const b = (await t.call("core.item.create", {
      ...base,
      code: "R2",
      price_unit: "USD",
      cost_unit: "USD",
    })) as Res<It>;
    if (!b.ok) throw new Error("create2");
    expect(b.value.price.unit).toBe("USD");
    expect(b.value.cost.unit).toBe("USD");
    const keep = (await t.call("core.item.update", { ...base, code: "R2", id: b.value.id })) as Res<It>;
    expect(keep.ok && keep.value.price.unit).toBe("USD");
    const back = (await t.call("core.item.update", { ...base, code: "R2", id: b.value.id, price_unit: "" })) as Res<It>;
    expect(back.ok && back.value.price.unit).toBe("IQD");
  });
});
