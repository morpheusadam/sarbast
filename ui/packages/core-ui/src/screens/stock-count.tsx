import {
  decAdd,
  decCmp,
  decIsZero,
  decStr,
  decSub,
  parseUserDecimal,
  type StockCountLine,
  toUserDecimal,
} from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  Input,
  matchesText,
  matchKey,
  NumberInput,
  Progress,
  QueryState,
  StatusChip,
  useToast,
} from "@sarbast/ui-kit";
import { Camera, Delete, Save, ScanBarcode } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop, warehouseName } from "../shop";
import { Panel, Screen } from "../ui";
import { CameraScan } from "./camera-scan";
import { countedByCode } from "./count-scan";
import { useWarehouses, WarehousePicker } from "./warehouses";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0"] as const;
const LISTED = 100;

/** Counted against system: a signed difference, or "matches". */
function Difference({ counted, expected }: { counted: string | null; expected: string }) {
  const t = useT();
  const fmt = useFormat();
  if (counted === null) return null;
  const diff = decSub(counted, expected);
  if (decIsZero(diff)) return <StatusChip tone="posted">{t("core.stockcount.match")}</StatusChip>;
  return (
    <StatusChip tone={diff.startsWith("-") ? "loss" : "profit"}>
      <bdi dir="ltr">
        {diff.startsWith("-") ? "" : "+"}
        {fmt.number(diff)}
      </bdi>
    </StatusChip>
  );
}

/** Large keypad for the chosen line: digits, step down and up. */
function Keypad({
  line,
  value,
  onChange,
  onDone,
}: {
  line: StockCountLine;
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  // The first digit after choosing a line replaces the old count.
  const [fresh, setFresh] = useState(true);
  const counted = parseUserDecimal(value);

  const type = (key: string) => {
    const base = fresh ? "" : value;
    if (key === "." && base.includes(".")) return;
    onChange(key === "." && !base ? "0." : `${base}${key}`);
    setFresh(false);
  };
  const step = (by: "1" | "-1") => {
    const next = decAdd(counted ?? "0", by);
    onChange(decCmp(next, "0") < 0 ? "0" : next);
    setFresh(false);
  };

  return (
    <Panel testId="stockcount-keypad">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{line.name}</span>
          <span className="text-caption text-muted-foreground">
            <bdi dir="ltr">{line.code}</bdi> · {t("core.stockcount.expected", { qty: fmt.number(line.expected) })}{" "}
            {t(`core.unit.${line.unit}`)}
          </span>
        </span>
        <Difference counted={counted} expected={line.expected} />
      </div>
      <output dir="ltr" className="block rounded-lg border p-3 text-center text-h2 tabular-nums">
        {value || "—"}
      </output>
      <div dir="ltr" className="grid grid-cols-3 gap-2">
        {DIGITS.map((d) => (
          <Button key={d} variant="outline" className="h-14 text-h3" onClick={() => type(d)}>
            {d}
          </Button>
        ))}
        <Button
          variant="outline"
          className="h-14"
          aria-label={t("core.stockcount.erase")}
          onClick={() => {
            onChange(fresh ? "" : value.slice(0, -1));
            setFresh(false);
          }}
        >
          <Delete aria-hidden />
        </Button>
      </div>
      <div dir="ltr" className="grid grid-cols-2 gap-2">
        <Button
          variant="secondary"
          className="h-14 text-h3"
          aria-label={t("core.stockcount.minus")}
          onClick={() => step("-1")}
        >
          {fmt.number("-1")}
        </Button>
        <Button
          variant="secondary"
          className="h-14 text-h3"
          aria-label={t("core.stockcount.plus")}
          onClick={() => step("1")}
        >
          {`+${fmt.number("1")}`}
        </Button>
      </div>
      <Button className="h-12" onClick={onDone}>
        {t("core.stockcount.next")}
      </Button>
    </Panel>
  );
}

/** Physical stock count: scan or search, type what is on the shelf, post the differences as one adjustment. */
export function StockCountScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const shop = useShop();
  const { main } = useWarehouses();
  const [picked, setWarehouse] = useState("");
  const warehouse = picked || main?.id;
  const count = useCoreQuery("core.stockcount.get", { warehouse_id: warehouse });
  const items = useCoreQuery("core.item.list", {});
  const save = useCoreMutation("core.stockcount.save");
  const [values, setValues] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const lines = useMemo(() => count.data?.lines ?? [], [count.data]);
  const goods = useMemo(() => new Map((items.data ?? []).map((i) => [i.id, i])), [items.data]);
  /** The item's own barcode and the one on its pack. */
  const codesOf = (id: string) => [goods.get(id)?.barcode, goods.get(id)?.pack?.barcode].filter(Boolean) as string[];
  const valueOf = (l: StockCountLine): string => values[l.item_id] ?? (l.counted ? toUserDecimal(l.counted) : "");
  const counted = lines.map((l) => ({ line: l, qty: parseUserDecimal(valueOf(l)) }));
  const done = counted.filter((c) => c.qty !== null).length;
  const differences = counted.filter((c) => c.qty !== null && !decIsZero(decSub(c.qty, c.line.expected))).length;
  const differs = (l: StockCountLine) => {
    const qty = parseUserDecimal(valueOf(l));
    return qty !== null && !decIsZero(decSub(qty, l.expected));
  };
  const shown = lines.filter(
    (l) =>
      (!onlyDiff || differs(l)) &&
      (!filter || matchesText(`${l.name} ${l.code} ${codesOf(l.item_id).join(" ")}`, filter)),
  );
  // a shop may have thousands of goods: it sees the first ones and finds the rest by scanning
  const listed = shop ? shown.slice(0, LISTED) : shown;
  const active = lines.find((l) => l.item_id === activeId);
  const setValue = (id: string, value: string) => setValues((v) => ({ ...v, [id]: value }));

  // A scanner types the code and presses Enter: an exact code or barcode wins, else the only match.
  const onScan = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const q = filter.trim().toLowerCase();
    if (!q) return;
    const hit = countedByCode(lines, goods, q)?.line ?? (shown.length === 1 ? shown[0] : undefined);
    if (!hit) return;
    setActiveId(hit.item_id);
    setFilter("");
  };

  // on a phone every read of the camera is one more piece on the shelf
  const onCamera = (code: string) => {
    const found = countedByCode(lines, goods, code);
    if (!found) {
      toast.add({ title: t("core.stockcount.unknown_code", { code }), type: "error" });
      return;
    }
    const hit = found.line;
    // a pack's code stands for every piece in it
    const qty = decAdd(parseUserDecimal(valueOf(hit)) ?? "0", found.pieces);
    setActiveId(hit.item_id);
    setValue(hit.item_id, qty);
    navigator.vibrate?.(80);
    toast.add({ title: t("core.stockcount.scanned", { name: hit.name, qty: fmt.number(qty) }), type: "success" });
  };

  const run = (post: boolean) => {
    if (save.isPending || (post && done === 0)) return;
    const payload = counted.flatMap((c) =>
      c.qty === null ? [] : [{ item_id: c.line.item_id, counted: decStr(c.qty) }],
    );
    save.mutate(
      { lines: payload, post, warehouse_id: warehouse },
      {
        onSuccess: () => {
          if (post) {
            setValues({});
            setActiveId(null);
          }
          toast.add({
            title: t(post ? "core.stockcount.posted_toast" : "core.stockcount.saved_toast"),
            type: "success",
          });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const post = matchKey(e, "post");
      if (!post && !matchKey(e, "save")) return;
      e.preventDefault();
      run(post);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <Screen
      title={t("core.stockcount.title")}
      description={t("core.stockcount.description")}
      actions={
        <>
          <Button variant="outline" onClick={() => run(false)} disabled={save.isPending}>
            <Save aria-hidden />
            {t("core.stockcount.save")}
          </Button>
          <Button onClick={() => run(true)} disabled={save.isPending || done === 0}>
            {t("core.stockcount.post")}
          </Button>
        </>
      }
    >
      <WarehousePicker
        className="max-w-xs"
        value={warehouse ?? ""}
        onChange={(id) => {
          setValues({});
          setActiveId(null);
          setWarehouse(id);
        }}
      />
      <QueryState
        pending={count.isPending}
        error={count.error ? errorText(count.error) : null}
        onRetry={() => count.refetch()}
        rows={8}
      >
        <div className={active ? "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" : undefined}>
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-small text-muted-foreground">
                {t("core.stockcount.progress", { done: fmt.number(done), total: fmt.number(lines.length) })} ·{" "}
                {t("core.stockcount.differences", { count: fmt.number(differences) })}
              </span>
              <span className="flex w-full items-center gap-2 md:w-80">
                <ScanBarcode aria-hidden className="size-4 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  type="search"
                  autoFocus
                  aria-label={t("core.stockcount.scan")}
                  placeholder={t("core.stockcount.scan")}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={onScan}
                />
              </span>
            </div>
            {shop ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" aria-pressed={camera} onClick={() => setCamera(!camera)}>
                  <Camera aria-hidden />
                  {t("core.stockcount.camera")}
                </Button>
                <Button
                  variant={onlyDiff ? "secondary" : "outline"}
                  aria-pressed={onlyDiff}
                  data-testid="stockcount-only-diff"
                  onClick={() => setOnlyDiff(!onlyDiff)}
                >
                  {t("core.stockcount.only_differences")}
                </Button>
              </div>
            ) : null}
            {camera ? <CameraScan onCode={onCamera} /> : null}
            <Progress
              value={lines.length ? (done / lines.length) * 100 : 0}
              aria-label={t("core.stockcount.progress_label")}
            />
            <ul className="flex flex-col divide-y" data-testid="stockcount-lines">
              {listed.map((l) => (
                <li
                  key={l.item_id}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-md px-2 py-2 ${l.item_id === activeId ? "bg-muted" : ""}`}
                >
                  <button
                    type="button"
                    className="flex min-h-11 min-w-0 flex-1 flex-col items-start text-start"
                    aria-pressed={l.item_id === activeId}
                    onClick={() => setActiveId(l.item_id)}
                  >
                    <span className="max-w-full truncate font-medium">{l.name}</span>
                    <span className="text-caption text-muted-foreground">
                      <bdi dir="ltr">{l.code}</bdi> · {t("core.stockcount.expected", { qty: fmt.number(l.expected) })}{" "}
                      {t(`core.unit.${l.unit}`)}
                    </span>
                  </button>
                  <span className="flex items-center gap-3">
                    <Difference counted={parseUserDecimal(valueOf(l))} expected={l.expected} />
                    <NumberInput
                      aria-label={t("core.stockcount.counted_for", { item: l.name })}
                      inputMode="decimal"
                      dir="ltr"
                      className="w-24 text-end"
                      spreadsheet="number"
                      value={valueOf(l)}
                      onValueChange={(v) => setValue(l.item_id, v)}
                    />
                  </span>
                </li>
              ))}
            </ul>
            {shown.length === 0 ? <p className="text-muted-foreground">{t("core.item.empty")}</p> : null}
            {listed.length < shown.length ? (
              <p className="text-small text-muted-foreground">
                {t("core.stockcount.more", { count: fmt.number(shown.length - listed.length) })}
              </p>
            ) : null}
          </Panel>
          {active ? (
            <div className="order-first lg:sticky lg:top-4 lg:order-none">
              <Keypad
                key={active.item_id}
                line={active}
                value={valueOf(active)}
                onChange={(v) => setValue(active.item_id, v)}
                onDone={() => {
                  setActiveId(null);
                  searchRef.current?.focus();
                }}
              />
            </div>
          ) : null}
        </div>
      </QueryState>
      {shop ? <CountHistory /> : null}
    </Screen>
  );
}

/** Counts and corrections already in the books, newest first. */
function CountHistory() {
  const t = useT();
  const fmt = useFormat();
  const past = useCoreQuery("core.stockcount.list", {}).data ?? [];
  if (past.length === 0) return null;
  return (
    <Panel title={t("core.stockcount.history")} testId="stockcount-history">
      <ul className="flex flex-col divide-y">
        {past.slice(0, 20).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-small">
            <span className="font-medium">{fmt.date(c.date)}</span>
            <span className="min-w-0 flex-1 truncate">{c.reason}</span>
            <span className="text-muted-foreground">
              {warehouseName({ name: c.warehouse_name }, t)} ·{" "}
              {t("core.stockcount.history_items", { count: fmt.number(c.items) })}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
