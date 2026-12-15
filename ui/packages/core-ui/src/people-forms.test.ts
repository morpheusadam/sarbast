import { PROFILE_FIELDS } from "@sarbast/client-core";
import { describe, expect, it } from "vitest";
import { HINT_ORDER } from "./screens/party-profile";
import { decodePhone, encodePhone, PHONE_LIMITS } from "./screens/phonebook";

describe("phone book rows", () => {
  const full = {
    name: "N".repeat(100),
    tel: "1".repeat(40),
    mobile: "2".repeat(40),
    fax: "3".repeat(40),
    email: "e".repeat(80),
    group: "g".repeat(50),
    address: "a".repeat(200),
  };

  it("cuts every field to its limit and always fits a 300 character note", () => {
    const note = encodePhone(full);
    expect(note.length).toBeLessThanOrEqual(300);
    const back = decodePhone({ name: full.name, note });
    expect(back.tel).toHaveLength(PHONE_LIMITS.tel);
    expect(back.mobile).toHaveLength(PHONE_LIMITS.mobile);
    expect(back.fax).toHaveLength(PHONE_LIMITS.fax);
    expect(back.email).toHaveLength(PHONE_LIMITS.email);
    expect(back.group).toHaveLength(PHONE_LIMITS.group);
    expect(back.address).toHaveLength(PHONE_LIMITS.address);
  });

  it("round-trips a normal row and defaults the group to a dash", () => {
    const row = { name: "Aria", tel: "021 555", mobile: "0912", fax: "", email: "a@b.c", group: "", address: "Tehran" };
    expect(decodePhone({ name: row.name, note: encodePhone(row) })).toEqual({ ...row, group: "-" });
  });

  it("reads a damaged note as an empty row instead of failing", () => {
    expect(decodePhone({ name: "X", note: "{not json" })).toEqual({
      name: "X",
      tel: "",
      mobile: "",
      fax: "",
      email: "",
      group: "-",
      address: "",
    });
  });
});

describe("account hint field order", () => {
  it("lists every field once and only fields the profile really has", () => {
    expect(new Set(HINT_ORDER).size).toBe(HINT_ORDER.length);
    for (const k of HINT_ORDER) expect(PROFILE_FIELDS as readonly string[]).toContain(k);
  });
});
