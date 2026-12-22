import { describe, expect, it } from "vitest";
import { ayarToPurity } from "./lib";

describe("ayarToPurity (spreadsheet ayar entry)", () => {
  it.each([
    ["18", "750"],
    ["18k", "750"],
    ["۲۱", "875"],
    ["24 عیار", "1000"],
    ["22", "916.7"],
    ["14", "583.3"],
    ["9", "375"],
    ["750", "750"],
    ["۹۱۶", "916"],
  ])("%s -> %s", (t, want) => expect(ayarToPurity(t)).toBe(want));
  it.each([["abc"], [""], ["0"], ["18.5"]])("%s is not an ayar", (t) => expect(ayarToPurity(t)).toBeNull());
});
