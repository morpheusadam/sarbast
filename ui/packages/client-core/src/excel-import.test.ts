import { describe, expect, it } from "vitest";
import { baseName, bytesToB64 } from "./excel-import";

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
