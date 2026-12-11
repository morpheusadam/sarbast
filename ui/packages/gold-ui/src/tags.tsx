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
import { Gem, PackagePlus, Pencil, Printer, Scale, Tags } from "lucide-react";
import { useState } from "react";
import { JewelDialog } from "./jewel";
import { LabelDialog } from "./labels";
import { iqdOf, KARATS, useGoldErrorText, useGoldFormat, useGoldQuery } from "./lib";
import { MakingDialog } from "./making";
import { PriceCheck } from "./price-check";
import { Rfid } from "./rfid";
import { EditTagDialog, IntakeDialog, TAG_KINDS } from "./tag-forms";
import { Screen, useNewKey } from "./ui";

const STATUS_TONE: Record<GoldTag["status"], Tone> = {
  in_stock: "profit",
  sold: "neutral",
  broken: "neutral",
  consigned_out: "warning",
  consigned_in: "info",
};

/** Tagged pieces: every item with its karat, weight, wage and where it is now. */
export function TagsScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const errorText = useGoldErrorText();
  const tags = useGoldQuery("gold.tag.list", {});
  const rate = useGoldQuery("gold.rate.today", {});
  const rows = tags.data ?? [];
  const [adding, setAdding] = useState(false);
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState<GoldTag | null>(null);
  const [jewel, setJewel] = useState<GoldTag | null>(null);
  const [labels, setLabels] = useState<readonly string[] | null>(null);
  useNewKey(() => setAdding(true), tags.data !== undefined);
  const stock = rows.filter((x) => x.status === "in_stock");
  const categories = [...new Set(rows.map((x) => x.category))];
  const valuesOf = (get: (x: GoldTag) => string | undefined) => [...new Set(rows.map(get).filter((v): v is string => !!v))];
  const sellOf = (x: GoldTag) => rate.data?.karats.find((k) => k.karat === x.karat)?.sell.minor ?? "0";
  const priceOf = (x: GoldTag) =>
    decSum([
      decMul(x.weight, sellOf(x), 0),
      x.wage_mode === "per_gram" ? decMul(x.weight, x.wage.minor, 0) : x.wage.minor,
      x.stone.minor,
    ]);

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
          <Amount value={fmt.amount(r.wage)} />
          <span className="text-caption text-muted-foreground">
            {t(r.wage_mode === "per_gram" ? "gold.tags.wage_per_gram" : "gold.tags.wage_fixed")}
          </span>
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
        r.status === "in_stock" || r.status === "consigned_in" ? (
          <span className="flex justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setEditing(r)}
              aria-label={`${t("gold.tags.edit")} ${r.tag}`}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setJewel(r)}
              aria-label={`${t("gold.jewel.title")} ${r.tag}`}
            >
              <Gem aria-hidden />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLabels([r.id])}
              aria-label={`${t("gold.labels.title")} ${r.tag}`}
            >
              <Printer aria-hidden />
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
        <DataTable
          testId="tags-table"
          caption={t("gold.tags.title")}
          columns={columns}
          rows={rows}
          rowId={(r) => r.id}
          searchText={(r) => `${r.tag} ${r.name} ${r.category} ${r.rfid ?? ""} ${r.showcase ?? ""} ${r.colour ?? ""} ${r.maker ?? ""}`}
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
          tags={rows.filter((x) => x.status === "in_stock" || x.status === "consigned_in")}
          preselected={labels}
          onClose={() => setLabels(null)}
        />
      ) : null}
      {adding ? <IntakeDialog onClose={() => setAdding(false)} /> : null}
      {jewel ? <JewelDialog tag={jewel} onClose={() => setJewel(null)} /> : null}
      {editing ? <EditTagDialog tag={editing} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}
