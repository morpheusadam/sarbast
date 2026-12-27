import { describe, expect, it } from "vitest";
import { goldMenu } from "./profile/menu";
import { TAX_VIEWS, taxViewOf, taxViewRule } from "./taxinvoice";

describe("gold tax screen views", () => {
  it("knows every view and ignores unknown values", () => {
    for (const v of TAX_VIEWS) expect(taxViewOf(v)).toBe(v);
    expect(taxViewOf("nope")).toBeUndefined();
    expect(taxViewRule(undefined).sending).toBe(true);
  });
  it("maps each kind view to its sales kind and each status view to its statuses", () => {
    expect(taxViewRule("send_made").kind).toBe("tag");
    expect(taxViewRule("send_melted").kind).toBe("melted");
    expect(taxViewRule("send_coins").kind).toBe("coin");
    expect(taxViewRule("cancelled").statuses).toEqual(["cancelled"]);
    expect(taxViewRule("status").sending).toBe(false);
  });
  it("gives every menu leaf on /gold/tax and /settings/appearance its own search", () => {
    const seen = new Map<string, string>();
    const walk = (nodes: readonly (typeof goldMenu)[number][]) => {
      for (const n of nodes) {
        if (n.children) walk(n.children);
        const t = n.target;
        if (t?.kind === "route" && (t.path === "/gold/tax" || t.path === "/settings/appearance")) {
          const key = `${t.path}?${JSON.stringify(t.search ?? {})}`;
          expect(seen.has(key), `${n.id} duplicates ${seen.get(key)}`).toBe(false);
          seen.set(key, n.id);
        }
      }
    };
    walk(goldMenu);
    expect(seen.size).toBe(14);
  });
});
