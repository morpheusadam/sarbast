import type { CustodyItem } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, PhotoField, QueryState, StatusChip, useToast } from "@sarbast/ui-kit";
import { Pencil, Plus, RotateCcw, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  toGrams,
  workingDay,
  useGoldErrorText,
  useGoldFormat,
  useGoldMutation,
  useGoldQuery,
  usePartyOptions,
} from "./lib";
import { QuickParty } from "./quick-party";
import { FormDialog, LookupField, Screen, TextField, useNewKey } from "./ui";
import { PickField } from "./pick-field";

/** Grams text ("4.25") to whole milligrams, without floats. */
function mgOf(text: string): bigint {
  const [whole = "0", frac = ""] = text.replace(",", ".").split(".");
  return BigInt(whole || "0") * 1000n + BigInt(frac.padEnd(3, "0").slice(0, 3) || "0");
}

function gramsOf(mg: bigint): string {
  return `${mg / 1000n}.${String(mg % 1000n).padStart(3, "0")}`;
}

const KINDS: readonly CustodyItem["kind"][] = ["held", "non_cash"];

/** Held coins and gold of customers, and non-cash items (TP-056, TP-310): a register, no postings. */
export function CustodyScreen() {
  const t = useT();
  const fmt = useFormat();
  const g = useGoldFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const list = useGoldQuery("gold.custody.list", {});
  const settle = useGoldMutation("gold.custody.settle");
  const [editing, setEditing] = useState<CustodyItem | "new" | null>(null);
  useNewKey(() => setEditing("new"), editing === null);

  const owners = useMemo(() => {
    const by = new Map<string, { name: string; count: number; mg: bigint }>();
    for (const c of list.data ?? []) {
      if (c.settled_date || c.kind !== "held") continue;
      const row = by.get(c.party_id) ?? { name: c.party ?? "", count: 0, mg: 0n };
      row.count += c.qty;
      row.mg += mgOf(c.weight);
      by.set(c.party_id, row);
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list.data]);

  const columns: DataColumn<CustodyItem>[] = [
    { id: "date", header: t("gold.custody.date"), cell: (c) => fmt.date(c.date), sortValue: (c) => c.date },
    { id: "kind", header: t("gold.custody.kind"), cell: (c) => t(`gold.custody.kinds.${c.kind}`) },
    { id: "party", header: t("gold.custody.party"), cell: (c) => c.party ?? "", sortValue: (c) => c.party ?? "" },
    {
      id: "name",
      header: t("gold.custody.name"),
      cell: (c) => (c.code ? `${c.name} (${c.code})` : c.name),
      sortValue: (c) => c.name,
    },
    { id: "qty", header: t("gold.custody.qty"), cell: (c) => fmt.number(c.qty), align: "end" },
    { id: "weight", header: t("gold.custody.weight"), cell: (c) => g.grams(c.weight), align: "end" },
    {
      id: "status",
      header: t("gold.custody.status"),
      cell: (c) =>
        c.settled_date ? (
          <StatusChip tone="neutral">{t("gold.custody.settled_on", { date: fmt.date(c.settled_date) })}</StatusChip>
        ) : (
          <StatusChip tone="warning">{t("gold.custody.open")}</StatusChip>
        ),
    },
    {
      id: "actions",
      header: "",
      align: "end",
      cell: (c) => (
        <span className="inline-flex gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${t("gold.custody.edit")}: ${c.name}`}
            onClick={() => setEditing(c)}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={settle.isPending}
            data-testid={c.settled_date ? "custody-reopen" : "custody-settle"}
            onClick={() =>
              settle.mutate(
                { id: c.id, undo: c.settled_date !== null },
                { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
              )
            }
          >
            {c.settled_date ? <RotateCcw aria-hidden /> : <Undo2 aria-hidden />}
            {t(c.settled_date ? "gold.custody.reopen" : "gold.custody.settle")}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <Screen
      title={t("gold.custody.title")}
      description={t("gold.custody.description")}
      testId="gold-custody"
      actions={
        <Button onClick={() => setEditing("new")} data-testid="custody-add">
          <Plus aria-hidden />
          {t("gold.custody.add")}
        </Button>
      }
    >
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={4}
      >
        {owners.length > 0 ? (
          <section aria-label={t("gold.custody.by_owner")} data-testid="custody-owners" className="mb-4">
            <h2 className="mb-2 text-sm font-medium">{t("gold.custody.by_owner")}</h2>
            <ul className="grid gap-1 text-sm">
              {owners.map((o) => (
                <li key={o.name} className="flex justify-between gap-4 border-b py-1">
                  <span>{o.name}</span>
                  <span className="tabular-nums">
                    {t("gold.custody.owner_line", { count: fmt.number(o.count), weight: g.grams(gramsOf(o.mg)) })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <DataTable
          viewKey="gold-custody-1"
          testId="custody-table"
          caption={t("gold.custody.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(c) => c.id}
          searchText={(c) => `${c.name} ${c.code ?? ""} ${c.party ?? ""} ${c.note ?? ""}`}
          emptyText={t("gold.custody.empty")}
        />
      </QueryState>
      {editing ? <CustodyDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}

function CustodyDialog({ item, onClose }: { item: CustodyItem | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const parties = usePartyOptions();
  const save = useGoldMutation("gold.custody.save");
  const [kind, setKind] = useState<CustodyItem["kind"]>(item?.kind ?? "held");
  const [party, setParty] = useState(item?.party_id ?? "");
  const [to, setTo] = useState(item?.to_party_id ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [date, setDate] = useState(item?.date ?? workingDay());
  const [qty, setQty] = useState(String(item?.qty ?? 1));
  const [weight, setWeight] = useState(item && Number(item.weight) ? item.weight : "");
  const [note, setNote] = useState(item?.note ?? "");
  const [tried, setTried] = useState(false);
  const missing = t("gold.validation.required");
  const count = Number(toGrams(qty) ?? Number.NaN);
  const grams = weight.trim() ? toGrams(weight) : "0";

  const submit = () => {
    setTried(true);
    if (!party || !name.trim() || !Number.isInteger(count) || count < 1 || grams === null) return;
    save.mutate(
      {
        id: item?.id,
        kind,
        party_id: party,
        name: name.trim(),
        date,
        code: code.trim() || undefined,
        qty: count,
        weight: grams,
        to_party_id: to || undefined,
        note: note.trim() || undefined,
      },
      { onSuccess: onClose, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t(item ? "gold.custody.edit" : "gold.custody.add")}
      description={t("gold.custody.description")}
      submitLabel={t("gold.custody.save")}
      pending={save.isPending}
      onSubmit={submit}
      wide
      testId="custody-dialog"
    >
      <PickField
        label={t("gold.custody.kind")}
        value={kind}
        onChange={(v) => setKind(v as CustodyItem["kind"])}
        options={KINDS.map((k) => ({ value: k, label: t(`gold.custody.kinds.${k}`) }))}
        testId="custody-kind"
        autoFocus
      />
      <LookupField
        example={t("gold.example.name")}
        label={t("gold.custody.party")}
        value={party}
        onChange={setParty}
        options={parties}
        error={tried && !party ? missing : undefined}
        required
        testId="custody-party"
      />
      <QuickParty onCreated={setParty} />
      <TextField
        label={t("gold.custody.name")}
        value={name}
        onChange={setName}
        error={tried && !name.trim() ? missing : undefined}
        required
        testId="custody-name"
        example={t("gold.example.name")}
      />
      <TextField
        label={t("gold.custody.code")}
        value={code}
        onChange={setCode}
        testId="custody-code"
        example={t("gold.example.code")}
      />
      <TextField label={t("gold.custody.date")} value={date} onChange={setDate} type="date" testId="custody-date" />
      <TextField
        label={t("gold.custody.qty")}
        value={qty}
        onChange={setQty}
        inputMode="decimal"
        testId="custody-qty"
        entry="number"
        example={t("gold.example.count")}
      />
      <TextField
        label={t("gold.custody.weight")}
        value={weight}
        onChange={setWeight}
        inputMode="decimal"
        testId="custody-weight"
        entry="weight"
        example={t("gold.example.weight")}
      />
      <LookupField
        example={t("gold.example.name")}
        label={t("gold.custody.to_party")}
        value={to}
        onChange={setTo}
        options={parties}
        testId="custody-to"
        none
      />
      <QuickParty onCreated={setTo} />
      <TextField
        label={t("gold.custody.note")}
        value={note}
        onChange={setNote}
        testId="custody-note"
        example={t("gold.example.note")}
      />
      {item ? <CustodyPhoto item={item} /> : null}
    </FormDialog>
  );
}

/** The picture of the item; saved as soon as it is picked, apart from the rest of the form. */
function CustodyPhoto({ item }: { item: CustodyItem }) {
  const toast = useToast();
  const errorText = useGoldErrorText();
  const [has, setHas] = useState(item.has_photo);
  const photo = useGoldQuery("gold.custody.photo", { id: item.id });
  const save = useGoldMutation("gold.custody.set_photo");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  return (
    <PhotoField
      url={has ? photo.data?.data_url : null}
      alt={item.name}
      busy={save.isPending}
      onError={fail}
      onChange={(next) =>
        save.mutate({ id: item.id, photo: next }, { onSuccess: (r) => setHas(r.has_photo), onError: fail })
      }
    />
  );
}
