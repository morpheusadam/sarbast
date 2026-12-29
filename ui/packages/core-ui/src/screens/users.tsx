import { STAFF_ROLES, type User } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button, FormField, Input, NativeSelect, NumberInput, Switch, useToast } from "@sarbast/ui-kit";
import { type FormEvent, useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText } from "../lib";
import { useShop } from "../shop";
import { Panel } from "../ui";
import { StaffRolePicker } from "./staff";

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
  const shop = useShop();
  if (shop) return <StaffRolePicker roles={roles} onChange={onChange} idPrefix={idPrefix} />;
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
  const shop = useShop();
  // until the user picks, the default follows the edition, which may load after this form
  const [picked, setRoles] = useState<string[] | null>(null);
  const roles = picked ?? (shop ? [...STAFF_ROLES.seller] : ["member"]);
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

/** The otpauth link as a QR picture, drawn on this device (the secret goes nowhere else). */
function QrCode({ text, label }: { text: string; label: string }) {
  const [path, setPath] = useState<{ d: string; size: number } | null>(null);
  useEffect(() => {
    let live = true;
    void import("@zxing/library").then(({ BarcodeFormat, QRCodeWriter }) => {
      const m = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, new Map());
      let d = "";
      for (let y = 0; y < m.getHeight(); y++)
        for (let x = 0; x < m.getWidth(); x++) if (m.get(x, y)) d += `M${x} ${y}h1v1h-1z`;
      if (live) setPath({ d, size: m.getWidth() });
    });
    return () => {
      live = false;
    };
  }, [text]);
  if (!path) return <div className="size-48" />;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${path.size} ${path.size}`}
      className="size-48 bg-white text-black"
      shapeRendering="crispEdges"
      data-testid="totp-qr"
    >
      <path d={path.d} fill="currentColor" />
    </svg>
  );
}

/** Second sign-in step: set up with an authenticator app, recovery codes, turn off. */
export function TotpSection() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const status = useCoreQuery("core.account.totp", {});
  const setup = useCoreMutation("core.account.totp_setup");
  const enable = useCoreMutation("core.account.totp_enable");
  const disable = useCoreMutation("core.account.totp_disable");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!status.data) return null;
  const on = status.data.enabled;
  const busy = setup.isPending || enable.isPending || disable.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (on) {
        await disable.mutateAsync({ current_password: password, code });
        toast.add({ title: t("core.settings.totp.disabled"), type: "success" });
      } else if (secret) {
        setRecovery((await enable.mutateAsync({ code })).recovery_codes);
        setSecret(null);
      } else {
        setSecret(await setup.mutateAsync({ current_password: password }));
      }
      setPassword("");
      setCode("");
      await status.refetch();
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (recovery)
    return (
      <Panel title={t("core.settings.totp.title")}>
        <div className="flex max-w-md flex-col gap-3">
          <p>{t("core.settings.totp.recovery")}</p>
          <ul dir="ltr" className="grid grid-cols-2 gap-2 font-mono select-all" data-testid="totp-recovery">
            {recovery.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <Button type="button" onClick={() => setRecovery(null)}>
            {t("core.settings.totp.saved")}
          </Button>
        </div>
      </Panel>
    );
  return (
    <Panel title={t("core.settings.totp.title")}>
      <form className="flex max-w-md flex-col gap-3" onSubmit={(e) => void submit(e)} data-testid="totp-form">
        <p>
          {on
            ? t("core.settings.totp.on", { count: status.data.recovery_left })
            : t(secret ? "core.settings.totp.scan" : "core.settings.totp.intro")}
        </p>
        {secret ? (
          <>
            <QrCode text={secret.otpauth_url} label={t("core.settings.totp.qr")} />
            <p>
              {t("core.settings.totp.key")}:{" "}
              <bdi dir="ltr" className="font-mono break-all select-all">
                {secret.secret}
              </bdi>
            </p>
          </>
        ) : (
          <FormField label={t("core.settings.account.current")} htmlFor="totp-password">
            <Input
              id="totp-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
        )}
        {on || secret ? (
          <FormField label={t("core.settings.totp.code")} htmlFor="totp-code" required>
            <Input
              id="totp-code"
              dir="ltr"
              required
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </FormField>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant={on ? "secondary" : "default"} disabled={busy}>
          {t(on ? "core.settings.totp.disable" : secret ? "core.settings.totp.enable" : "core.settings.totp.start")}
        </Button>
      </form>
    </Panel>
  );
}
