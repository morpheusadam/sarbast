import { describe, expect, it } from "vitest";
import ckb from "../messages/ckb.json";
import en from "../messages/en.json";
import fa from "../messages/fa.json";
import { resolveErrorKey } from "./error-key";
import { isMessageKey } from "./translate";

const catalogues = { en, fa, ckb } as Record<string, Record<string, string>>;

const sources = import.meta.glob("../../../../server/crates/sarbast-posting/src/errors.rs", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** The wire codes of the Rust server (`Code::as_str`), read from the source so a new code cannot be forgotten. */
function serverCodes(): string[] {
  const src = Object.values(sources)[0] ?? "";
  const body = src.slice(src.indexOf("pub fn as_str"), src.indexOf("pub fn parse"));
  return [...body.matchAll(/=> "([a-z_]+)"/g)].map((m) => m[1] as string);
}

describe("error messages cover every server code (A55)", () => {
  it("reads the code list", () => {
    expect(serverCodes().length).toBeGreaterThanOrEqual(17);
  });
  it("resolves each top-level server code to a message", () => {
    for (const code of serverCodes()) {
      const key = resolveErrorKey({ code }, isMessageKey)?.key;
      expect(key, `no message for server code ${code}`).toBeTruthy();
    }
  });
  it("has a non-empty fa, en and ckb text for every error message key", () => {
    const keys = Object.keys(en).filter((k) => k.startsWith("core.error.") || k.startsWith("gold.error."));
    expect(keys.length).toBeGreaterThan(100);
    for (const [locale, messages] of Object.entries(catalogues)) {
      const missing = keys.filter((k) => !messages[k]);
      expect(missing, `${locale} lacks ${missing.slice(0, 5).join(", ")}`).toEqual([]);
    }
  });
});
