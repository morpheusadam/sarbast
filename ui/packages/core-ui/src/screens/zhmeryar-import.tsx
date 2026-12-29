import {
  CapabilityError,
  capQuery,
  type DecStr,
  type ImportReport,
  type ImportShop,
  type ImportStatus,
  type IntStr,
  useCoreClient,
} from "@sarbast/client-core";
import { type MessageKey, useFormat, useT } from "@sarbast/i18n";
import { Button, cn, StatusChip, useToast } from "@sarbast/ui-kit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeftRight, CircleCheck, FileUp, Store, TriangleAlert, UserPlus } from "lucide-react";
import { useRef, useState } from "react";
import { useCoreMutation, useDynamicT, useErrorText, useMoney } from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";

/** The server takes 64 MiB a call, base64 included; a packed backup is about a tenth of its text. */
const MAX_PACKED_BYTES = 45 * 1024 * 1024;
const HOW = ["open", "menu", "file", "here"] as const;
const COUNTS = [
  "customers",
  "products",
  "warehouses",
  "sales",
  "purchases",
  "payments",
  "expenses",
  "accounts",
  "journals",
] as const;
const SUMS = ["owed_by_customers", "owed_on_purchases", "sales", "purchases"] as const;
const PARTS = ["customers", "stock", "accounts"] as const;

/** The file as base64, packed first when it is plain text: a backup shrinks to about a tenth. */
async function packed(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const zipped = head[0] === 0x1f && head[1] === 0x8b;
  const blob = zipped ? file : await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  if (blob.size > MAX_PACKED_BYTES) return null;
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

type Read = { token: string; shops: ImportShop[] };

/** The run under way, remembered in this tab so that a reload finds it again. */
type Run = { token: string; shop_id: string; rate: string };
const RUN_KEY = "sarbast.import.run";

export function pendingImport(): Run | null {
  return JSON.parse(sessionStorage.getItem(RUN_KEY) ?? "null") as Run | null;
}

/** Where the owner goes next: the shop itself, or a settings section. */
type ImportNext = "users" | "company" | undefined;

/**
 * Take over a Zhmeryar shop: choose the file, see what is in it, say yes, then see both sets of
 * books compared. `prepare` runs before the books are written (first setup makes the company there).
 */
export function ZhmeryarImport({
  prepare,
  onDone,
}: {
  prepare?: (shop: ImportShop) => Promise<unknown>;
  onDone: (next: ImportNext) => void;
}) {
  const t = useT();
  const toast = useToast();
  const queries = useQueryClient();
  const errorText = useErrorText();
  const read = useCoreMutation("core.zhmeryar.read");
  const commit = useCoreMutation("core.zhmeryar.commit");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Read | null>(null);
  const [shopId, setShopId] = useState("");
  const [rate, setRate] = useState("");
  const [run, setRun] = useState(pendingImport);
  // the company is made once, also when the books have to be sent again
  const prepared = useRef(run !== null);
  const status = useImportStatus(run?.token ?? "");
  const shop = found?.shops.find((s) => s.id === shopId);

  const pick = async (file: File) => {
    setBusy(true);
    try {
      const data = await packed(file);
      if (data === null) {
        toast.add({ title: t("core.zhmeryar.too_big"), type: "error" });
        return;
      }
      const r = await read.mutateAsync({ data });
      setFound(r);
      setShopId(r.shops[0]?.id ?? "");
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
    }
  };
  const keep = (next: Run | null) => {
    if (next) sessionStorage.setItem(RUN_KEY, JSON.stringify(next));
    else sessionStorage.removeItem(RUN_KEY);
    setRun(next);
  };
  const start = async (accept: boolean) => {
    const next = run ?? (found && shop ? { token: found.token, shop_id: shop.id, rate: rate.trim() } : null);
    if (!next) return;
    setBusy(true);
    try {
      if (!prepared.current && shop) await prepare?.(shop);
      prepared.current = true;
      await commit.mutateAsync({
        token: next.token,
        shop_id: next.shop_id,
        unknown_name: t("core.zhmeryar.unknown_payer"),
        ...(next.rate ? { rate: next.rate } : {}),
        ...(accept ? { accept } : {}),
      });
      keep(next);
      if (run) await status.refetch();
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
    }
  };
  const again = () => {
    keep(null);
    setFound(null);
  };

  const finish = (next: ImportNext) => {
    // every list and figure changed at once
    void queries.invalidateQueries();
    keep(null);
    onDone(next);
  };

  if (run && status.isError) {
    // the server forgets its runs when it restarts
    const gone = status.error instanceof CapabilityError && status.error.envelope.code === "import.gone";
    return (
      <Panel testId="import-lost">
        <p role="alert" className="flex items-start gap-2 font-semibold text-destructive">
          <TriangleAlert aria-hidden className="mt-1 size-5 shrink-0" />
          {gone ? t("core.zhmeryar.lost") : errorText(status.error)}
        </p>
        <div>
          <Button onClick={gone ? again : () => void status.refetch()} data-testid="import-retry">
            {t(gone ? "core.zhmeryar.choose_again" : "core.zhmeryar.retry")}
          </Button>
        </div>
      </Panel>
    );
  }
  const now = run ? status.data : undefined;
  if (run && (!now || now.state === "running" || now.state === "ready")) return <Working at={now} />;
  if (now?.report && (now.state === "done" || now.state === "differences"))
    return (
      <Outcome
        report={now.report}
        saved={now.state === "done"}
        busy={busy}
        onAccept={() => void start(true)}
        onAgain={again}
        onDone={finish}
      />
    );
  if (now?.state === "failed")
    return (
      <Panel testId="import-failed">
        <p role="alert" className="flex items-start gap-2 font-semibold text-destructive">
          <TriangleAlert aria-hidden className="mt-1 size-5 shrink-0" />
          <ServerReason code={now.error?.code ?? ""} />
        </p>
        <p className="text-small text-muted-foreground">{t("core.zhmeryar.nothing_saved")}</p>
        <div>
          <Button onClick={() => keep(null)}>{t("core.zhmeryar.back")}</Button>
        </div>
      </Panel>
    );
  if (found && shop)
    return (
      <Preview
        shops={found.shops}
        shop={shop}
        onShop={setShopId}
        rate={rate}
        onRate={setRate}
        busy={busy}
        onBack={again}
        onStart={() => void start(false)}
      />
    );
  return <Choose busy={busy} onPick={(f) => void pick(f)} />;
}

function useImportStatus(token: string) {
  return useQuery({
    ...capQuery(useCoreClient(), "core.zhmeryar.status", { token }),
    enabled: token !== "",
    refetchInterval: (q) =>
      q.state.status !== "error" && (!q.state.data || q.state.data.state === "running") ? 700 : false,
  });
}

function ServerReason({ code }: { code: string }) {
  const t = useT();
  const dt = useDynamicT();
  const key = `core.error.${code}`;
  const text = dt(key);
  return <span>{text === key.split(".").pop() ? t("core.error.generic") : text}</span>;
}

function Choose({ busy, onPick }: { busy: boolean; onPick: (f: File) => void }) {
  const t = useT();
  const fmt = useFormat();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title={t("core.zhmeryar.how.title")}>
        <ol className="flex flex-col gap-3">
          {HOW.map((h, n) => (
            <li key={h} className="flex items-start gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-caption font-semibold">
                {fmt.number(String(n + 1))}
              </span>
              <span className="pt-0.5 text-small">{t(`core.zhmeryar.how.${h}`)}</span>
            </li>
          ))}
        </ol>
        <p className="text-caption text-muted-foreground">{t("core.zhmeryar.how.old")}</p>
      </Panel>
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f && !busy) onPick(f);
        }}
        data-testid="import-choose"
        className={cn(
          "flex min-h-56 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed bg-card p-6 text-center transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          over ? "border-primary bg-accent" : "border-border hover:border-primary/60 hover:bg-accent/40",
        )}
      >
        <span className="grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
          <FileUp aria-hidden className={cn("size-6", busy && "animate-pulse motion-reduce:animate-none")} />
        </span>
        <span className="font-semibold" aria-live="polite">
          {t(busy ? "core.zhmeryar.reading" : "core.zhmeryar.choose")}
        </span>
        <span className="text-small text-muted-foreground">{t("core.zhmeryar.choose_hint")}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".gz,.sql,.jsonl"
        className="hidden"
        data-testid="import-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onPick(f);
        }}
      />
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-muted/50 p-3">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="text-body font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Preview({
  shops,
  shop,
  onShop,
  rate,
  onRate,
  busy,
  onBack,
  onStart,
}: {
  shops: ImportShop[];
  shop: ImportShop;
  onShop: (id: string) => void;
  rate: string;
  onRate: (v: string) => void;
  busy: boolean;
  onBack: () => void;
  onStart: () => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const needsRate = shop.dollars && !shop.rate;
  const notes = Object.entries(shop.notes);
  return (
    <div className="flex flex-col gap-4" data-testid="import-preview">
      <Panel
        title={shop.name}
        actions={
          shop.from && shop.to ? (
            <span className="text-small text-muted-foreground">
              {t("core.zhmeryar.span", { from: fmt.date(shop.from), to: fmt.date(shop.to) })}
            </span>
          ) : undefined
        }
      >
        {shops.length > 1 ? (
          <SelectField
            label={t("core.zhmeryar.shop")}
            value={shop.id}
            onChange={onShop}
            options={shops.map((s) => ({ value: s.id, label: s.name }))}
            testId="import-shop"
          />
        ) : null}
        <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
          {COUNTS.map((c) => (
            <Figure key={c} label={t(`core.zhmeryar.count.${c}`)} value={fmt.number(String(shop.counts[c] ?? 0))} />
          ))}
        </dl>
        <dl className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          {SUMS.map((s) => (
            <Figure
              key={s}
              label={t(`core.zhmeryar.sum.${s}`)}
              value={t("core.zhmeryar.toman", { amount: fmt.number((shop.sums[s] ?? "0") as DecStr) })}
            />
          ))}
        </dl>
        {shop.dollars ? <p className="text-small text-muted-foreground">{t("core.zhmeryar.dollars")}</p> : null}
      </Panel>
      {notes.length > 0 ? (
        <Panel title={t("core.zhmeryar.notes")}>
          <ul className="flex list-disc flex-col gap-1 ps-5 text-small">
            {notes.map(([k, n]) => (
              <li key={k}>{t(`core.zhmeryar.note.${k}` as MessageKey, { count: fmt.number(String(n)) })}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {needsRate ? (
        <Panel>
          <TextField
            label={t("core.zhmeryar.rate")}
            hint={t("core.zhmeryar.rate_hint")}
            value={rate}
            onChange={onRate}
            dir="ltr"
            required
            testId="import-rate"
          />
        </Panel>
      ) : null}
      {shop.already ? (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-small" data-testid="import-already">
          {t("core.zhmeryar.already", { date: fmt.date(shop.already) })}
        </p>
      ) : (
        <p className="text-small text-muted-foreground">{t("core.zhmeryar.promise")}</p>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={onBack} disabled={busy}>
          {t("core.zhmeryar.other_file")}
        </Button>
        <Button onClick={onStart} disabled={busy || (needsRate && !rate.trim())} data-testid="import-start">
          {t(shop.already ? "core.zhmeryar.see_report" : "core.zhmeryar.start")}
        </Button>
      </div>
    </div>
  );
}

function Working({ at }: { at: ImportStatus | undefined }) {
  const t = useT();
  const fmt = useFormat();
  const total = at?.total ?? 0;
  const done = at?.done ?? 0;
  const share = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <Panel testId="import-working">
      <p className="font-semibold">{t("core.zhmeryar.working")}</p>
      <div
        role="progressbar"
        aria-label={t("core.zhmeryar.working")}
        aria-valuenow={share}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
          style={{ width: `${share}%` }}
        />
      </div>
      <p className="text-small text-muted-foreground tabular-nums">
        {t(done < total || total === 0 ? "core.zhmeryar.progress" : "core.zhmeryar.comparing", {
          done: fmt.number(String(done)),
          total: fmt.number(String(total)),
        })}
      </p>
    </Panel>
  );
}

function Outcome({
  report,
  saved,
  busy,
  onAccept,
  onAgain,
  onDone,
}: {
  report: ImportReport;
  saved: boolean;
  busy: boolean;
  onAccept: () => void;
  onAgain: () => void;
  onDone: (next: ImportNext) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const equal = report.differences === 0;
  const show = (part: (typeof PARTS)[number], unit: string, minor: string) =>
    part === "stock" ? fmt.number(String(Number(minor) / 1000)) : money.full({ unit, minor: minor as IntStr });
  const notes = Object.entries(report.notes);
  const staff = report.notes.users_not_created;
  return (
    <div className="flex flex-col gap-4" data-testid={saved ? "import-done" : "import-differences"}>
      <Panel>
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "grid size-11 shrink-0 place-items-center rounded-full",
              equal ? "bg-profit/10 text-profit" : "bg-warning/10 text-warning-text",
            )}
          >
            {equal ? <CircleCheck aria-hidden className="size-6" /> : <TriangleAlert aria-hidden className="size-6" />}
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-h3 font-semibold">
              {t(saved ? "core.zhmeryar.done" : "core.zhmeryar.differ", { name: report.shop.name })}
            </p>
            <p className="text-small text-muted-foreground">
              {t(
                equal ? "core.zhmeryar.done_equal" : saved ? "core.zhmeryar.done_differ" : "core.zhmeryar.differ_hint",
              )}
            </p>
          </div>
        </div>
        <ul className="grid gap-2 md:grid-cols-3">
          {saved ? (
        <Panel title={t("core.zhmeryar.next.title")} testId="import-next">
          {staff ? (
            <>
              <p className="text-small text-muted-foreground">{t("core.zhmeryar.next.users_hint")}</p>
              <ul className="flex flex-wrap gap-2">
                {staff.samples.map((name, n) => (
                  // two people may carry one name
                  <li key={`${n}-${name}`} className="rounded-full bg-muted px-3 py-1 text-small">
                    <bdi>{name}</bdi>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {staff ? (
              <Button variant="outline" onClick={() => onDone("users")} data-testid="import-invite">
                <UserPlus aria-hidden className="size-4" />
                {t("core.zhmeryar.next.users")}
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => onDone("company")} data-testid="import-company">
              <Store aria-hidden className="size-4" />
              {t("core.zhmeryar.next.company")}
            </Button>
          </div>
        </Panel>
      ) : null}
      {PARTS.map((p) => (
            <li key={p} className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
              <span className="text-small">
                {t(`core.zhmeryar.part.${p}`, {
                  count: fmt.number(String(report[p].same + report[p].rounded + report[p].different)),
                })}
              </span>
              <StatusChip tone={report[p].different ? "loss" : "profit"}>
                {report[p].different
                  ? t("core.zhmeryar.part.different", { count: fmt.number(String(report[p].different)) })
                  : t(report[p].rounded ? "core.zhmeryar.part.rounded" : "core.zhmeryar.part.same")}
              </StatusChip>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2">
          {saved ? (
            <Button onClick={() => onDone(undefined)} data-testid="import-open">
              {t("core.zhmeryar.open")}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={onAgain} disabled={busy}>
                {t("core.zhmeryar.other_file")}
              </Button>
              <Button onClick={onAccept} disabled={busy} data-testid="import-accept">
                {t("core.zhmeryar.accept")}
              </Button>
            </>
          )}
        </div>
      </Panel>
      {PARTS.map((p) =>
        report[p].rows.length > 0 ? (
          <Panel key={p} title={t(`core.zhmeryar.compare.${p}`)}>
            <div className="overflow-x-auto">
              <table className="w-full text-small">
                <thead className="text-start text-muted-foreground">
                  <tr>
                    <th className="p-2 text-start font-medium">{t("core.zhmeryar.col.name")}</th>
                    <th className="p-2 text-end font-medium">{t("core.zhmeryar.col.zhmeryar")}</th>
                    {p === "customers" ? (
                      <th className="p-2 text-end font-medium">{t("core.zhmeryar.col.purchases")}</th>
                    ) : null}
                    <th className="p-2 text-end font-medium">{t("core.zhmeryar.col.sarbast")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report[p].rows.map((r) => (
                    <tr
                      key={`${r.name}:${r.unit}`}
                      className={cn("border-t", r.state === "different" && "bg-destructive/5")}
                    >
                      <td className="p-2">{r.name}</td>
                      <td className="p-2 text-end tabular-nums">{show(p, r.unit, r.zhmeryar_minor)}</td>
                      {p === "customers" ? (
                        <td className="p-2 text-end tabular-nums">{show(p, r.unit, r.purchases_minor)}</td>
                      ) : null}
                      <td className="p-2 text-end font-medium tabular-nums">{show(p, r.unit, r.sarbast_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {p === "customers" ? (
              <p className="text-caption text-muted-foreground">{t("core.zhmeryar.purchases_hint")}</p>
            ) : null}
          </Panel>
        ) : null,
      )}
      {notes.length > 0 ? (
        <Panel title={t("core.zhmeryar.report_notes")}>
          <ul className="flex flex-col gap-1">
            {notes.map(([k, n]) => (
              <li key={k}>
                <details className="rounded-lg px-2 py-1 open:bg-muted/50">
                  <summary className="cursor-pointer py-1 text-small">
                    {t(`core.zhmeryar.note.${k}` as MessageKey, { count: fmt.number(String(n.count)) })}
                  </summary>
                  {n.samples.length > 0 ? (
                    <ul className="flex list-disc flex-col gap-0.5 ps-6 pb-2 text-caption text-muted-foreground">
                      {n.samples.map((s) => (
                        <li key={s}>
                          <bdi>{s}</bdi>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </details>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

/** `/import/zhmeryar`: the same steps for a company that is already set up. */
export function ZhmeryarImportScreen() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <Screen title={t("core.zhmeryar.title")} description={t("core.zhmeryar.description")} wide={false}>
      <ZhmeryarImport
        onDone={(section) =>
          void (section ? navigate({ to: "/settings/$section", params: { section } }) : navigate({ to: "/" }))
        }
      />
    </Screen>
  );
}

/** The way in from the backup settings. */
export function ZhmeryarImportCard() {
  const t = useT();
  const navigate = useNavigate();
  return (
    <Panel title={t("core.zhmeryar.title")} testId="import-card">
      <p className="text-small text-muted-foreground">{t("core.zhmeryar.description")}</p>
      <div>
        <Button variant="outline" onClick={() => void navigate({ to: "/import/zhmeryar" })} data-testid="import-link">
          <ArrowLeftRight aria-hidden className="size-4" />
          {t("core.zhmeryar.open_wizard")}
        </Button>
      </div>
    </Panel>
  );
}
