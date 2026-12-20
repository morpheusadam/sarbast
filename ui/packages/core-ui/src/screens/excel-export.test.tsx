import { describe, expect, it } from "vitest";
import { b64ToBytes, exportRequest } from "./excel-export";

describe("excel export", () => {
  it("decodes the zip sent as base64", () => {
    const bytes = b64ToBytes(btoa("PK\u0003\u0004ok"));
    expect(bytes.length).toBe(6);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });
  it("asks for a zip in the screen language", () => {
    expect(exportRequest("fa")).toEqual({ locale: "fa", as: "zip" });
  });
});
