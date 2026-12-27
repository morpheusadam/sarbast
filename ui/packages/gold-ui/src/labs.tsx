import { capCall, capQuery, type Party, type PartyInput, useCoreClient } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, type DataColumn, DataTable, useToast } from "@sarbast/ui-kit";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { useGoldErrorText } from "./lib";
import { FKeys, Section } from "./ops-ui";
import { FormDialog, TextField } from "./ui";

/** Contacts tagged as labs (TRAYGIRI list), with every phone and the address. */
export function useLabParties() {
  return useQuery(capQuery(useCoreClient(), "core.party.list", { kind: "all", role: "lab" }));
}

const asInput = (p: Party): PartyInput => ({
  name: p.name,
  kind: p.kind,
  phone: p.phone,
  city: p.city,
  credit_limit_minor: p.credit_limit ? p.credit_limit.minor : null,
  tax_id: p.tax_id,
  address: p.address,
  notes: p.notes,
  phone2: p.phone2,
  phone3: p.phone3,
  phone4: p.phone4,
  group: p.group,
  roles: p.roles ?? ["lab"],
});

/** Saves a lab: a new contact tagged lab, or a changed one. */
function useSaveLab() {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ lab, input, active }: { lab: Party | null; input: PartyInput; active?: boolean }) => {
      const key = { idempotencyKey: globalThis.crypto?.randomUUID?.() };
      if (!lab) return capCall(client, "core.party.create", input, key);
      return capCall(client, "core.party.update", { ...input, id: lab.id, active }, key);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
}

/** Add or change a lab (TRAYGIRI): name, address and four phone numbers; F6 saves, Esc closes. */
export function LabEditorDialog({ lab, onClose }: { lab?: Party | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const save = useSaveLab();
  const [name, setName] = useState(lab?.name ?? "");
  const [address, setAddress] = useState(lab?.address ?? "");
  const [phone, setPhone] = useState(lab?.phone ?? "");
  const [phone2, setPhone2] = useState(lab?.phone2 ?? "");
  const [phone3, setPhone3] = useState(lab?.phone3 ?? "");
  const [phone4, setPhone4] = useState(lab?.phone4 ?? "");
  const [tried, setTried] = useState(false);

  const submit = () => {
    setTried(true);
    if (!name.trim()) return;
    const base: PartyInput = lab
      ? asInput(lab)
      : {
          name: "",
          kind: "supplier",
          phone: "",
          city: "",
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: "",
          roles: ["lab"],
        };
    save.mutate(
      {
        lab: lab ?? null,
        input: {
          ...base,
          name: name.trim(),
          address: address.trim(),
          phone: phone.trim(),
          phone2: phone2.trim(),
          phone3: phone3.trim(),
          phone4: phone4.trim(),
        },
        active: lab ? lab.active : undefined,
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.assay.lab_saved"), type: "success" });
          onClose();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t(lab ? "gold.assay.edit_lab" : "gold.assay.add_lab")}
      submitLabel={t("gold.pgops.save_f6")}
      pending={save.isPending}
      onSubmit={submit}
      testId="assay-lab-dialog"
    >
      <FKeys>
        <Section title={t("gold.pgops.lab.section")} testId="assay-lab-section">
          <TextField
            label={t("gold.assay.lab_name")}
            value={name}
            onChange={setName}
            error={tried && !name.trim() ? t("gold.validation.required") : null}
            required
            autoFocus
            testId="assay-lab-name"
            example={t("gold.example.name")}
          />
          <TextField
            example={t("gold.example.address")}
            label={t("gold.pgops.lab.address")}
            value={address}
            onChange={setAddress}
            testId="assay-lab-address"
          />
          <TextField
            example={t("gold.example.phone")}
            label={t("gold.pgops.lab.phone", { n: "1" })}
            value={phone}
            onChange={setPhone}
            dir="ltr"
            inputMode="tel"
            testId="assay-lab-phone"
          />
          <TextField
            example={t("gold.example.phone")}
            label={t("gold.pgops.lab.phone", { n: "2" })}
            value={phone2}
            onChange={setPhone2}
            dir="ltr"
            inputMode="tel"
            testId="assay-lab-phone2"
          />
          <TextField
            example={t("gold.example.phone")}
            label={t("gold.pgops.lab.phone", { n: "3" })}
            value={phone3}
            onChange={setPhone3}
            dir="ltr"
            inputMode="tel"
            testId="assay-lab-phone3"
          />
          <TextField
            example={t("gold.example.phone")}
            label={t("gold.pgops.lab.phone", { n: "4" })}
            value={phone4}
            onChange={setPhone4}
            dir="ltr"
            inputMode="tel"
            testId="assay-lab-phone4"
          />
        </Section>
      </FKeys>
    </FormDialog>
  );
}

/** The labs list (TRAYGIRI grid) with edit and archive; archived labs are hidden, never deleted. */
export function LabManagerDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const labs = useLabParties();
  const save = useSaveLab();
  const [editing, setEditing] = useState<Party | null | undefined>(undefined);

  const archive = (lab: Party) =>
    save.mutate(
      { lab, input: asInput(lab), active: false },
      {
        onSuccess: () => toast.add({ title: t("gold.pgops.lab.archived"), type: "success" }),
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  const columns: DataColumn<Party>[] = [
    { id: "name", header: t("gold.assay.lab_name"), cell: (l) => l.name, sortValue: (l) => l.name },
    { id: "address", header: t("gold.pgops.lab.address"), cell: (l) => l.address },
    {
      id: "phones",
      header: t("gold.assay.lab_phone"),
      cell: (l) => <span dir="ltr">{[l.phone, l.phone2, l.phone3, l.phone4].filter(Boolean).join(" / ")}</span>,
    },
    {
      id: "act",
      header: "",
      align: "end",
      cell: (l) => (
        <span className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(l)} data-testid="lab-edit">
            <Pencil aria-hidden />
            {t("gold.pgops.lab.edit")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => archive(l)} data-testid="lab-archive">
            <Archive aria-hidden />
            {t("gold.pgops.lab.archive")}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <>
      <LabManagerBody onClose={onClose} columns={columns} rows={labs.data ?? []} onNew={() => setEditing(null)} />
      {editing !== undefined ? <LabEditorDialog lab={editing} onClose={() => setEditing(undefined)} /> : null}
    </>
  );
}

function LabManagerBody({
  onClose,
  columns,
  rows,
  onNew,
}: {
  onClose: () => void;
  columns: DataColumn<Party>[];
  rows: Party[];
  onNew: () => void;
}) {
  const t = useT();
  return (
    <FormDialog
      open
      wide
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.pgops.lab.manage")}
      description={t("gold.pgops.lab.manage_hint")}
      submitLabel={t("gold.pgops.close_esc")}
      pending={false}
      onSubmit={onClose}
      testId="assay-lab-manager"
    >
      <div className="flex justify-end">
        <Button type="button" variant="outline" onClick={onNew} data-testid="lab-new">
          <Plus aria-hidden />
          {t("gold.assay.add_lab")}
        </Button>
      </div>
      <DataTable
        viewKey="gold-labs-1"
        testId="assay-lab-table"
        caption={t("gold.pgops.lab.manage")}
        columns={columns}
        rows={rows}
        rowId={(l) => l.id}
        searchText={(l) => `${l.name} ${l.phone} ${l.address}`}
        emptyText={t("gold.pgops.lab.empty")}
      />
    </FormDialog>
  );
}
