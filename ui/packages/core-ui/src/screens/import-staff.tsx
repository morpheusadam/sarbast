import { STAFF_ROLES, type StaffRole } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, FormField, Input, useToast } from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop } from "../shop";
import { Panel, SelectField, TextField } from "../ui";

type Person = { name: string; email: string | null; role: StaffRole };

/**
 * The people of an imported shop. Nothing is made for them until the button is pressed: then a one-time
 * code, with which they sign up and set their own password. The server lets only who may invite read it.
 */
export function ImportStaff() {
  const t = useT();
  const shop = useShop();
  const { data } = useCoreQuery("core.zhmeryar.staff", {}, shop);
  if (!shop || !data?.items.length) return null;
  return (
    <Panel title={t("core.zhmeryar.staff.title")} testId="import-staff">
      <p className="text-small text-muted-foreground">{t("core.zhmeryar.staff.hint")}</p>
      <ul className="flex flex-col divide-y">
        {data.items.map((p, i) => (
          <StaffRow key={p.email ?? p.name} person={p} id={`import-staff-${i}`} />
        ))}
      </ul>
    </Panel>
  );
}

function StaffRow({ person, id }: { person: Person; id: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const invite = useCoreMutation("core.member.invite");
  const [email, setEmail] = useState(person.email ?? "");
  const [role, setRole] = useState<StaffRole>(person.role);
  const [code, setCode] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void invite.mutateAsync({ email: email.trim(), roles: [...STAFF_ROLES[role]] }).then(
      (r) => setCode(r.token),
      (error: unknown) => toast.add({ title: errorText(error), type: "error" }),
    );
  };
  return (
    <li className="py-3" data-testid={id}>
      <form className="flex flex-col gap-2" onSubmit={submit}>
        <p className="font-medium">
          <bdi>{person.name}</bdi>
        </p>
        <div className="grid items-end gap-2 md:grid-cols-[1fr_12rem_auto]">
          <TextField
            label={t("core.settings.users.invite_email")}
            dir="ltr"
            required
            value={email}
            onChange={(v) => {
              setEmail(v);
              setCode(null);
            }}
          />
          <SelectField
            label={t("core.access.staff.job")}
            value={role}
            onChange={(v) => {
              setRole(v as StaffRole);
              setCode(null);
            }}
            options={(Object.keys(STAFF_ROLES) as StaffRole[]).map((r) => ({
              value: r,
              label: t(`shell.user.role_${r}`),
            }))}
          />
          <Button type="submit" variant="secondary" disabled={invite.isPending || code !== null}>
            {t("core.settings.users.invite_submit")}
          </Button>
        </div>
        {code ? (
          <div className="flex flex-col gap-1" role="status">
            <FormField label={t("core.settings.users.invite_code")} htmlFor={`${id}-code`}>
              <Input id={`${id}-code`} dir="ltr" readOnly value={code} onFocus={(e) => e.target.select()} />
            </FormField>
            <p className="text-small text-muted-foreground">{t("core.settings.users.invite_hint")}</p>
          </div>
        ) : null}
      </form>
    </li>
  );
}
