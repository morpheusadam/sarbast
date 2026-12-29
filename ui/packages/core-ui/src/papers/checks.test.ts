import { describe, expect, it } from "vitest";
import { badEmail, badWebsite } from "./checks";

describe("company contact checks", () => {
  it("accepts an address and a site, with or without http", () => {
    expect(badEmail("shop@example.test")).toBe(false);
    expect(badWebsite("example.test")).toBe(false);
    expect(badWebsite("https://example.test:8080/a?b=1")).toBe(false);
    expect(badEmail("")).toBe(false);
  });
  it("refuses what is not one", () => {
    for (const e of ["shop", "a b@example.test", "a@b", "a@b@example.test"]) expect(badEmail(e)).toBe(true);
    for (const w of ["ftp://example.test", "my shop", "localhost", "http://"]) expect(badWebsite(w)).toBe(true);
  });
});
