import { capCall, capQuery, type PartyInput, useCoreClient } from "@sarbast/client-core";
import type { PlaterFee, PlatingColor } from "@sarbast/client-gold";
import { useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, useToast } from "@sarbast/ui-kit";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { positiveError, toMinor, useGoldErrorText, useGoldFormat, useGoldMutation, useGoldQuery } from "./lib";
import { FKeys, Section } from "./ops-ui";
import { FormDialog, LookupField, TextField } from "./ui";

export const PLATING_COLORS: readonly PlatingColor[] = ["yellow", "white", "two_tone", "plast"];

/** Contacts tagged as platers (TJ_AAB list). */
function usePlaters() {
  return useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all", role: "plater" }));
}

/** Creates a plater contact (name only), or hides one: never a hard delete. */
function useSavePlater() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string } | { id: string; hide: true }) => {
      const key = { idempotencyKey: globalThis.crypto?.randomUUID?.() };
      if ("name" in input) {
        const body: PartyInput = {
          name: input.name,
          kind: "supplier",
          phone: "",
          city: "",
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: "",
          roles: ["plater"],
        };
        return capCall(client, "core.party.create", body, key);
      }
      const all = await capCall(client, "core.party.list", { kind: "all", role: "plater" });
      const p = all.find((x) => x.id === input.id);
      if (!p) return null;
      return capCall(
        client,
        "core.party.update",
        {
          id: p.id,
          name: p.name,
          kind: p.kind,
          phone: p.phone,
          city: p.city,
          credit_limit_minor: p.credit_limit ? p.credit_limit.minor : null,
          tax_id: p.tax_id,
          address: p.address,
          notes: p.notes,
          roles: p.roles ?? ["plater"],
          active: false,
        },
        key,
      );
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}

/**
 * Platers (TJ_AAB): the list of platers, and the plating fee per plater and kind of work
 * (yellow, white, two-tone, plast). F6 saves the fee, Esc closes.
 */
export function PlatersDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const platers = usePlaters();
  const fees = useGoldQuery("gold.plater_fee.list", {});
  const savePlater = useSavePlater();
  const saveFee = useGoldMutation("gold.plater_fee.save");
  const [newName, setNewName] = useState("");
  const [platerId, setPlaterId] = useState("");
  const [color, setColor] = useState<PlatingColor>("yellow");
  const [fee, setFee] = useState("");
  const [tried, setTried] = useState(false);

  const addPlater = () => {
    const name = newName.trim();
    if (!name) return;
    savePlater.mutate(
      { name },
      {
        onSuccess: () => {
          setNewName("");
          toast.add({ title: t("gold.pgops.plater.saved"), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  const feeMinor = toMinor(fee);
  const feeError = positiveError(feeMinor, fee, true);
  const submit = () => {
    setTried(true);
    if (!platerId || feeError || feeMinor === null) return;
    saveFee.mutate(
      { plater_party_id: platerId, color, fee_minor: feeMinor },
      {
        onSuccess: () => {
          setFee("");
          setTried(false);
          toast.add({ title: t("gold.pgops.plater.fee_saved"), type: "success" });
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const removeFee = (row: PlaterFee) =>
    saveFee.mutate(
      { id: row.id, plater_party_id: row.plater_id, color: row.color, fee_minor: row.fee.minor, hidden: true },
      { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );

  const colorOptions = PLATING_COLORS.map((c) => ({ value: c, label: t(`gold.pgops.plater.color.${c}`) }));
  const platerOptions = (platers.data ?? []).map((p) => ({ value: p.id, label: p.name }));

  const platerColumns: DataColumn<{ id: string; name: string }>[] = [
    { id: "name", header: t("gold.pgops.plater.name"), cell: (p) => p.name, sortValue: (p) => p.name },
    {
      id: "act",
      header: "",
      align: "end",
      cell: (p) => (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() =>
            savePlater.mutate(
              { id: p.id, hide: true },
              { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
            )
          }
          data-testid="plater-hide"
        >
          <Archive aria-hidden />
          {t("gold.pgops.lab.archive")}
        </Button>
      ),
    },
  ];
  const feeColumns: DataColumn<PlaterFee>[] = [
    { id: "plater", header: t("gold.pgops.plater.name"), cell: (r) => r.plater, sortValue: (r) => r.plater },
    { id: "color", header: t("gold.pgops.plater.kind"), cell: (r) => t(`gold.pgops.plater.color.${r.color}`) },
    {
      id: "fee",
      header: t("gold.pgops.plater.fee"),
      cell: (r) => <span className="tabular-nums">{g.amount(r.fee)}</span>,
      align: "end",
    },
    {
      id: "del",
      header: "",
      align: "end",
      cell: (r) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t("gold.pgops.alloy.delete_row")}
          onClick={() => removeFee(r)}
          data-testid="plater-fee-delete"
        >
          <Trash2 aria-hidden />
        </Button>
      ),
    },
  ];

  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.pgops.plater.title")}
      description={t("gold.pgops.plater.hint")}
      submitLabel={t("gold.pgops.plater.save_fee")}
      pending={saveFee.isPending}
      onSubmit={submit}
      testId="platers-dialog"
    >
      <FKeys>
        <Section title={t("gold.pgops.plater.sec_list")} cols={1} testId="plater-sec-list">
          <div className="flex items-end gap-2">
            <TextField
              className="flex-1"
              label={t("gold.pgops.plater.name")}
              value={newName}
              onChange={setNewName}
              autoFocus
              testId="plater-name"
              example={t("gold.example.name")}
            />
            <Button type="button" variant="outline" onClick={addPlater} data-testid="plater-add">
              <Plus aria-hidden />
              {t("gold.pgops.plater.add")}
            </Button>
          </div>
          <DataTable
            viewKey="gold-platers-1"
            testId="plater-table"
            caption={t("gold.pgops.plater.sec_list")}
            columns={platerColumns}
            rows={(platers.data ?? []).map((p) => ({ id: p.id, name: p.name }))}
            rowId={(p) => p.id}
            emptyText={t("gold.pgops.plater.empty")}
          />
        </Section>

        <Section title={t("gold.pgops.plater.sec_fee")} cols={3} testId="plater-sec-fee">
          <LookupField
            example={t("gold.example.name")}
            label={t("gold.pgops.plater.name")}
            value={platerId}
            onChange={setPlaterId}
            options={platerOptions}
            error={tried && !platerId ? t("gold.validation.required") : null}
            required
            testId="plater-select"
          />
          <LookupField
            label={t("gold.pgops.plater.kind")}
            value={color}
            onChange={(v) => setColor(v as PlatingColor)}
            options={colorOptions}
            testId="plater-color"
          />
          <TextField
            example={t("gold.example.wage")}
            label={t("gold.pgops.plater.fee")}
            value={fee}
            onChange={setFee}
            dir="ltr"
            inputMode="decimal"
            error={tried && feeError ? t(feeError) : null}
            required
            entry="money"
            testId="plater-fee"
          />
        </Section>

        <DataTable
          viewKey="gold-platers-2"
          testId="plater-fee-table"
          caption={t("gold.pgops.plater.sec_fee")}
          columns={feeColumns}
          rows={fees.data ?? []}
          rowId={(r) => r.id}
          emptyText={t("gold.pgops.plater.fee_empty")}
        />
      </FKeys>
    </FormDialog>
  );
}
