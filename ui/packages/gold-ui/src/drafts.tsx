import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, QueryState, useToast } from "@sarbast/ui-kit";
import type { VoucherDraft } from "@sarbast/client-gold";
import { Ban, Check } from "lucide-react";
import { useGoldErrorText, useGoldMutation, useGoldQuery } from "./lib";
import { Screen } from "./ui";

/** Vouchers kept as drafts: nothing is booked until one is posted; dropping one voids it (never deleted). */
export function DraftsScreen() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.voucher.drafts", {});
  const post = useGoldMutation("gold.voucher.post_draft");
  const discard = useGoldMutation("gold.voucher.discard_draft");
  const busy = post.isPending || discard.isPending;

  const columns: DataColumn<VoucherDraft>[] = [
    { id: "date", header: t("gold.drafts.date"), cell: (d) => fmt.date(d.date), sortValue: (d) => d.date },
    { id: "party", header: t("gold.drafts.party"), cell: (d) => d.party ?? "", sortValue: (d) => d.party ?? "" },
    {
      id: "kinds",
      header: t("gold.drafts.kinds"),
      cell: (d) => d.kinds.map((k) => t(`gold.voucher.kind.${k}`)).join(" / "),
    },
    { id: "note", header: t("gold.drafts.note"), cell: (d) => d.note },
    {
      id: "actions",
      header: "",
      cell: (d) => (
        <span className="flex gap-1">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            data-testid={`draft-post-${d.id}`}
            onClick={() =>
              post.mutate(
                { id: d.id },
                {
                  onSuccess: () => toast.add({ title: t("gold.drafts.posted"), type: "success" }),
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              )
            }
          >
            <Check aria-hidden />
            {t("gold.drafts.post")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            data-testid={`draft-discard-${d.id}`}
            onClick={() =>
              discard.mutate(
                { id: d.id },
                {
                  onSuccess: () => toast.add({ title: t("gold.drafts.discarded"), type: "success" }),
                  onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                },
              )
            }
          >
            <Ban aria-hidden />
            {t("gold.drafts.discard")}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <Screen title={t("gold.drafts.title")} description={t("gold.drafts.description")} testId="gold-drafts">
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        <DataTable
          testId="drafts-table"
          caption={t("gold.drafts.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(d) => d.id}
          searchText={(d) => `${d.party} ${d.note}`}
          emptyText={t("gold.drafts.empty")}
        />
      </QueryState>
    </Screen>
  );
}
