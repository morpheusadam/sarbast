import { type DecStr, decStr } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { assayChange } from "./assay-math";

const d = (x: string): DecStr => decStr(x);

/** Exam row 115: the answer 720 against a declared 721.5 shows the difference before it is saved. */
describe("assay result difference", () => {
  it("is negative when the lab finds less than was declared", () => {
    expect(assayChange(d("100"), d("720"), d("72.150"))).toBe("-0.150");
  });
  it("is zero when the answer matches the declaration", () => {
    expect(assayChange(d("100"), d("721.5"), d("72.150"))).toBe("0.000");
  });
});
