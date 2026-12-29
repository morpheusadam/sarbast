import { capCall, decStr, intStr, isoDate, useCoreClient } from "@sarbast/client-core";
import { baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, Input, Progress, Textarea, useToast } from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";

import { useCoreQuery, useErrorText, workingDate } from "../lib";
import { Panel, Screen, toMinor } from "../ui";
import {
  GOODS_COLUMNS,
  type GoodsRow,
  goodsRows,
  groupSales,
  type SaleRow,
  SALES_COLUMNS,
  saleRows,
  textOf,
} from "./shop-import-rows";
import { cartTotal } from "./counter-math";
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
  const settings = useCoreQuery("core.settings.get", {});
  const [target, setTarget] = useState<Target>("goods");
  const [text, setText] = useState("");
  const [done, setDone] = useState<{ saved: number; of: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const titles = (target === "goods" ? GOODS_COLUMNS : SALES_COLUMNS).map((c) => t(`core.shop_import.col.${c}`));
  const goods = target === "goods" ? goodsRows(text, titles) : [];
  const sales = target === "sales" ? saleRows(text, titles, items.data ?? [], workingDate()) : [];
  const rows = target === "goods" ? goods : sales;
  const bad = rows.filter((r) => r.error).length;

  // Saved rows leave the box at once, so a second press never records them again.
  const tracker = () => {
    const saved = new Set<GoodsRow | SaleRow>();
    let current = "";
    return {
      count: () => fmt.number(String(saved.size)),
      at: (row: string) => {
        current = row;
      },
      current: () => current,
      mark: (group: readonly (GoodsRow | SaleRow)[]) => {
        for (const r of group) saved.add(r);
        setText(textOf(rows.filter((r) => !saved.has(r))));
        setDone({ saved: saved.size, of: rows.length - bad });
      },
    };
  };
  type Tracker = ReturnType<typeof tracker>;

  const saveGoods = async (run: Tracker) => {
    const unit = baseUnit();
    for (const g of goods.filter((r) => !r.error)) {
      run.at(g.name);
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
      run.mark([g]);
    }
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

  const saveSales = async (run: Tracker) => {
    const unit = baseUnit();
    const till = accounts.data?.find((a) => a.kind === "cash" && a.balance.unit === unit);
    const companyTax = settings.data?.profile.tax_rate_pct ?? "0";
    const made = new Map<string, string>();
    for (const group of groupSales(sales.filter((r) => !r.error))) {
      const first = group[0] as SaleRow;
      run.at(`${first.goods} ${first.customer}`.trim());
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
      // Tax is on top, as the server adds it.
      const { total } = cartTotal(
        group.map((r) => ({ item: r.goodsId, qty: r.qty, price: toMinor(r.price, unit) ?? "0" })),
        group.map((r) => items.data?.find((i) => i.id === r.goodsId)?.tax_rate ?? companyTax),
      );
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
      run.mark(group);
    }
  };

  const importAll = async () => {
    const run = tracker();
    setBusy(true);
    setDone({ saved: 0, of: rows.length - bad });
    try {
      await (target === "goods" ? saveGoods(run) : saveSales(run));
      toast.add({ title: t("core.shop_import.done", { count: run.count() }), type: "success" });
      setText("");
    } catch (e) {
      toast.add({
        title: t("core.shop_import.stopped", { row: run.current(), count: run.count() }),
        description: errorText(e),
        type: "error",
      });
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
            disabled={busy}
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
          {busy && done !== null ? <Progress value={(done.saved / Math.max(1, done.of)) * 100} /> : null}
          <Button
            className="self-start max-md:min-h-11"
            disabled={busy || rows.length === bad || !items.data || !accounts.data || !settings.data}
            onClick={() => void importAll()}
            data-testid="shop-import-run"
          >
            {t("core.shop_import.run", { count: fmt.number(String(rows.length - bad)) })}
          </Button>
        </div>
      </Panel>
    </Screen>
  );
}
