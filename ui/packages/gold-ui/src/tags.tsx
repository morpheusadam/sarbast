import { decMul, decSum } from "@sarbast/client-core";
import type { GoldTag } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Amount,
  Button,
  type DataColumn,
  DataTable,
  QueryState,
  StatCard,
  StatusChip,
  type Tone,
} from "@sarbast/ui-kit";
import { Gem, PackagePlus, Pencil, Printer, Scale, Wrench, StickyNote, Tags, Trash2 } from "lucide-react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { tagWage } from "./counter-math";
import { JewelDialog } from "./jewel";
import { LabelDialog } from "./labels";
import { iqdOf, KARATS, useGoldErrorText, useGoldFormat, useGoldQuery } from "./lib";
import { MakingDialog } from "./making";
import { PriceCheck, PriceCheckDialog } from "./price-check";
import { Rfid, RfidDialog } from "./rfid";
import { BatchesDialog, TagBatches } from "./tag-batches";
import { TagTools } from "./tag-tools";
import { CountDialog, MoveDialog, TagDocs } from "./tag-docs";
import { DeleteTagDialog, EditTagDialog, FastSettingsDialog, IntakeDialog, RepairDialog, TAG_KINDS } from "./tag-forms";
import { isListView, tagsForView, tagViewOf } from "./tag-views";
import { Screen, useNewKey } from "./ui";

const STATUS_TONE: Record<GoldTag["status"], Tone> = {
  in_stock: "profit",
  sold: "neutral",
  broken: "neutral",
  consigned_out: "warning",
  consigned_in: "info",
  label_only: "neutral",
  in_repair: "warning",
};

/** Tagged pieces: every item with its karat, weight, wage and where it is now. */
/** «ثبت اتیکت»: the tag list with the intake form already open, on its own route. */
export function TagRegisterScreen() {
  return <TagsScreen openIntake />;
}

export function TagsScreen({ openIntake = false }: { openIntake?: boolean } = {}) {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const tags = useGoldQuery("gold.tag.list", {});
  const rate = useGoldQuery("gold.rate.today", {});
  const rows = tags.data ?? [];
  const [adding, setAdding] = useState(openIntake);
  const [labelOnly, setLabelOnly] = useState(false);
  const [removing, setRemoving] = useState<GoldTag | null>(null);
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState<GoldTag | null>(null);
  const [jewel, setJewel] = useState<GoldTag | null>(null);
  const [repair, setRepair] = useState<GoldTag | null>(null);
  const [labels, setLabels] = useState<readonly string[] | null>(null);
  useNewKey(() => setAdding(true), tags.data !== undefined);
  // A menu leaf opens one view of this screen (?view=...): a tool dialog, or a narrowed list.
  const view = tagViewOf((useSearch({ strict: false }) as { view?: unknown }).view);
  const navigate = useNavigate();
  const closeView = () => void navigate({ to: "/gold/tags", search: {}, replace: true });
  const listView = isListView(view) ? view : null;
  const shown = listView ? tagsForView(rows, listView) : rows;
  const stock = rows.filter((x) => x.status === "in_stock");
  const categories = [...new Set(rows.map((x) => x.category))];
  const valuesOf = (get: (x: GoldTag) => string | undefined) => [
    ...new Set(rows.map(get).filter((v): v is string => !!v)),
  ];
  const sellOf = (x: GoldTag) => rate.data?.karats.find((k) => k.karat === x.karat)?.sell.minor ?? "0";
  const priceOf = (x: GoldTag) => {
    const metal = decMul(x.weight, sellOf(x), 0);
    return decSum([metal, tagWage(x, metal), x.stone.minor]);
  };

  const columns: DataColumn<GoldTag>[] = [
    {
      id: "tag",
      header: t("gold.tags.tag"),
      cell: (r) => (
        <bdi dir="ltr" className="font-mono text-small">
          {r.tag}
        </bdi>
      ),
      sortValue: (r) => r.tag,
    },
    {
      id: "name",
      header: t("gold.tags.name"),
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-medium">{r.name}</span>
          {r.stones?.length ? (
            <span className="text-caption text-muted-foreground">
              {r.stones.map((s) => `${s.stone} ${fmt.number(s.carats)}`).join(" · ")}
            </span>
          ) : null}
        </span>
      ),
      sortValue: (r) => r.name,
    },
    {
      id: "category",
      header: t("gold.tags.category"),
      cell: (r) => r.category,
      sortValue: (r) => r.category,
      hideable: true,
    },
    {
      id: "showcase",
      header: t("gold.tags.showcase"),
      cell: (r) => r.showcase ?? "",
      sortValue: (r) => r.showcase ?? "",
      hideable: true,
    },
    {
      id: "section",
      header: t("gold.tags.section"),
      cell: (r) => r.section ?? "",
      sortValue: (r) => r.section ?? "",
      hideable: true,
    },
    {
      id: "exit_date",
      header: t("gold.tags.exit_date"),
      cell: (r) => r.exit_date ?? "",
      sortValue: (r) => r.exit_date ?? "",
      hideable: true,
    },
    {
      id: "colour",
      header: t("gold.tags.colour"),
      cell: (r) => r.colour ?? "",
      sortValue: (r) => r.colour ?? "",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "size",
      header: t("gold.tags.size"),
      cell: (r) => r.size ?? "",
      sortValue: (r) => r.size ?? "",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "maker",
      header: t("gold.tags.maker"),
      cell: (r) => r.maker ?? "",
      sortValue: (r) => r.maker ?? "",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "kind",
      header: t("gold.tags.kind"),
      cell: (r) => t(`gold.tags.kind.${r.kind ?? "plain"}`),
      sortValue: (r) => r.kind ?? "plain",
      hideable: true,
      defaultHidden: true,
    },
    { id: "karat", header: t("gold.tags.karat"), cell: (r) => g.karat(r.karat), sortValue: (r) => r.karat },
    {
      id: "weight",
      header: t("gold.tags.weight"),
      cell: (r) => <span className="tabular-nums">{g.grams(r.weight)}</span>,
      sortValue: (r) => Number(r.weight),
      align: "end",
    },
    {
      id: "wage",
      header: t("gold.tags.wage"),
      cell: (r) => (
        <span className="flex flex-col items-end">
          {r.wage_mode === "percent" ? (
            <bdi className="tabular-nums">{fmt.number(r.wage_percent ?? "0")}%</bdi>
          ) : (
            <Amount value={fmt.amount(r.wage)} />
          )}
          <span className="text-caption text-muted-foreground">{t(`gold.tags.wage_${r.wage_mode}`)}</span>
        </span>
      ),
      sortValue: (r) => BigInt(r.wage.minor),
      align: "end",
      hideable: true,
    },
    {
      id: "stone",
      header: t("gold.tags.stone"),
      cell: (r) => <Amount value={fmt.amount(r.stone)} />,
      sortValue: (r) => BigInt(r.stone.minor),
      align: "end",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "cost",
      header: t("gold.tags.cost"),
      cell: (r) => (r.cost && r.cost.minor !== "0" ? <Amount value={fmt.amount(r.cost)} /> : ""),
      sortValue: (r) => BigInt(r.cost?.minor ?? "0"),
      align: "end",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "stone_weight",
      header: t("gold.tags.stone_weight"),
      cell: (r) => <span className="tabular-nums">{g.grams(r.stone_weight ?? "0")}</span>,
      sortValue: (r) => Number(r.stone_weight ?? "0"),
      align: "end",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "base_code",
      header: t("gold.tags.base_code"),
      cell: (r) => <bdi dir="ltr">{r.base_code ?? ""}</bdi>,
      sortValue: (r) => r.base_code ?? "",
      hideable: true,
      defaultHidden: true,
    },
    {
      id: "price",
      header: t("gold.tags.price"),
      cell: (r) => <Amount value={fmt.amount(iqdOf(priceOf(r)))} className="font-medium" />,
      sortValue: (r) => BigInt(priceOf(r)),
      align: "end",
    },
    {
      id: "status",
      header: t("gold.tags.status"),
      cell: (r) => <StatusChip tone={STATUS_TONE[r.status]}>{t(`gold.tags.st.${r.status}`)}</StatusChip>,
      sortValue: (r) => r.status,
    },
    {
      id: "act",
      header: t("gold.common.actions"),
      cell: (r) =>
        r.status === "in_stock" || r.status === "consigned_in" || r.status === "label_only" ? (
          <span className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(r)}
              aria-label={`${t("gold.tags.edit")} ${r.tag}`}
            >
              <Pencil aria-hidden />
            </Button>
            {r.status === "label_only" ? null : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setJewel(r)}
                aria-label={`${t("gold.jewel.title")} ${r.tag}`}
              >
                <Gem aria-hidden />
              </Button>
            )}
            {r.status === "in_stock" ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRepair(r)}
                aria-label={`${t("gold.tags.repair.repair")} ${r.tag}`}
                data-testid={`tag-repair-${r.tag}`}
              >
                <Wrench aria-hidden />
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLabels([r.id])}
              aria-label={`${t("gold.labels.title")} ${r.tag}`}
            >
              <Printer aria-hidden />
            </Button>
            {r.status === "consigned_in" ? null : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRemoving(r)}
                aria-label={`${t("gold.tags.delete")} ${r.tag}`}
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </span>
        ) : r.status === "in_repair" ? (
          <span className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRepair(r)}
              aria-label={`${t("gold.tags.repair.back")} ${r.tag}`}
              data-testid={`tag-back-${r.tag}`}
            >
              <Wrench aria-hidden />
            </Button>
          </span>
        ) : r.status === "sold" ? (
          <span className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setRemoving(r)}
              aria-label={`${t("gold.tags.delete")} ${r.tag}`}
            >
              <Trash2 aria-hidden />
            </Button>
          </span>
        ) : null,
      align: "end",
    },
  ];

  return (
    <Screen
      title={t("gold.tags.title")}
      description={t("gold.tags.description")}
      actions={
        <>
          <PriceCheck />
          <Rfid />
          <TagDocs tags={rows} />
          <TagBatches />
          <TagTools />
          <Button variant="outline" size="sm" onClick={() => setMaking(true)} data-testid="tags-making">
            <Gem aria-hidden />
            {t("gold.making.title")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLabels([])}
            disabled={!tags.data}
            data-testid="tags-labels"
          >
            <Printer aria-hidden />
            {t("gold.labels.title")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLabelOnly(true)}
            disabled={!tags.data}
            data-testid="tags-label-only"
          >
            <StickyNote aria-hidden />
            {t("gold.tags.label_only")}
          </Button>
          <Button onClick={() => setAdding(true)} disabled={!tags.data} data-testid="tags-intake">
            <PackagePlus aria-hidden />
            {t("gold.tags.intake")}
          </Button>
        </>
      }
      testId="gold-tags"
    >
      {making ? <MakingDialog onClose={() => setMaking(false)} /> : null}
      <QueryState
        pending={tags.isPending}
        error={tags.error ? errorText(tags.error) : null}
        onRetry={() => tags.refetch()}
        rows={10}
      >
        <div className="grid gap-4 md:grid-cols-3">
          <StatCard label={t("gold.tags.in_stock")} icon={Tags} value={fmt.number(String(stock.length))} />
          <StatCard
            label={t("gold.tags.stock_weight")}
            icon={Scale}
            value={g.grams(decSum(stock.map((x) => x.weight)))}
          />
          <StatCard label={t("gold.tags.total")} icon={Gem} value={fmt.number(String(rows.length))} />
        </div>
        {listView ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-3 text-small"
            data-testid="tags-view-banner"
            data-view={listView}
            role="status"
          >
            <span>
              <span className="font-medium">
                {listView === "rfid-display"
                  ? t("gold.tags.view.rfid_display")
                  : listView === "base-code"
                    ? t("gold.tags.view.base_code")
                    : t("gold.tags.view.show_price")}
              </span>{" "}
              {t("gold.tags.view.count", {
                count: fmt.number(String(shown.length)),
                total: fmt.number(String(rows.length)),
              })}
            </span>
            <Button size="sm" variant="outline" onClick={closeView} data-testid="tags-view-clear">
              {t("gold.tags.view.show_all")}
            </Button>
          </div>
        ) : null}
        <DataTable
          viewKey="gold-tags"
          testId="tags-table"
          caption={t("gold.tags.title")}
          columns={columns}
          rows={shown}
          rowId={(r) => r.id}
          searchText={(r) =>
            `${r.tag} ${r.name} ${r.category} ${r.rfid ?? ""} ${r.showcase ?? ""} ${r.colour ?? ""} ${r.maker ?? ""} ${r.base_code ?? ""}`
          }
          filters={[
            {
              id: "karat",
              label: t("gold.tags.karat"),
              value: (r) => String(r.karat),
              options: KARATS.map((k) => ({ value: String(k), label: g.karat(k) })),
            },
            {
              id: "status",
              label: t("gold.tags.status"),
              value: (r) => r.status,
              options: (Object.keys(STATUS_TONE) as GoldTag["status"][]).map((s) => ({
                value: s,
                label: t(`gold.tags.st.${s}`),
              })),
            },
            {
              id: "category",
              label: t("gold.tags.category"),
              value: (r) => r.category,
              options: categories.map((c) => ({ value: c, label: c })),
            },
            {
              id: "kind",
              label: t("gold.tags.kind"),
              value: (r) => r.kind ?? "plain",
              options: TAG_KINDS.map((k) => ({ value: k, label: t(`gold.tags.kind.${k}`) })),
            },
            {
              id: "showcase",
              label: t("gold.tags.showcase"),
              value: (r) => r.showcase ?? "",
              options: valuesOf((x) => x.showcase).map((v) => ({ value: v, label: v })),
            },
          ]}
          initialSort={{ id: "tag", desc: false }}
          pageSize={20}
          emptyText={t("gold.tags.empty")}
        />
      </QueryState>
      {labels ? (
        <LabelDialog
          tags={rows.filter((x) => ["in_stock", "consigned_in", "label_only"].includes(x.status))}
          preselected={labels}
          onClose={() => setLabels(null)}
        />
      ) : null}
      {adding ? <IntakeDialog onClose={() => setAdding(false)} /> : null}
      {labelOnly ? <IntakeDialog labelOnly onClose={() => setLabelOnly(false)} /> : null}
      {repair ? <RepairDialog tag={repair} onClose={() => setRepair(null)} /> : null}
      {removing ? <DeleteTagDialog tag={removing} onClose={() => setRemoving(null)} /> : null}
      {jewel ? <JewelDialog tag={jewel} onClose={() => setJewel(null)} /> : null}
      {editing ? <EditTagDialog tag={editing} onClose={() => setEditing(null)} /> : null}
      {view === "rfid-settings" ? <RfidDialog onClose={closeView} /> : null}
      {view === "rfid-link" ? <RfidDialog initialMode="link" onClose={closeView} /> : null}
      {view === "quick-search" ? <PriceCheckDialog onClose={closeView} /> : null}
      {view === "register-fast" ? <FastSettingsDialog onClose={closeView} /> : null}
      {view === "internal-doc" && tags.data ? <MoveDialog tags={rows} onClose={closeView} /> : null}
      {view === "control" && tags.data ? <CountDialog tags={rows} onClose={closeView} /> : null}
      {view === "print-fast" && tags.data ? (
        <LabelDialog
          tags={rows.filter((x) => ["in_stock", "consigned_in", "label_only"].includes(x.status))}
          preselected={[]}
          onClose={closeView}
        />
      ) : null}
      {view === "multi-pricing" ? <MakingDialog start="pricing" onClose={closeView} /> : null}
      {view === "wages" ? <MakingDialog onClose={closeView} /> : null}
      {view === "wage-formula" ? <MakingDialog start="rule" onClose={closeView} /> : null}
      {view === "group-manager" ? <BatchesDialog onClose={closeView} /> : null}
    </Screen>
  );
}
