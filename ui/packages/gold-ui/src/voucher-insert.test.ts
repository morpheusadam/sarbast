import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { insertVoucher } from "./lib";

const doc = (id: string) => ({ id, number: `GV-${id}` });

describe("RD-6: a saved voucher shows in the cached list at once", () => {
  it("is put first in the unfiltered list, once, and a filtered list is left to the refetch", () => {
    const qc = new QueryClient();
    qc.setQueryData(["cap", "gold.voucher.list", "{}"], [doc("1"), doc("2")]);
    qc.setQueryData(["cap", "gold.voucher.list", '{"number":"x"}'], [doc("1")]);
    insertVoucher(qc, { id: "3", number: "GV-3", voucher: doc("3") });
    insertVoucher(qc, { id: "3", number: "GV-3", voucher: doc("3") });
    const all = qc.getQueryData<{ id: string }[]>(["cap", "gold.voucher.list", "{}"]);
    expect(all?.map((v) => v.id)).toEqual(["3", "1", "2"]);
    expect(qc.getQueryData<unknown[]>(["cap", "gold.voucher.list", '{"number":"x"}'])).toHaveLength(1);
  });

  it("ignores a reply without a document and an uncached list", () => {
    const qc = new QueryClient();
    insertVoucher(qc, { id: "9", number: "GV-9" });
    insertVoucher(qc, { id: "9", number: "GV-9", voucher: doc("9") });
    expect(qc.getQueryData(["cap", "gold.voucher.list", "{}"])).toBeUndefined();
  });
});
