import type { User } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button, FormField, Input, NativeSelect, NumberInput, Switch, useToast } from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { useCoreMutation, useDynamicT, useErrorText } from "../lib";
import { Panel } from "../ui";

/** Areas with a view role and a manage role in the backend policies. */
const AREAS = ["ledger", "party", "stock", "trade", "money", "setup", "gold"] as const;
type Area = (typeof AREAS)[number];

const viewRole = (area: Area) => (area === "ledger" ? "ledger.clerk" : `${area}.viewer`);
const manageRole = (area: Area) => (area === "ledger" ? "ledger.accountant" : `${area}.manager`);

/** The role shown in lists: owner, then admin, then the first area role. */
export function mainRole(roles: readonly string[]): string {
  return ["owner", "admin"].find((r) => roles.includes(r)) ?? roles.find((r) => r.includes(".")) ?? "member";
}

/** One level per area, or admin for everything. Roles it does not know are kept. */
export function RoleEditor({
  roles,
  onChange,
  idPrefix,
}: {
  roles: string[];
  onChange: (roles: string[]) => void;
  idPrefix: string;
}) {
  const t = useT();
  const { enabled } = useModules();
  const areas = AREAS.filter((a) => a !== "gold" || enabled.some((m) => m.id === "gold"));
  const admin = roles.includes("admin");
  const set = (area: Area, role: string) => {
    const rest = roles.filter((r) => r !== viewRole(area) && r !== manageRole(area) && r !== "member");
    onChange(role ? [...rest, role] : rest.length ? rest : ["member"]);
  };
  return (
    <fieldset className="flex flex-col gap-2" data-testid={`${idPrefix}-roles`}>
      <legend className="pb-1 text-small font-semibold">{t("core.settings.users.access")}</legend>
      <label className="flex min-h-touch items-center justify-between gap-3 text-small lg:min-h-9">
        {t("core.settings.users.access_admin")}
        <Switch
          checked={admin}
          onCheckedChange={(on) => onChange(on ? [...roles, "admin"] : roles.filter((r) => r !== "admin"))}
          aria-label={t("core.settings.users.access_admin")}
        />
      </label>
      {areas.map((area) => (
        <div key={area} className="flex items-center justify-between gap-3 text-small">
          <label htmlFor={`${idPrefix}-${area}`}>{t(`core.settings.users.area.${area}`)}</label>
          <NativeSelect
            id={`${idPrefix}-${area}`}
            disabled={admin}
            value={
              roles.includes(manageRole(area)) ? manageRole(area) : roles.includes(viewRole(area)) ? viewRole(area) : ""
            }
            onChange={(e) => set(area, e.target.value)}
          >
            <option value="">{t("core.settings.users.level_none")}</option>
            <option value={viewRole(area)}>{t("core.settings.users.level_view")}</option>
            <option value={manageRole(area)}>{t("core.settings.users.level_manage")}</option>
          </NativeSelect>
        </div>
      ))}
    </fieldset>
  );
}

/** The access of one existing user, saved as the full role list. */
export function UserAccess({ user, pending, onSave }: { user: User; pending: boolean; onSave: (u: User) => void }) {
  const t = useT();
  const [roles, setRoles] = useState(user.roles);
  const [cap, setCap] = useState(user.limits?.max_invoice_minor ?? "");
  const [pct, setPct] = useState(user.limits?.max_discount_pct ?? "");
  const [maxLines, setMaxLines] = useState(user.limits?.max_lines ?? "");
  const [linePct, setLinePct] = useState(user.limits?.max_line_discount_pct ?? "");
  const [noVoid, setNoVoid] = useState(user.limits?.no_void ?? false);
  const [scaleOnly, setScaleOnly] = useState(user.limits?.scale_only ?? false);
  const [enterNo, setEnterNo] = useState(user.limits?.enter_doc_number ?? false);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          ...user,
          roles,
          role_id: mainRole(roles),
          limits: {
            max_invoice_minor: cap.replace(/\D/g, ""),
            max_discount_pct: pct.replace(/\D/g, "").slice(0, 3),
            max_line_discount_pct: linePct.replace(/\D/g, "").slice(0, 3),
            max_lines: maxLines.replace(/\D/g, "").slice(0, 4),
            no_void: noVoid,
            scale_only: scaleOnly,
            enter_doc_number: enterNo,
          },
        });
      }}
    >
      <RoleEditor roles={roles} onChange={setRoles} idPrefix="user" />
      <fieldset className="flex flex-col gap-2" data-testid="user-limits">
        <legend className="pb-1 text-small font-semibold">{t("core.settings.users.limits")}</legend>
        <FormField label={t("core.settings.users.limit_amount")} htmlFor="user-limit-amount">
          <NumberInput
            id="user-limit-amount"
            dir="ltr"
            group={false}
            spreadsheet="number"
            value={cap}
            onValueChange={setCap}
          />
        </FormField>
        <FormField label={t("core.settings.users.limit_discount")} htmlFor="user-limit-discount">
          <NumberInput
            id="user-limit-discount"
            dir="ltr"
            group={false}
            spreadsheet="number"
            value={pct}
            onValueChange={setPct}
          />
        </FormField>
        <FormField label={t("core.settings.users.limit_line_discount")} htmlFor="user-limit-line-discount">
          <NumberInput
            id="user-limit-line-discount"
            dir="ltr"
            group={false}
            spreadsheet="number"
            value={linePct}
            onValueChange={setLinePct}
          />
        </FormField>
        <FormField label={t("core.settings.users.limit_max_lines")} htmlFor="user-limit-max-lines">
          <NumberInput
            id="user-limit-max-lines"
            dir="ltr"
            group={false}
            spreadsheet="number"
            value={maxLines}
            onValueChange={setMaxLines}
          />
        </FormField>
        <label className="flex min-h-touch items-center justify-between gap-3 text-small lg:min-h-9">
          {t("core.settings.users.limit_no_void")}
          <Switch checked={noVoid} onCheckedChange={setNoVoid} aria-label={t("core.settings.users.limit_no_void")} />
        </label>
        <label className="flex min-h-touch items-center justify-between gap-3 text-small lg:min-h-9">
          {t("core.settings.users.limit_scale_only")}
          <Switch
            checked={scaleOnly}
            onCheckedChange={setScaleOnly}
            aria-label={t("core.settings.users.limit_scale_only")}
          />
        </label>
        <label className="flex min-h-touch items-center justify-between gap-3 text-small lg:min-h-9">
          {t("core.settings.users.limit_enter_doc_number")}
          <Switch
            checked={enterNo}
            onCheckedChange={setEnterNo}
            aria-label={t("core.settings.users.limit_enter_doc_number")}
          />
        </label>
      </fieldset>
      <Button type="submit" disabled={pending} data-testid="save-access">
        {t("core.settings.users.save_access")}
      </Button>
    </form>
  );
}

/** An invite is a one-time code bound to an email address; nothing is sent for you. */
export function InviteUser() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const invite = useCoreMutation("core.member.invite");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState(["member"]);
  const [code, setCode] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setCode(null);
    void invite.mutateAsync({ email: email.trim(), roles }).then(
      (r) => setCode(r.token),
      (error: unknown) => toast.add({ title: errorText(error), type: "error" }),
    );
  };
  return (
    <Panel title={t("core.settings.users.invite_title")}>
      <form className="flex max-w-md flex-col gap-3" onSubmit={submit} data-testid="invite-form">
        <FormField label={t("core.settings.users.invite_email")} htmlFor="invite-email" required>
          <Input
            example={t("core.example.email")}
            id="invite-email"
            type="email"
            dir="ltr"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </FormField>
        <RoleEditor roles={roles} onChange={setRoles} idPrefix="invite" />
        <Button type="submit" disabled={invite.isPending}>
          {t("core.settings.users.invite_submit")}
        </Button>
      </form>
      {code ? (
        <div className="flex max-w-md flex-col gap-2" role="status">
          <FormField label={t("core.settings.users.invite_code")} htmlFor="invite-code">
            <Input id="invite-code" dir="ltr" readOnly value={code} onFocus={(e) => e.target.select()} />
          </FormField>
          <p className="text-small text-muted-foreground">{t("core.settings.users.invite_hint")}</p>
        </div>
      ) : null}
    </Panel>
  );
}

const FIELDS = ["current", "next", "repeat"] as const;

/** An admin sets a new password for a member. The server refuses owners and shared accounts. */
export function ResetPassword({ user }: { user: User }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const reset = useCoreMutation("core.member.password");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    void reset.mutateAsync({ user_id: user.id, new_password: next }).then(
      () => {
        setNext("");
        toast.add({ title: t("core.users.reset.done"), type: "success" });
      },
      (err: unknown) => setError(errorText(err)),
    );
  };
  return (
    <form className="mt-4 flex flex-col gap-2" onSubmit={submit} data-testid="reset-password-form">
      <FormField label={t("core.users.reset.title")} htmlFor="reset-password" required>
        <Input
          id="reset-password"
          type="password"
          required
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </FormField>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="secondary" disabled={reset.isPending || next === ""}>
        {t("core.users.reset.submit")}
      </Button>
    </form>
  );
}

/** Change your own password. Other sessions are signed out by the server. */
export function AccountSection() {
  const t = useT();
  const dt = useDynamicT();
  const toast = useToast();
  const errorText = useErrorText();
  const change = useCoreMutation("core.account.password");
  const [values, setValues] = useState({ current: "", next: "", repeat: "" });
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (values.next !== values.repeat) {
      setError(t("core.settings.account.mismatch"));
      return;
    }
    setError(null);
    void change.mutateAsync({ current_password: values.current, new_password: values.next }).then(
      () => {
        setValues({ current: "", next: "", repeat: "" });
        toast.add({ title: t("core.settings.account.changed"), type: "success" });
      },
      (err: unknown) => setError(errorText(err)),
    );
  };
  return (
    <Panel title={t("core.settings.account.title")}>
      <form className="flex max-w-md flex-col gap-3" onSubmit={submit} data-testid="password-form">
        {FIELDS.map((f) => (
          <FormField key={f} label={dt(`core.settings.account.${f}`)} htmlFor={`password-${f}`} required>
            <Input
              id={`password-${f}`}
              type="password"
              required
              autoComplete={f === "current" ? "current-password" : "new-password"}
              value={values[f]}
              onChange={(e) => setValues({ ...values, [f]: e.target.value })}
            />
          </FormField>
        ))}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={change.isPending}>
          {t("core.settings.account.submit")}
        </Button>
      </form>
    </Panel>
  );
}
