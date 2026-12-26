import { describe, expect, it } from "vitest";
import { filterSearchSelect, toLookupOptions } from "./search-select";

const options = [
  { value: "1", label: "علی کریمی", search: "09121234567" },
  { value: "2", label: "محمد كاظمي" },
  { value: "3", label: "Ahmad Noori" },
];

describe("SearchSelect filtering", () => {
  it("matches ی/ي and ک/ك spellings both ways", () => {
    expect(filterSearchSelect(options, "كريمي").map((o) => o.value)).toEqual(["1"]);
    expect(filterSearchSelect(options, "کاظمی").map((o) => o.value)).toEqual(["2"]);
  });
  it("matches Persian and Arabic digits against the search text", () => {
    expect(filterSearchSelect(options, "۰۹۱۲۱").map((o) => o.value)).toEqual(["1"]);
    expect(filterSearchSelect(options, "٠٩١٢١").map((o) => o.value)).toEqual(["1"]);
  });
  it("is case-insensitive and shows everything for an empty query", () => {
    expect(filterSearchSelect(options, "ahmad")).toHaveLength(1);
    expect(filterSearchSelect(options, "")).toHaveLength(3);
  });
  it("maps native options to one-column lookup rows", () => {
    expect(toLookupOptions(options)[2]).toEqual({
      id: "3",
      label: "Ahmad Noori",
      search: undefined,
      cells: ["Ahmad Noori"],
    });
  });
});
