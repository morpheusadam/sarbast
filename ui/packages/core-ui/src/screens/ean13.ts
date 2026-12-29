import { toEan13 } from "../tools";

// the three digit alphabets of EAN-13, seven modules each, and which the left half uses
const L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

const invert = (bits: string) => [...bits].map((b) => (b === "1" ? "0" : "1")).join("");
const right = (d: number) => invert(L[d] ?? "");
const g = (d: number) => [...right(d)].reverse().join("");

/**
 * The 95 modules of an EAN-13 symbol, "1" a bar and "0" a space; null when the value is not a valid
 * thirteen digit code (those are printed as Code 128 instead).
 */
export function ean13Modules(value: string): string | null {
  if (value.length !== 13 || toEan13(value) !== value) return null;
  const digits = [...value].map(Number);
  const [first = 0, ...rest] = digits;
  const parity = PARITY[first] ?? "";
  const left = rest
    .slice(0, 6)
    .map((d, i) => (parity[i] === "G" ? g(d) : (L[d] ?? "")))
    .join("");
  return `101${left}01010${rest.slice(6).map(right).join("")}101`;
}
