import { decAbs, decCmp, decMul, decSum, isRateStale } from "@sarbast/client-core";
import type { IsoDate } from "@sarbast/client-core/contract";
import type { Consignment, Fixing, Karat, UnfixedPosition } from "@sarbast/client-gold";
import { useFormat } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  QueryState,
  StatCard,
  StatusChip,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type Tone,
  useToast,
} from "@sarbast/ui-kit";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, Ban, Handshake, Lock, Scale } from "lucide-react";
import { useState } from "react";
import {
  iqdOf,
  KARATS,
  positiveError,
  toGrams,
  toMinor,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  useGoldT,
  useRefKarat,
} from "./lib";
import { FxFields, StaleRateDialog, useFx } from "./fx-pick";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";
import { PickField } from "./pick-field";
import { rateAfterKaratChange } from "./fixing-math";

const CONSIGN_TONE: Record<Consignment["status"], Tone> = {
  open: "warning",
  returned: "neutral",
  settled: "profit",
};

function FixDialog({
  open,
  onOpenChange,
  positions,
  initialParty,
  rate21,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  positions: readonly UnfixedPosition[];
  initialParty: string;
  rate21: string;
}) {
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const create = useGoldMutation("gold.fixing.create");
  const [party, setParty] = useState(initialParty);
  const [grams, setGrams] = useState("");
  const [rate, setRate] = useState(rate21);
  const [karat, setKarat] = useState<Karat>(refKarat);
  const [date, setDate] = useState("");
  const [fineness, setFineness] = useState("");
  const [closeAll, setCloseAll] = useState(false);
  const fx = useFx(date || undefined);
  const [staleMsg, setStaleMsg] = useState<string | null>(null);
  const rates = useGoldQuery("gold.rate.today", {}).data?.karats;
  const pickKarat = (k: Karat) => {
    setKarat(k);
    // a missing or zero rate for the new karat must never wipe what the user already has (F56)
    setRate((cur) => rateAfterKaratChange(cur, rates?.find((x) => x.karat === k)?.sell.minor));
  };
  const [tried, setTried] = useState(false);
  const pos = positions.find((p) => p.party_id === party);
  const gramsVal = toGrams(grams);
  const rateVal = toMinor(rate);
  const max = pos ? decAbs(pos.grams_21) : "0";
  const partyErr = tried && !party ? t("gold.validation.required") : null;
  const gramsKey = closeAll ? null : positiveError(gramsVal, grams);
  const gramsErr = tried
    ? gramsKey
      ? t(gramsKey)
      : gramsVal && pos && karat === refKarat && decCmp(gramsVal, max) > 0
        ? t("gold.fixing.over_position", { max: g.grams750(max) })
        : null
    : null;
  const rateKey = positiveError(rateVal, rate);
  const rateErr = tried && rateKey ? t(rateKey) : null;
  const amount = closeAll
    ? rateVal && !rateKey && karat === refKarat
      ? decMul(max, rateVal, 0)
      : "0"
    : gramsVal && rateVal && !gramsKey && !rateKey
      ? decMul(gramsVal, rateVal, 0)
      : "0";

  const submit = (staleOk = false) => {
    setTried(true);
    if (
      fx.missing ||
      !party ||
      gramsKey ||
      rateKey ||
      (!closeAll && !gramsVal) ||
      !rateVal ||
      (!closeAll && pos && karat === refKarat && decCmp(gramsVal ?? "0", max) > 0)
    )
      return;
    create.mutate(
      {
        party_id: party,
        ...(closeAll ? { close_all: true } : { weight: gramsVal ?? undefined }),
        rate_minor: rateVal,
        karat,
        fineness: toGrams(fineness) ?? undefined,
        date: (date || undefined) as IsoDate | undefined,
        ...fx.props(staleOk),
      },
      {
        onSuccess: (done) => {
          setStaleMsg(null);
          toast.add({
            title: done.number ? t("gold.fixing.saved_number", { number: done.number }) : t("gold.fixing.saved"),
            type: "success",
          });
          onOpenChange(false);
        },
        onError: (e) => {
          if (isRateStale(e) && !staleOk) setStaleMsg(errorText(e));
          else toast.add({ title: errorText(e), type: "error" });
        },
      },
    );
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={t("gold.fixing.new")}
        description={t("gold.fixing.new_hint")}
        submitLabel={t("gold.fixing.confirm")}
        pending={create.isPending}
        onSubmit={() => submit()}
        testId="fix-dialog"
      >
        <PickField
          example={t("gold.example.name")}
          label={t("gold.fixing.party")}
          value={party}
          onChange={setParty}
          options={positions.map((p) => ({
            value: p.party_id,
            label: p.party_name,
          }))}
          error={partyErr}
          required
          testId="fix-party"
          autoFocus
        />
        {pos ? (
          <p className="rounded-lg bg-muted/50 p-3 text-small">
            {t(decCmp(pos.grams_21, "0") > 0 ? "gold.fixing.owes_us" : "gold.fixing.we_owe", {
              grams: g.grams750(max),
            })}
          </p>
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          <LookupField
            example={t("gold.example.ayar")}
            label={t("gold.fixing.karat")}
            value={String(karat)}
            onChange={(v) => pickKarat(Number(v) as Karat)}
            options={KARATS.map((k) => ({
              value: String(k),
              label: g.karat(k),
            }))}
            testId="fix-karat"
          />
          <TextField label={t("gold.fixing.date")} value={date} onChange={setDate} type="date" testId="fix-date" />
          <TextField
            label={t("gold.fixing.grams")}
            value={grams}
            onChange={(v) => {
              setCloseAll(false);
              setGrams(v);
            }}
            dir="ltr"
            inputMode="decimal"
            error={gramsErr}
            required={!closeAll}
            testId="fix-grams"
            entry="weight"
            example={t("gold.example.weight")}
          />
          <TextField
            label={t("gold.fixing.fineness")}
            value={fineness}
            onChange={setFineness}
            dir="ltr"
            inputMode="decimal"
            hint={t("gold.fixing.fineness_hint")}
            testId="fix-fineness"
            entry="ayar"
            example={t("gold.example.ayar")}
          />
          <TextField
            label={t("gold.fixing.rate")}
            value={rate}
            onChange={setRate}
            dir="ltr"
            inputMode="decimal"
            error={rateErr}
            required
            hint={t("gold.fixing.rate_hint")}
            entry="money"
            example={t("gold.example.amount")}
          />
          <FxFields fx={fx} testId="fix" error={tried && fx.missing ? t("gold.validation.required") : null} />
        </div>
        {pos ? (
          <Button
            type="button"
            variant={closeAll ? "default" : "outline"}
            onClick={() => {
              setCloseAll(true);
              setGrams("");
            }}
            data-testid="fix-whole"
          >
            {t("gold.fixing.whole_balance")}
          </Button>
        ) : null}
        <div className="flex items-center justify-between rounded-lg border p-3">
          <span className="text-small text-muted-foreground">{t("gold.fixing.amount")}</span>
          <Amount value={g.amount(iqdOf(amount))} unit={fmt.currency(fx.unit)} className="text-h3 font-semibold" />
        </div>
      </FormDialog>
      {staleMsg ? (
        <StaleRateDialog
          message={staleMsg}
          pending={create.isPending}
          onConfirm={() => submit(true)}
          onClose={() => setStaleMsg(null)}
        />
      ) : null}
    </>
  );
}

/** Unfixed gold positions, rate fixing (gold → money) and consignment in/out. */
export function FixingScreen() {
  const t = useGoldT();
  const refKarat = useRefKarat();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as {
    tab?: string;
    party?: string;
  };
  const book = useGoldQuery("gold.fixing.book", {});
  const rate = useGoldQuery("gold.rate.today", {});
  const [dialog, setDialog] = useState<{ party: string } | null>(null);
  const [voiding, setVoiding] = useState<Fixing | null>(null);
  const voidIt = useGoldMutation("gold.fixing.void");
  const toast = useToast();
  const tab = search.tab === "fixings" || search.tab === "consignments" ? search.tab : "unfixed";
  const b = book.data;
  const rate21 = rate.data?.karats.find((k) => k.karat === refKarat)?.sell.minor ?? "";
  const owedToUs = decSum((b?.unfixed ?? []).filter((u) => decCmp(u.grams_21, "0") > 0).map((u) => u.grams_21));
  const weOwe = decSum((b?.unfixed ?? []).filter((u) => decCmp(u.grams_21, "0") < 0).map((u) => decAbs(u.grams_21)));

  const unfixedCols: DataColumn<UnfixedPosition>[] = [
    {
      id: "party",
      header: t("gold.fixing.party"),
      cell: (r) => <span className="font-medium">{r.party_name}</span>,
      sortValue: (r) => r.party_name,
    },
    {
      id: "side",
      header: t("gold.fixing.side"),
      cell: (r) =>
        decCmp(r.grams_21, "0") > 0 ? (
          <StatusChip tone="debit">{t("gold.fixing.side_owes_us")}</StatusChip>
        ) : (
          <StatusChip tone="credit">{t("gold.fixing.side_we_owe")}</StatusChip>
        ),
      sortValue: (r) => (decCmp(r.grams_21, "0") > 0 ? 1 : 0),
    },
    {
      id: "grams",
      header: t("gold.fixing.grams_21"),
      cell: (r) => <span className="tabular-nums">{g.grams750(decAbs(r.grams_21))}</span>,
      sortValue: (r) => Number(r.grams_21),
      align: "end",
    },
    {
      id: "value",
      header: t("gold.fixing.value_now"),
      cell: (r) => <Amount value={fmt.amount(iqdOf(decMul(decAbs(r.grams_21), rate21 || "0", 0)))} />,
      align: "end",
      hideable: true,
    },
    {
      id: "since",
      header: t("gold.fixing.since"),
      cell: (r) => fmt.date(r.since),
      sortValue: (r) => r.since,
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) => (
        <Button size="sm" variant="outline" onClick={() => setDialog({ party: r.party_id })} data-testid="fix-row">
          <Lock aria-hidden />
          {t("gold.fixing.fix")}
        </Button>
      ),
      align: "end",
    },
  ];

  const fixingCols: DataColumn<Fixing>[] = [
    {
      id: "date",
      header: t("gold.common.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
    },
    {
      id: "party",
      header: t("gold.fixing.party"),
      cell: (r) => r.party_name,
      sortValue: (r) => r.party_name,
    },
    {
      id: "entered",
      header: t("gold.fixing.entered"),
      cell: (r) =>
        r.weight ? (
          <span className="tabular-nums">
            {r.weight} {r.fineness ? `${r.fineness}\u2030` : r.karat ? g.karat(r.karat as Karat) : ""}
          </span>
        ) : (
          ""
        ),
      sortValue: (r) => Number(r.weight ?? 0),
      align: "end",
    },
    {
      id: "grams",
      header: t("gold.fixing.grams_21"),
      cell: (r) => <span className="tabular-nums">{g.grams750(r.grams_21)}</span>,
      sortValue: (r) => Number(r.grams_21),
      align: "end",
    },
    {
      id: "rate",
      header: t("gold.fixing.rate"),
      cell: (r) => <Amount value={fmt.amount(r.rate)} />,
      sortValue: (r) => BigInt(r.rate.minor),
      align: "end",
    },
    {
      id: "amount",
      header: t("gold.fixing.amount"),
      cell: (r) => <Amount value={fmt.amount(r.amount)} className="font-medium" />,
      sortValue: (r) => BigInt(r.amount.minor),
      align: "end",
    },
    {
      id: "number",
      header: t("gold.fixing.number"),
      cell: (r) => <span className="tabular-nums">{r.number ?? ""}</span>,
      sortValue: (r) => r.number ?? "",
      hideable: true,
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) =>
        r.state === "void" ? (
          <StatusChip tone="neutral">{t("gold.fixing.state_void")}</StatusChip>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setVoiding(r)} data-testid="fixing-void">
            <Ban aria-hidden />
            {t("gold.voucher.void")}
          </Button>
        ),
      align: "end",
    },
  ];

  const consignCols: DataColumn<Consignment>[] = [
    {
      id: "date",
      header: t("gold.common.date"),
      cell: (r) => fmt.date(r.date),
      sortValue: (r) => r.date,
    },
    {
      id: "party",
      header: t("gold.fixing.party"),
      cell: (r) => r.party_name,
      sortValue: (r) => r.party_name,
    },
    {
      id: "direction",
      header: t("gold.consign.direction"),
      cell: (r) => (
        <span className="inline-flex items-center gap-1">
          {r.direction === "in" ? (
            <ArrowDownLeft aria-hidden className="size-4 text-info" />
          ) : (
            <ArrowUpRight aria-hidden className="size-4 text-warning" />
          )}
          {t(`gold.consign.dir.${r.direction}`)}
        </span>
      ),
      sortValue: (r) => r.direction,
    },
    {
      id: "pieces",
      header: t("gold.consign.pieces"),
      cell: (r) => fmt.number(String(r.pieces)),
      sortValue: (r) => r.pieces,
      align: "end",
    },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (r) => <span className="tabular-nums">{g.grams(r.weight)}</span>,
      sortValue: (r) => Number(r.weight),
      align: "end",
    },
    {
      id: "status",
      header: t("gold.tags.status"),
      cell: (r) => <StatusChip tone={CONSIGN_TONE[r.status]}>{t(`gold.consign.st.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
    },
  ];

  useNewKey(() => setDialog({ party: search.party ?? "" }), b !== undefined);

  return (
    <Screen
      title={t("gold.fixing.title")}
      description={t("gold.fixing.description")}
      actions={
        <Button onClick={() => setDialog({ party: search.party ?? "" })} disabled={!b} data-testid="fix-new">
          <Lock aria-hidden />
          {t("gold.fixing.new")}
        </Button>
      }
      testId="gold-fixing"
    >
      <QueryState
        pending={book.isPending}
        error={book.error ? errorText(book.error) : null}
        onRetry={() => book.refetch()}
        rows={8}
      >
        {b ? (
          <>
            <div className="grid gap-4 md:grid-cols-3">
              <StatCard label={t("gold.fixing.total_owed_us")} icon={ArrowDownLeft} value={g.grams750(owedToUs)} />
              <StatCard label={t("gold.fixing.total_we_owe")} icon={ArrowUpRight} value={g.grams750(weOwe)} />
              <StatCard
                label={t("gold.consign.open")}
                icon={Handshake}
                value={fmt.number(String(b.consignments.filter((c) => c.status === "open").length))}
              />
            </div>
            <Tabs
              value={tab}
              onValueChange={(v) =>
                void navigate({
                  to: "/gold/fixing",
                  search: { tab: v as string },
                  replace: true,
                })
              }
            >
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="unfixed" className="gap-1.5">
                  <Scale aria-hidden className="size-4" />
                  {t("gold.fixing.tab.unfixed")}
                </TabsTrigger>
                <TabsTrigger value="fixings" className="gap-1.5">
                  <Lock aria-hidden className="size-4" />
                  {t("gold.fixing.tab.fixings")}
                </TabsTrigger>
                <TabsTrigger value="consignments" className="gap-1.5">
                  <Handshake aria-hidden className="size-4" />
                  {t("gold.fixing.tab.consignments")}
                </TabsTrigger>
              </TabsList>
              <TabsContent value="unfixed" className="pt-3">
                <DataTable
                  viewKey="gold-fixing-1"
                  testId="unfixed-table"
                  caption={t("gold.fixing.tab.unfixed")}
                  columns={unfixedCols}
                  rows={b.unfixed.filter((u) => decCmp(u.grams_21, "0") !== 0)}
                  rowId={(r) => r.party_id}
                  searchText={(r) => r.party_name}
                  initialSort={{ id: "since", desc: false }}
                  emptyText={t("gold.fixing.empty_unfixed")}
                />
              </TabsContent>
              <TabsContent value="fixings" className="pt-3">
                <DataTable
                  viewKey="gold-fixing-2"
                  testId="fixings-table"
                  caption={t("gold.fixing.tab.fixings")}
                  columns={fixingCols}
                  rows={b.fixings}
                  rowId={(r) => r.id}
                  searchText={(r) => r.party_name}
                  initialSort={{ id: "date", desc: true }}
                  emptyText={t("gold.fixing.empty_fixings")}
                />
              </TabsContent>
              <TabsContent value="consignments" className="pt-3">
                <DataTable
                  viewKey="gold-fixing-3"
                  testId="consign-table"
                  caption={t("gold.fixing.tab.consignments")}
                  columns={consignCols}
                  rows={b.consignments}
                  rowId={(r) => r.id}
                  searchText={(r) => r.party_name}
                  filters={[
                    {
                      id: "direction",
                      label: t("gold.consign.direction"),
                      value: (r) => r.direction,
                      options: (["in", "out"] as const).map((d) => ({
                        value: d,
                        label: t(`gold.consign.dir.${d}`),
                      })),
                    },
                    {
                      id: "status",
                      label: t("gold.tags.status"),
                      value: (r) => r.status,
                      options: (Object.keys(CONSIGN_TONE) as Consignment["status"][]).map((s) => ({
                        value: s,
                        label: t(`gold.consign.st.${s}`),
                      })),
                    },
                  ]}
                  initialSort={{ id: "date", desc: true }}
                  emptyText={t("gold.consign.empty")}
                />
              </TabsContent>
            </Tabs>
            {voiding ? (
              <FormDialog
                open
                onOpenChange={(o) => (o ? undefined : setVoiding(null))}
                title={t("gold.voucher.void")}
                description={t("gold.fixing.void_confirm", {
                  number: voiding.number ?? voiding.id,
                  party: voiding.party_name,
                  weight: voiding.weight
                    ? `${voiding.weight} ${voiding.fineness ? `${voiding.fineness}\u2030` : voiding.karat ? g.karat(voiding.karat as Karat) : ""}`
                    : g.grams750(voiding.grams_21),
                  amount: fmt.amount(voiding.amount),
                })}
                submitLabel={t("gold.voucher.void")}
                pending={voidIt.isPending}
                testId="fixing-void-dialog"
                onSubmit={() =>
                  voidIt.mutate(
                    { id: voiding.id },
                    {
                      onSuccess: () => {
                        toast.add({
                          title: t("gold.fixing.voided", {
                            number: voiding.number ?? voiding.id,
                          }),
                          type: "success",
                        });
                        setVoiding(null);
                      },
                      onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                    },
                  )
                }
              >
                {null}
              </FormDialog>
            ) : null}
            {dialog ? (
              <FixDialog
                open
                onOpenChange={(o) => (o ? undefined : setDialog(null))}
                positions={b.unfixed.filter((u) => decCmp(u.grams_21, "0") !== 0)}
                initialParty={dialog.party}
                rate21={rate21}
              />
            ) : null}
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}
