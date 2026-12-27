import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  ean13Check,
  isValidEan13,
  parseEmbedded,
  resolveScan,
  type ScanItem,
  WedgeDetector,
} from "./barcode-scan";

const withCheck = (first12: string) => first12 + ean13Check(first12);
const items: ScanItem[] = [
  { id: "a", barcode: "6221234567890", unit: "piece", active: true },
  { id: "k", barcode: "2100001", unit: "kg", active: true },
  { id: "g", barcode: "2100002", unit: "gram", active: true },
  { id: "p", barcode: "2100003", unit: "piece", active: true },
  { id: "x", barcode: "2100009", unit: "gram", active: false },
];

describe("EAN-13", () => {
  it("computes and validates the check digit", () => {
    expect(ean13Check("400638133393")).toBe("1");
    expect(isValidEan13("4006381333931")).toBe(true);
    expect(isValidEan13("4006381333932")).toBe(false);
    expect(isValidEan13("12345")).toBe(false);
  });
  it("splits a weight code", () => {
    const code = withCheck("210000100250");
    expect(parseEmbedded(code, DEFAULT_LAYOUT)).toEqual({ key: "2100001", value: "250" });
    expect(parseEmbedded(withCheck("500000100250"), DEFAULT_LAYOUT)).toBeNull();
    expect(parseEmbedded("2100001002500", DEFAULT_LAYOUT)).toBeNull();
  });
  it("follows a layout with 4 item digits", () => {
    const layout = { ...DEFAULT_LAYOUT, itemDigits: 4 };
    expect(parseEmbedded(withCheck("210001002500"), layout)).toEqual({ key: "210001", value: "2500" });
  });
});

describe("resolveScan", () => {
  it("matches an exact barcode first", () => {
    const r = resolveScan(" 6221234567890 ", items, DEFAULT_LAYOUT);
    expect(r).toMatchObject({ type: "found", item: { id: "a" } });
    expect((r as { qty?: string }).qty).toBeUndefined();
  });
  it("reads grams for a gram item and kilograms for a kg item", () => {
    expect(resolveScan(withCheck("210000200250"), items, DEFAULT_LAYOUT)).toMatchObject({
      item: { id: "g" },
      qty: "250",
    });
    expect(resolveScan(withCheck("210000101250"), items, DEFAULT_LAYOUT)).toMatchObject({
      item: { id: "k" },
      qty: "1.25",
    });
    expect(resolveScan(withCheck("210000100050"), items, DEFAULT_LAYOUT)).toMatchObject({
      item: { id: "k" },
      qty: "0.05",
    });
  });
  it("reads a price when the layout says so", () => {
    const layout = { ...DEFAULT_LAYOUT, kind: "price" as const };
    expect(resolveScan(withCheck("210000302500"), items, layout)).toMatchObject({
      item: { id: "p" },
      priceMinor: "2500",
    });
  });
  it("reports unknown and inactive codes with what to store", () => {
    expect(resolveScan("999", items, DEFAULT_LAYOUT)).toEqual({ type: "missing", code: "999", barcode: "999" });
    expect(resolveScan(withCheck("210000900100"), items, DEFAULT_LAYOUT)).toMatchObject({
      type: "missing",
      barcode: "2100009",
    });
  });
});

describe("WedgeDetector", () => {
  const feed = (d: WedgeDetector, text: string, start: number, gap: number) => {
    let t = start;
    for (const ch of text) {
      d.push(ch, t);
      t += gap;
    }
    return d.push("Enter", t);
  };
  it("accepts a fast burst closed by Enter", () => {
    expect(feed(new WedgeDetector(), "6221234567890", 0, 5)).toBe("6221234567890");
  });
  it("ignores slow human typing and short bursts", () => {
    expect(feed(new WedgeDetector(), "6221234567890", 0, 200)).toBeNull();
    expect(feed(new WedgeDetector(), "12", 0, 5)).toBeNull();
  });
  it("drops a burst broken by a non-character key", () => {
    const d = new WedgeDetector();
    d.push("1", 0);
    d.push("2", 5);
    d.push("Tab", 8);
    d.push("3", 10);
    expect(d.push("Enter", 12)).toBeNull();
  });
});
