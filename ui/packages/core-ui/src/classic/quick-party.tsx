import type { Party } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { FormField, Textarea, useToast } from "@sarbast/ui-kit";
import { type KeyboardEvent, type SyntheticEvent, useId, useState } from "react";
import { useCoreMutation, useErrorText, useFieldErrors } from "../lib";
import { FormDialog, TextField } from "../ui";

/** A new contact without leaving the form that needs one: four fields, saved for sales and purchases alike. */
export function QuickPartyDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (party: Party) => void;
  name?: string;
}) {
  // mounted only while open, so every opening starts clean
  return props.open ? <QuickPartyForm {...props} /> : null;
}

// React bubbles a portal's events to the form that opened it, which must not be submitted or walked by them
const stopSubmit = (e: SyntheticEvent) => e.stopPropagation();
const stopEnter = (e: KeyboardEvent) => {
  if (e.key === "Enter") e.stopPropagation();
};

function QuickPartyForm({ onOpenChange, onCreated, name: typed = "" }: Parameters<typeof QuickPartyDialog>[0]) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useCoreMutation("core.party.create");
  const server = useFieldErrors(create.error);
  const addressId = useId();
  const [name, setName] = useState(typed);
  const [phone, setPhone] = useState("");
  const [taxId, setTaxId] = useState("");
  const [address, setAddress] = useState("");
  const [tried, setTried] = useState(false);
  const submit = () => {
    setTried(true);
    if (!name.trim() || create.isPending) return;
    create.mutate(
      {
        name: name.trim(),
        kind: "both",
        phone: phone.trim(),
        city: "",
        credit_limit_minor: null,
        tax_id: taxId.trim(),
        address: address.trim(),
        notes: "",
      },
      {
        onSuccess: (party) => {
          onCreated(party);
          onOpenChange(false);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  return (
    <div className="contents" onSubmit={stopSubmit} onKeyDown={stopEnter}>
      <FormDialog
        open
        onOpenChange={onOpenChange}
        title={t("core.classic.people.quick_title")}
        submitLabel={t("core.classic.people.quick_save")}
        pending={create.isPending}
        onSubmit={submit}
        testId="classic-quick-party"
      >
        <TextField
          label={t("core.classic.name")}
          value={name}
          onChange={setName}
          required
          autoFocus
          noExample
          error={(tried && !name.trim() ? t("core.validation.required") : null) ?? server.name}
          testId="classic-quick-party-name"
        />
        <TextField label={t("core.classic.phone")} value={phone} onChange={setPhone} dir="ltr" noExample />
        <TextField label={t("core.classic.people.quick_tax")} value={taxId} onChange={setTaxId} dir="ltr" noExample />
        <FormField label={t("core.classic.address")} htmlFor={addressId}>
          <Textarea id={addressId} rows={2} value={address} onChange={(e) => setAddress(e.target.value)} />
        </FormField>
      </FormDialog>
    </div>
  );
}
