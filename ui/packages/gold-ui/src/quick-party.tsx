import type { PartyKind } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { useCreateParty, useGoldErrorText } from "./lib";
import { FormDialog, LookupField, TextField } from "./ui";

const KINDS: readonly PartyKind[] = ["customer", "supplier", "both", "employee", "other"];

/** «+ New party» beside a party picker, so a voucher is never abandoned to add a contact (exam 88). */
export function QuickParty({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const create = useCreateParty();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PartyKind>("customer");
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const close = () => {
    setOpen(false);
    setName("");
    setPhone("");
    setKind("customer");
    setTried(false);
  };
  const submit = () => {
    setTried(true);
    if (!name.trim()) return;
    create.mutate(
      { name: name.trim(), kind, phone },
      {
        onSuccess: (p) => {
          toast.add({ title: t("core.contact.created_toast", { name: p.name }), type: "success" });
          onCreated(p.id);
          close();
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} data-testid="quick-party-open">
        <UserPlus aria-hidden />
        {t("core.contact.quick_new")}
      </Button>
      {open ? (
        <FormDialog
          open
          onOpenChange={(o) => (o ? undefined : close())}
          title={t("core.contact.new")}
          submitLabel={t("core.common.save")}
          pending={create.isPending}
          onSubmit={submit}
          testId="quick-party-dialog"
        >
          <TextField
            label={t("core.contact.name")}
            value={name}
            onChange={setName}
            required
            autoFocus
            error={tried && !name.trim() ? t("core.error.party.name_required") : null}
            example={t("gold.example.name")}
          />
          <LookupField
            example={t("gold.example.party_kind")}
            label={t("core.contact.kind")}
            value={kind}
            onChange={(v) => setKind(v as PartyKind)}
            options={KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) }))}
          />
          <TextField
            label={t("core.contact.phone")}
            example={t("gold.example.phone")}
            type="tel"
            value={phone}
            onChange={setPhone}
          />
        </FormDialog>
      ) : null}
    </>
  );
}
