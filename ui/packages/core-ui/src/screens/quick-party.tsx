import { type PartyKind } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, foldText, useToast } from "@sarbast/ui-kit";
import { UserPlus } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop } from "../shop";
import { FormDialog, SelectField, TextField } from "../ui";

const KINDS: readonly PartyKind[] = ["customer", "supplier", "both", "employee", "other"];

/** «+ New party» beside a party picker: name, type and phone, so a form never has to be left (exam 88). */
export function QuickParty({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useCoreMutation("core.party.create");
  const existing = useCoreQuery("core.party.list", { all: true });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PartyKind>("customer");
  const [phone, setPhone] = useState("");
  const [tried, setTried] = useState(false);
  const shop = useShop();
  const [more, setMore] = useState(false);
  const [address, setAddress] = useState("");
  const [taxId, setTaxId] = useState("");
  const nextCode = useCoreQuery("core.party.next_code", { kind }, shop && open).data?.code;
  const close = () => {
    setOpen(false);
    setName("");
    setPhone("");
    setAddress("");
    setTaxId("");
    setMore(false);
    setKind("customer");
    setTried(false);
  };
  // G-C53: warn (never block) when a party with the same folded name or phone already exists.
  const folded = foldText(name.trim());
  const twin = folded
    ? (existing.data ?? []).find(
        (p) =>
          foldText(p.name) === folded || (!!phone.trim() && p.phone.replace(/\D/g, "") === phone.replace(/\D/g, "")),
      )
    : undefined;
  const submit = () => {
    setTried(true);
    if (!name.trim()) return;
    create.mutate(
      {
        name: name.trim(),
        kind,
        phone,
        phone2: "",
        phone3: "",
        phone4: "",
        group: "",
        city: "",
        credit_limit_minor: null,
        tax_id: taxId.trim(),
        address: address.trim(),
        notes: "",
      },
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
            example={t("core.example.person")}
            hint={twin ? t("core.contact.duplicate_hint", { name: twin.name }) : undefined}
            error={tried && !name.trim() ? t("core.error.party.name_required") : null}
            testId="quick-party-name"
          />
          <SelectField
            label={t("core.contact.kind")}
            value={kind}
            onChange={(v) => setKind(v as PartyKind)}
            options={KINDS.map((k) => ({ value: k, label: t(`core.party_kind.${k}`) }))}
          />
          <TextField
            label={t("core.contact.phone")}
            type="tel"
            value={phone}
            onChange={setPhone}
            example={t("core.example.phone")}
            testId="quick-party-phone"
          />
          {shop ? (
            <>
              {nextCode ? (
                <p className="text-muted-foreground" data-testid="quick-party-code">
                  {t("core.people.next_code")} <bdi dir="ltr">{nextCode}</bdi>
                </p>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                className="h-11 self-start"
                aria-expanded={more}
                onClick={() => setMore(!more)}
                data-testid="quick-party-more"
              >
                {t("core.people.more")}
              </Button>
              {more ? (
                <>
                  <TextField
                    label={t("core.contact.address")}
                    value={address}
                    onChange={setAddress}
                    testId="quick-party-address"
                  />
                  <TextField
                    label={t("core.contact.tax_id")}
                    value={taxId}
                    onChange={setTaxId}
                    testId="quick-party-tax"
                  />
                </>
              ) : null}
            </>
          ) : null}
        </FormDialog>
      ) : null}
    </>
  );
}
