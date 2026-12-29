import type { PortalClaim, PortalRegistration, PortalStatus } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, QueryState, StatusChip, ToggleGroup, ToggleGroupItem, useToast } from "@sarbast/ui-kit";
import { Check, Link2, Paperclip, X } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney } from "../lib";
import { useShop } from "../shop";
import { FormDialog, Panel, Screen, SelectField, TextField } from "../ui";
import { ShareText } from "./portal-link";

const STATUSES: PortalStatus[] = ["pending", "approved", "rejected"];
const tone = { pending: "warning", approved: "profit", rejected: "loss" } as const;

function Loading({ query }: { query: { error: unknown; refetch: () => unknown } }) {
  const errorText = useErrorText();
  return (
    <QueryState pending error={query.error ? errorText(query.error) : null} onRetry={() => void query.refetch()}>
      {null}
    </QueryState>
  );
}

function useToasts() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  return {
    done: (key: "accepted" | "refused" | "saved" | "accepted_message" | "refused_message") => () =>
      toast.add({ title: t(`core.portal.${key}`), type: "success" }),
    fail: (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
  };
}

function RejectDialog({ onReject, onClose }: { onReject: (reason: string) => void; onClose: () => void }) {
  const t = useT();
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t("core.portal.reject_title")}
      description={t("core.portal.reject_hint")}
      submitLabel={t("core.portal.reject")}
      onSubmit={() => onReject(reason.trim())}
      testId="portal-reject-dialog"
    >
      <TextField label={t("core.portal.reason")} value={reason} onChange={setReason} testId="portal-reason" />
    </FormDialog>
  );
}

function AcceptClaimDialog({ claim, onClose }: { claim: PortalClaim; onClose: () => void }) {
  const t = useT();
  const money = useMoney();
  const toasts = useToasts();
  const accounts = useCoreQuery("core.money.accounts", {});
  const approve = useCoreMutation("core.portal.claim_approve");
  const fitting = (accounts.data ?? []).filter((a) => a.balance.unit === claim.amount.unit);
  const [picked, setPicked] = useState("");
  const account = picked || fitting[0]?.id || "";
  // the invoice may have been paid at the counter since the customer reported this
  const [target, setTarget] = useState("invoice");
  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t("core.portal.accept_title")}
      description={t("core.portal.accept_hint", { name: claim.party_name, amount: money.full(claim.amount) })}
      submitLabel={t("core.portal.accept")}
      pending={approve.isPending || !account}
      onSubmit={() => {
        if (!account || approve.isPending) return;
        approve.mutate(
          { id: claim.id, account_id: account, on_account: target === "account" },
          {
            onSuccess: () => {
              toasts.done("accepted")();
              onClose();
            },
            onError: toasts.fail,
          },
        );
      }}
      testId="portal-accept-dialog"
    >
      {claim.invoice_no ? (
        <SelectField
          label={t("core.portal.apply_to")}
          value={target}
          onChange={setTarget}
          options={[
            { value: "invoice", label: t("core.portal.for_invoice", { number: claim.invoice_no }) },
            { value: "account", label: t("core.portal.on_account") },
          ]}
          testId="portal-apply-to"
        />
      ) : null}
      <SelectField
        label={t("core.portal.account")}
        value={account}
        onChange={setPicked}
        options={fitting.map((a) => ({ value: a.id, label: a.name }))}
        required
      />
      {accounts.data && !fitting.length ? <p className="text-body">{t("core.portal.no_account")}</p> : null}
    </FormDialog>
  );
}

/** The customer's evidence: to look at, not to change. */
function Slip({ linkId }: { linkId: string }) {
  const t = useT();
  const file = useCoreQuery("core.attachment.get", { link_id: linkId });
  return file.data ? (
    <img
      src={file.data.data_url}
      alt={t("core.portal.slip")}
      className="max-h-96 self-start rounded-md border object-contain"
      data-testid="portal-slip"
    />
  ) : (
    <Loading query={file} />
  );
}

function ClaimRow({ claim }: { claim: PortalClaim }) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toasts = useToasts();
  const reject = useCoreMutation("core.portal.claim_reject");
  const [dialog, setDialog] = useState<"accept" | "reject" | null>(null);
  const [slip, setSlip] = useState(false);
  const facts = [
    t(`core.portal.method.${claim.method}`),
    fmt.date(claim.date),
    claim.reference ? t("core.portal.reference", { number: claim.reference }) : "",
    claim.cheque_due_date ? t("core.portal.due", { date: fmt.date(claim.cheque_due_date) }) : "",
    claim.invoice_no ? t("core.portal.for_invoice", { number: claim.invoice_no }) : t("core.portal.on_account"),
  ].filter(Boolean);
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="portal-claim">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{claim.party_name}</span>
        <bdi className="font-semibold">{money.full(claim.amount)}</bdi>
      </div>
      <p className="text-caption text-muted-foreground">{facts.join(" · ")}</p>
      {claim.note ? <p className="text-body">{claim.note}</p> : null}
      {claim.reason ? <p className="text-body">{claim.reason}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={tone[claim.status]}>{t(`core.portal.status.${claim.status}`)}</StatusChip>
        {claim.duplicate ? <StatusChip tone="warning">{t("core.portal.duplicate")}</StatusChip> : null}
        {claim.slip_id ? (
          <Button variant="ghost" className="min-h-11" onClick={() => setSlip((v) => !v)} aria-expanded={slip}>
            <Paperclip aria-hidden />
            {t("core.portal.slip")}
          </Button>
        ) : null}
        {claim.status === "pending" ? (
          <span className="ms-auto flex gap-2">
            <Button variant="outline" onClick={() => setDialog("reject")} data-testid="portal-claim-reject">
              <X aria-hidden />
              {t("core.portal.reject")}
            </Button>
            <Button onClick={() => setDialog("accept")} data-testid="portal-claim-accept">
              <Check aria-hidden />
              {t("core.portal.accept")}
            </Button>
          </span>
        ) : null}
      </div>
      {slip && claim.slip_id ? <Slip linkId={claim.slip_id} /> : null}
      {dialog === "accept" ? <AcceptClaimDialog claim={claim} onClose={() => setDialog(null)} /> : null}
      {dialog === "reject" ? (
        <RejectDialog
          onClose={() => setDialog(null)}
          onReject={(reason) =>
            reject.mutate(
              { id: claim.id, reason },
              {
                onSuccess: () => {
                  toasts.done("refused")();
                  setDialog(null);
                },
                onError: toasts.fail,
              },
            )
          }
        />
      ) : null}
    </li>
  );
}

function SignUpRow({ row }: { row: PortalRegistration }) {
  const t = useT();
  const toasts = useToasts();
  const approve = useCoreMutation("core.portal.registration_approve");
  const reject = useCoreMutation("core.portal.registration_reject");
  const [dialog, setDialog] = useState<"accept" | "reject" | null>(null);
  const [name, setName] = useState(row.name);
  const close = () => setDialog(null);
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="portal-signup">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{row.name}</span>
        <bdi dir="ltr">{row.mobile}</bdi>
      </div>
      <p className="text-caption text-muted-foreground">{[row.email, row.address].filter(Boolean).join(" · ")}</p>
      {row.reason ? <p className="text-body">{row.reason}</p> : null}
      {row.known ? (
        <p className="text-small text-destructive" data-testid="portal-signup-known">
          {t("core.portal.signup_known", { name: row.known })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={tone[row.status]}>{t(`core.portal.status.${row.status}`)}</StatusChip>
        {row.status === "pending" ? (
          <span className="ms-auto flex gap-2">
            <Button variant="outline" onClick={() => setDialog("reject")} data-testid="portal-signup-reject">
              <X aria-hidden />
              {t("core.portal.reject")}
            </Button>
            <Button onClick={() => setDialog("accept")} data-testid="portal-signup-accept">
              <Check aria-hidden />
              {t("core.portal.accept")}
            </Button>
          </span>
        ) : null}
      </div>
      {dialog === "accept" ? (
        <FormDialog
          open
          onOpenChange={(open) => (open ? undefined : close())}
          title={t("core.portal.signup_accept_title")}
          description={t("core.portal.signup_accept_hint")}
          submitLabel={t("core.portal.accept")}
          pending={approve.isPending}
          onSubmit={() =>
            approve.mutate(
              { id: row.id, name: name.trim() || row.name },
              {
                onSuccess: ({ message }) => {
                  toasts.done(message ? "accepted_message" : "accepted")();
                  close();
                },
                onError: toasts.fail,
              },
            )
          }
          testId="portal-signup-dialog"
        >
          <TextField label={t("core.portal.name")} value={name} onChange={setName} required testId="portal-name" />
        </FormDialog>
      ) : null}
      {dialog === "reject" ? (
        <RejectDialog
          onClose={close}
          onReject={(reason) =>
            reject.mutate(
              { id: row.id, reason },
              {
                onSuccess: ({ message }) => {
                  toasts.done(message ? "refused_message" : "refused")();
                  close();
                },
                onError: toasts.fail,
              },
            )
          }
        />
      ) : null}
    </li>
  );
}

function AddressPanel() {
  const t = useT();
  const toasts = useToasts();
  const settings = useCoreQuery("core.portal.settings", {});
  const save = useCoreMutation("core.portal.settings_save");
  const [typed, setTyped] = useState<string | null>(null);
  const s = settings.data;
  const put = (input: { public_url?: string; register?: "new" | "off" }) =>
    save.mutate(input, { onSuccess: toasts.done("saved"), onError: toasts.fail });
  if (!s) return <Loading query={settings} />;
  const url = s.register_url ?? "";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title={t("core.portal.address_title")}>
        <p className="text-caption text-muted-foreground">{t("core.portal.address_hint")}</p>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            put({ public_url: typed ?? s.public_url ?? "" });
          }}
        >
          <TextField
            label={t("core.portal.address")}
            value={typed ?? s.public_url ?? ""}
            onChange={setTyped}
            dir="ltr"
            testId="portal-address"
          />
          <Button type="submit" className="self-start" disabled={save.isPending} data-testid="portal-address-save">
            {t("core.portal.save")}
          </Button>
        </form>
      </Panel>
      <Panel title={t("core.portal.signup_title")}>
        <p className="text-caption text-muted-foreground">{t("core.portal.signup_hint")}</p>
        {s.register_path && url ? <ShareText url={url} text={t("core.portal.signup_message", { url })} /> : null}
        {s.register_path && !url ? <p className="text-body">{t("core.portal.unreachable")}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={save.isPending}
            onClick={() => put({ register: "new" })}
            data-testid="portal-signup-new"
          >
            <Link2 aria-hidden />
            {t(s.register_path ? "core.portal.signup_renew" : "core.portal.signup_open")}
          </Button>
          {s.register_path ? (
            <Button variant="outline" disabled={save.isPending} onClick={() => put({ register: "off" })}>
              {t("core.portal.signup_close")}
            </Button>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

function Queues() {
  const t = useT();
  const [status, setStatus] = useState<PortalStatus>("pending");
  const claims = useCoreQuery("core.portal.claim_list", { status });
  const signups = useCoreQuery("core.portal.registration_list", { status });
  return (
    <>
      <ToggleGroup
        value={[status]}
        onValueChange={(v) => setStatus((v[0] as PortalStatus) ?? status)}
        aria-label={t("core.portal.show")}
      >
        {STATUSES.map((s) => (
          <ToggleGroupItem key={s} value={s} className="min-h-11" data-testid={`portal-status-${s}`}>
            {t(`core.portal.status.${s}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title={t("core.portal.claims")} testId="portal-claims">
          {claims.data ? (
            claims.data.items.length ? (
              <ul className="flex flex-col divide-y">
                {claims.data.items.map((c) => (
                  <ClaimRow key={c.id} claim={c} />
                ))}
              </ul>
            ) : (
              <p className="text-body text-muted-foreground">{t("core.portal.no_claims")}</p>
            )
          ) : (
            <Loading query={claims} />
          )}
        </Panel>
        <Panel title={t("core.portal.signups")} testId="portal-signups">
          {signups.data ? (
            signups.data.items.length ? (
              <ul className="flex flex-col divide-y">
                {signups.data.items.map((r) => (
                  <SignUpRow key={r.id} row={r} />
                ))}
              </ul>
            ) : (
              <p className="text-body text-muted-foreground">{t("core.portal.no_signups")}</p>
            )
          ) : (
            <Loading query={signups} />
          )}
        </Panel>
      </div>
    </>
  );
}

/** What customers sent from their page, the sign-up link and the shop's web address. */
export function PortalScreen() {
  const t = useT();
  const shop = useShop();
  return (
    <Screen title={t("core.nav.portal")} description={t("core.portal.description")} testId="portal-screen">
      {shop ? (
        <>
          <Queues />
          <AddressPanel />
        </>
      ) : (
        <p className="text-body">{t("core.portal.shop_only")}</p>
      )}
    </Screen>
  );
}
