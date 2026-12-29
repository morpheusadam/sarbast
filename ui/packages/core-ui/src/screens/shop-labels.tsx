import { type Item, parseUserDecimal } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Barcode, Button, Checkbox, EmptyState, Input, PrintPortal, QueryState, useToast } from "@sarbast/ui-kit";
import { useSearch } from "@tanstack/react-router";
import { Printer, Trash2 } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { Panel, Screen, SelectField } from "../ui";
import { ean13Modules } from "./ean13";
import { useStaffReach } from "./staff";

/** Label sizes in millimetres: common rolls print one label a page, sheets fill an A4 page. */
const SIZES = {
  r40x30: { w: 40, h: 30 },
  r50x30: { w: 50, h: 30 },
  r58x40: { w: 58, h: 40 },
  r38x25: { w: 38, h: 25 },
  a4x24: { w: 70, h: 37, cols: 3, rows: 8 },
  a4x44: { w: 52.5, h: 27, cols: 4, rows: 11 },
  a4x65: { w: 38, h: 21.2, cols: 5, rows: 13 },
} as const;
type SizeKey = keyof typeof SIZES;
type Size = { w: number; h: number; cols?: number; rows?: number };

/** More than this at once is a mistake, and too much for one print job. */
const MOST = 2000;
const PREVIEW = 8;
/** A typed count with Persian, Arabic or Latin digits; whole, from 0 to `most`. */
const whole = (text: string, most: number) =>
  Math.min(Math.max(Math.floor(Number(parseUserDecimal(text) ?? "0")), 0), most);
const PARTS = ["name", "price", "code"] as const;
const pageRule = (size: Size) => `@page { size: ${size.cols ? "210mm 297mm" : `${size.w}mm ${size.h}mm`}; margin: 0; }`;

interface Shown {
  name: boolean;
  price: boolean;
  code: boolean;
}

function Bars({ value }: { value: string }) {
  const bits = ean13Modules(value);
  if (!bits) return <Barcode value={value} className="h-full w-full" />;
  const bars = [...bits].map((b, x) => (b === "1" ? `M${x + 7} 0h1v100h-1z` : "")).join("");
  return (
    <svg
      viewBox="0 0 109 100"
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      role="img"
      aria-label={value}
      className="h-full w-full"
    >
      <rect width="109" height="100" fill="#fff" />
      <path d={bars} fill="#000" />
    </svg>
  );
}

/** One label, at its real size; always black on white. */
function Label({ item, size, shown }: { item: Item; size: Size; shown: Shown }) {
  const money = useMoney();
  return (
    <div
      data-testid="label"
      className="flex flex-col items-center justify-between overflow-hidden text-center leading-tight"
      style={{
        width: `${size.w}mm`,
        height: `${size.h}mm`,
        padding: "1.5mm",
        background: "#fff",
        color: "#000",
        fontSize: size.h < 27 ? "7pt" : "9pt",
        breakInside: "avoid",
      }}
    >
      {shown.name ? (
        <span dir="auto" className="line-clamp-2 w-full font-semibold">
          {item.name}
        </span>
      ) : null}
      {item.barcode ? (
        <span className="flex w-full min-h-0 flex-1 flex-col" dir="ltr">
          <span className="min-h-0 flex-1">
            <Bars value={item.barcode} />
          </span>
          {shown.code ? <span>{item.barcode}</span> : null}
        </span>
      ) : null}
      {shown.price ? <span className="font-bold">{money.full(item.price)}</span> : null}
    </div>
  );
}

function Sheets({ labels, size, shown }: { labels: { key: string; item: Item | null }[]; size: Size; shown: Shown }) {
  const per = (size.cols ?? 1) * (size.rows ?? 1);
  const pages: (typeof labels)[] = [];
  for (let i = 0; i < labels.length; i += per) pages.push(labels.slice(i, i + per));
  const sheet = size.cols !== undefined;
  return (
    <div dir="ltr">
      <style>{pageRule(size)}</style>
      {pages.map((page, n) => (
        <div
          key={page[0]?.key}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${size.cols ?? 1}, ${size.w}mm)`,
            alignContent: "center",
            justifyContent: "center",
            height: sheet ? "296mm" : `${size.h}mm`,
            breakAfter: n + 1 < pages.length ? "page" : "auto",
          }}
        >
          {page.map((l) =>
            l.item ? (
              <Label key={l.key} item={l.item} size={size} shown={shown} />
            ) : (
              <div key={l.key} style={{ width: `${size.w}mm`, height: `${size.h}mm` }} />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

/** Barcode labels: pick goods or a purchase, how many of each, the label size, and print. */
export function ShopLabelsScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const address = useSearch({ strict: false }) as { items?: string };
  // purchases are the owner's papers; a seller prints labels but gives no barcodes
  const reach = useStaffReach();
  const mayAssign = !reach || reach.commands.has("barcode-manager");
  const purchases = useCoreQuery("core.invoice.page", { kind: "purchase", limit: 200 }, !reach);
  const assign = useCoreMutation("core.barcode.assign");
  const [copies, setCopies] = useState<ReadonlyMap<string, number>>(
    () =>
      new Map(
        (address.items ?? "")
          .split(",")
          .filter(Boolean)
          .map((id) => [id, 1]),
      ),
  );
  const [purchase, setPurchase] = useState("");
  const bought = useCoreQuery("core.invoice.get", { id: purchase }, Boolean(purchase));
  const ids = [...copies.keys()];
  // only the picked goods are read, never the whole catalogue
  const list = useCoreQuery("core.item.query", { ids, visibility: "all" }, ids.length > 0, true);
  const [added, setAdded] = useState("");
  const [search, setSearch] = useState("");
  const typed = useDeferredValue(search).trim();
  const matches = useCoreQuery("core.item.query", { search: typed, page_size: 8 }, typed.length > 0);
  const [sizeKey, setSize] = useState<SizeKey>("r50x30");
  const [shown, setShown] = useState<Shown>({ name: true, price: true, code: true });
  const [skip, setSkip] = useState(0);

  // a chosen purchase fills the list once, with as many labels as pieces were bought
  if (purchase && purchase !== added && bought.data?.id === purchase) {
    setAdded(purchase);
    const next = new Map(copies);
    for (const l of bought.data.lines)
      if (l.item_id) next.set(l.item_id, (next.get(l.item_id) ?? 0) + Math.max(1, Math.floor(Number(l.qty))));
    setCopies(next);
  }

  const byId = new Map((list.data?.rows ?? []).map((i) => [i.id, i]));
  const rows = [...copies].flatMap(([id, n]) => {
    const item = byId.get(id);
    return item ? [{ item, n }] : [];
  });
  const size: Size = SIZES[sizeKey];
  const total = rows.reduce((s, r) => s + r.n, 0);
  const without = rows.filter((r) => !r.item.barcode);
  const labels: { key: string; item: Item | null }[] = [
    ...Array.from({ length: size.cols ? skip : 0 }, (_, i) => ({ key: `skip-${i}`, item: null })),
    ...rows.flatMap((r) =>
      Array.from({ length: Math.min(r.n, MOST) }, (_, i) => ({ key: `${r.item.id}-${i}`, item: r.item })),
    ),
  ].slice(0, MOST);
  const set = (id: string, n: number | null) => {
    const next = new Map(copies);
    if (n === null) next.delete(id);
    else next.set(id, n);
    setCopies(next);
  };

  return (
    <Screen
      title={t("core.label.title")}
      description={t("core.label.description")}
      actions={
        <Button disabled={!total || total > MOST} onClick={() => window.print()} data-testid="labels-print">
          <Printer aria-hidden />
          {t("core.label.print", { count: fmt.number(total) })}
        </Button>
      }
    >
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <Panel title={t("core.label.goods")}>
          <Input
            type="search"
            className="h-11"
            aria-label={t("core.item.search")}
            placeholder={t("core.item.search")}
            value={search}
            data-testid="labels-search"
            onChange={(e) => setSearch(e.target.value)}
          />
          {typed && matches.data ? (
            <ul className="divide-y rounded-lg border">
              {matches.data.rows.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center justify-between gap-2 px-3 text-start hover:bg-muted"
                    onClick={() => {
                      set(i.id, (copies.get(i.id) ?? 0) + 1);
                      setSearch("");
                    }}
                  >
                    <span>{i.name}</span>
                    <bdi dir="ltr" className="text-caption text-muted-foreground">
                      {i.code}
                    </bdi>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {purchases.data?.rows.length ? (
            <SelectField
              searchable
              label={t("core.label.from_purchase")}
              placeholder={t("core.label.pick_purchase")}
              value={purchase}
              onChange={setPurchase}
              options={purchases.data.rows.map((p) => ({
                value: p.id,
                label: `${p.number} · ${p.party_name} · ${fmt.date(p.date)}`,
              }))}
            />
          ) : null}
          <QueryState
            pending={ids.length > 0 && list.isPending}
            error={list.error ? errorText(list.error) : null}
            onRetry={() => list.refetch()}
            rows={3}
          >
            {rows.length === 0 ? (
              <EmptyState title={t("core.label.empty")} />
            ) : (
              <ul className="divide-y" data-testid="labels-list">
                {rows.map((r) => (
                  <li key={r.item.id} className="flex min-h-14 items-center gap-2">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{r.item.name}</span>
                      <bdi dir="ltr" className="self-start text-caption text-muted-foreground">
                        {r.item.barcode || t("core.label.no_barcode")}
                      </bdi>
                    </span>
                    <Input
                      className="h-11 w-20 text-center"
                      inputMode="numeric"
                      aria-label={t("core.label.copies", { name: r.item.name })}
                      value={String(r.n)}
                      onChange={(e) => set(r.item.id, whole(e.target.value, MOST))}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={t("core.common.remove")}
                      onClick={() => set(r.item.id, null)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
          {total > MOST ? (
            <p role="alert" className="text-small text-warning" data-testid="labels-too-many">
              {t("core.label.too_many", { count: fmt.number(MOST) })}
            </p>
          ) : null}
          {mayAssign && without.length ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2" data-testid="labels-no-barcode">
              <span className="text-small">{t("core.label.without", { count: fmt.number(without.length) })}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={assign.isPending}
                onClick={() =>
                  assign.mutate(
                    { ids: without.map((r) => r.item.id) },
                    { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
                  )
                }
              >
                {t("core.label.assign")}
              </Button>
            </div>
          ) : null}
        </Panel>
        <Panel title={t("core.label.layout")}>
          <SelectField
            label={t("core.label.size")}
            value={sizeKey}
            onChange={(v) => setSize(v as SizeKey)}
            options={(Object.keys(SIZES) as SizeKey[]).map((k) => {
              const s: Size = SIZES[k];
              const values = { w: fmt.number(s.w), h: fmt.number(s.h) };
              return {
                value: k,
                label: s.cols
                  ? t("core.label.sheet", { ...values, count: fmt.number(s.cols * (s.rows ?? 1)) })
                  : t("core.label.roll", values),
              };
            })}
          />
          <div className="flex flex-wrap gap-4">
            {PARTS.map((k) => (
              // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is the control
              <label key={k} className="flex min-h-11 items-center gap-2">
                <Checkbox checked={shown[k]} onCheckedChange={(v) => setShown({ ...shown, [k]: v === true })} />
                {t(`core.label.show.${k}`)}
              </label>
            ))}
          </div>
          {size.cols ? (
            <label className="flex flex-col gap-1.5 text-small font-medium">
              {t("core.label.skip")}
              <Input
                className="h-11 w-24"
                inputMode="numeric"
                value={String(skip)}
                onChange={(e) => setSkip(whole(e.target.value, size.cols! * (size.rows ?? 1) - 1))}
              />
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2 rounded-lg bg-muted p-3" dir="ltr" data-testid="labels-preview">
            {labels
              .filter((l) => l.item)
              .slice(0, PREVIEW)
              .map((l) => (l.item ? <Label key={l.key} item={l.item} size={size} shown={shown} /> : null))}
          </div>
        </Panel>
      </div>
      {total && total <= MOST ? (
        <PrintPortal>
          <Sheets labels={labels} size={size} shown={shown} />
        </PrintPortal>
      ) : null}
    </Screen>
  );
}
