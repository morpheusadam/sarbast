import { capCall, decStr, intStr, isoDate, useCoreClient } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, Input, Progress, Textarea, useToast } from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";

import { useCoreQuery, useErrorText, workingDate } from "../lib";
import { Panel, Screen, toMinor } from "../ui";
import { GOODS_COLUMNS, goodsRows, groupSales, type SaleRow, SALES_COLUMNS, saleRows } from "./shop-import-rows";
import { foldName } from "./sentence";

const TARGETS = ["goods", "sales"] as const;
type Target = (typeof TARGETS)[number];

function download(name: string, content: string) {
  // The mark at the start makes Excel read Persian and Kurdish letters.
  const url = URL.createObjectURL(new Blob([`\uFEFF${content}\n`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Goods (with prices and what is on the shelf) and past sales from a spreadsheet: a template with the
 * shop's columns, a check of every row, then each row recorded through the same calls the screens use.
 * People and their balances have their own wizard.
 */
export function ShopImportScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const items = useCoreQuery("core.item.list", {});
  const parties = useCoreQuery("core.party.list", { kind: "all" });
  const accounts = useCoreQuery("core.money.accounts", {});
  const [target, setTarget] = useState<Target>("goods");
  const [text, setText] = useState("");
  const [done, setDone] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const titles = (target === "goods" ? GOODS_COLUMNS : SALES_COLUMNS).map((c) => t(`core.shop_import.col.${c}`));
  const goods = target === "goods" ? goodsRows(text, titles) : [];
  const sales = target === "sales" ? saleRows(text, titles, items.data ?? [], workingDate()) : [];
  const rows = target === "goods" ? goods : sales;
  const bad = rows.filter((r) => r.error).length;

  const saveGoods = async () => {
    const unit = baseUnit();
    let saved = 0;
    for (const g of goods.filter((r) => !r.error)) {
      await capCall(client, "core.item.create", {
        name: g.name,
        code: g.code,
        category: "",
        unit: "piece",
        unit_label: g.unit || null,
        price_minor: intStr(toMinor(g.price || "0", unit) ?? "0"),
        cost_minor: intStr(toMinor(g.cost || "0", unit) ?? "0"),
        reorder_level: decStr("0"),
        barcode: g.barcode,
        ...(g.stock ? { opening_qty: decStr(g.stock) } : {}),
      });
      saved += 1;
      setDone(saved);
    }
    return saved;
  };

  const customerId = async (name: string) => {
    const found = parties.data?.find((p) => foldName(p.name) === foldName(name));
    if (found) return found.id;
    const made = await capCall(client, "core.party.create", {
      name,
      kind: "customer",
      phone: "",
      city: "",
      credit_limit_minor: null,
      tax_id: "",
      address: "",
      notes: "",
    });
    return made.id;
  };

  const saveSales = async () => {
    const unit = baseUnit();
    const till = accounts.data?.find((a) => a.kind === "cash");
    const made = new Map<string, string>();
    let saved = 0;
    for (const group of groupSales(sales.filter((r) => !r.error))) {
      const first = group[0] as SaleRow;
      const key = foldName(first.customer);
      const party = key ? (made.get(key) ?? (await customerId(first.customer))) : null;
      if (party) made.set(key, party);
      const lines = group.map((r) => ({
        item_id: r.goodsId,
        qty: decStr(r.qty),
        unit_price_minor: intStr(toMinor(r.price, unit) ?? "0"),
        discount_minor: intStr("0"),
      }));
      // Without a customer the money was taken at the counter; with one the sale stays on their account.
      const total = group.reduce((sum, r) => {
        const [whole = "0", frac = ""] = r.qty.split(".");
        const thousandths = BigInt(whole) * 1000n + BigInt(frac.padEnd(3, "0").slice(0, 3));
        return sum + (BigInt(toMinor(r.price, unit) ?? "0") * thousandths) / 1000n;
      }, 0n);
      await capCall(client, "core.invoice.save", {
        kind: "sale",
        date: isoDate(first.date),
        party_id: party ?? "",
        walk_in: !party,
        due_date: isoDate(first.date),
        notes: "",
        post: true,
        ...(party || !till
          ? {}
          : { payments: [{ account_id: till.id, amount_minor: intStr(String(total)), method: "cash" }] }),
        lines,
      });
      saved += group.length;
      setDone(saved);
    }
    return saved;
  };

  const run = async () => {
    setBusy(true);
    setDone(0);
    try {
      const saved = target === "goods" ? await saveGoods() : await saveSales();
      toast.add({ title: t("core.shop_import.done", { count: fmt.number(String(saved)) }), type: "success" });
      setText("");
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
      await queryClient.invalidateQueries({ queryKey: ["cap"] });
    }
  };

  return (
    <Screen title={t("core.shop_import.title")} description={t("core.shop_import.hint")} wide={false}>
      <Panel>
        <div className="flex flex-col gap-3" data-testid="shop-import">
          <div className="flex flex-wrap gap-2">
            {TARGETS.map((k) => (
              <Button
                key={k}
                variant={target === k ? "default" : "outline"}
                aria-pressed={target === k}
                className="max-md:min-h-11"
                data-testid={`shop-import-${k}`}
                onClick={() => {
                  setTarget(k);
                  setDone(null);
                }}
              >
                {t(`core.shop_import.target.${k}`)}
              </Button>
            ))}
            <Button variant="ghost" className="max-md:min-h-11" render={<Link to="/import-wizard" />}>
              {t("core.shop_import.people")}
            </Button>
          </div>
          <Button
            variant="outline"
            className="self-start max-md:min-h-11"
            data-testid="shop-import-template"
            onClick={() => download(`${target}.csv`, titles.join(","))}
          >
            <Download aria-hidden />
            {t("core.shop_import.template")}
          </Button>
          <Input
            type="file"
            accept=".csv,.tsv,.txt"
            aria-label={t("core.shop_import.file")}
            onChange={(e) => void e.target.files?.[0]?.text().then(setText)}
          />
          <Textarea
            rows={6}
            dir="auto"
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t("core.shop_import.paste")}
            placeholder={t("core.shop_import.paste")}
            data-testid="shop-import-text"
          />
          {rows.length ? (
            <ul className="flex max-h-72 flex-col divide-y overflow-auto" data-testid="shop-import-rows">
              {rows.slice(0, 100).map((r, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-3 py-1 text-small">
                  <span className="min-w-0 flex-1 truncate">{"name" in r ? r.name : `${r.goods} × ${r.qty}`}</span>
                  <span className="tabular-nums">{r.price ? fmt.number(r.price) : ""}</span>
                  {r.error ? <span className="text-destructive">{t(`core.shop_import.error.${r.error}`)}</span> : null}
                </li>
              ))}
            </ul>
          ) : null}
          {bad ? (
            <p className="text-small">{t("core.shop_import.skipped", { count: fmt.number(String(bad)) })}</p>
          ) : null}
          {busy && done !== null ? <Progress value={(done / Math.max(1, rows.length - bad)) * 100} /> : null}
          <Button
            className="self-start max-md:min-h-11"
            disabled={busy || rows.length === bad}
            onClick={() => void run()}
            data-testid="shop-import-run"
          >
            {t("core.shop_import.run", { count: fmt.number(String(rows.length - bad)) })}
          </Button>
        </div>
      </Panel>
    </Screen>
  );
}
