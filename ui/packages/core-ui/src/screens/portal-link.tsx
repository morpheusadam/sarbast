import { intStr, type Money } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { Copy, ExternalLink, Link2, MessageCircle, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, useStamp } from "../lib";
import { useShop } from "../shop";
import { FormDialog, SelectField } from "../ui";
import { whatsApp } from "./whatsapp";

/** A QR code of `text`, drawn in the browser. */
function QrImage({ text, label }: { text: string; label: string }) {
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
      className="size-48 self-center bg-white text-black"
      shapeRendering="crispEdges"
    >
      <path d={path.d} fill="currentColor" />
    </svg>
  );
}

/** A ready-made message with its copy and WhatsApp buttons and the QR code of the address in it. */
export function ShareText({ text, url, phone }: { text: string; url?: string; phone?: string }) {
  const t = useT();
  const toast = useToast();
  const preset = useCoreQuery("core.settings.get", {}).data?.profile.preset;
  const copy = (value: string) =>
    void navigator.clipboard
      ?.writeText(value)
      .then(() => toast.add({ title: t("core.portal.copied"), type: "success" }));
  return (
    <div className="flex flex-col gap-3" data-testid="portal-share">
      {url ? (
        <bdi dir="ltr" className="rounded-md bg-muted p-2 text-caption break-all" data-testid="portal-url">
          {url}
        </bdi>
      ) : null}
      <p className="text-body whitespace-pre-line">{text}</p>
      <div className="flex flex-wrap gap-2">
        {url ? (
          <Button type="button" variant="outline" onClick={() => copy(url)}>
            <Copy aria-hidden />
            {t("core.portal.copy_link")}
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={() => copy(text)}>
          <Copy aria-hidden />
          {t("core.portal.copy_text")}
        </Button>
        <Button
          variant="outline"
          render={<a href={whatsApp(text, phone, preset)} target="_blank" rel="noreferrer noopener" />}
          data-testid="portal-whatsapp"
        >
          <MessageCircle aria-hidden />
          {t("core.portal.whatsapp")}
        </Button>
      </div>
      {url ? <QrImage text={url} label={t("core.portal.qr")} /> : null}
    </div>
  );
}

/** The longest life the server gives, ten years: shown as "permanent". */
const FOREVER = "3650";
const YEAR_MS = 365 * 24 * 3600 * 1000;

function LinkDialog({ partyId, onClose }: { partyId: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const stamp = useStamp();
  const money = useMoney();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.portal.settings", {});
  const statement = useCoreQuery("core.party.statement", { id: partyId });
  const links = useCoreQuery("core.portal.link_list", { party_id: partyId });
  const create = useCoreMutation("core.portal.link_create");
  const preview = useCoreMutation("core.portal.link_create");
  const revoke = useCoreMutation("core.portal.link_revoke");
  const [days, setDays] = useState(FOREVER);
  const [url, setUrl] = useState("");
  const [now] = useState(Date.now);
  const party = statement.data?.party;
  const reachable = Boolean(settings.data?.public_url);
  const items = links.data?.items ?? [];
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });

  const balanceLine = (m: Money) => {
    if (m.minor === "0") return t("core.portal.balance_settled");
    const owes = !m.minor.startsWith("-");
    return t(owes ? "core.portal.balance_owes" : "core.portal.balance_credit", {
      amount: money.full(owes ? m : { ...m, minor: intStr(-BigInt(m.minor)) }),
    });
  };
  const balances = statement.data?.balances?.length ? statement.data.balances : party ? [party.balance] : [];
  const name = party?.name ?? "";

  const make = () => {
    if (!reachable || create.isPending) return;
    create.mutate({ party_id: partyId, days: Number(days) }, { onSuccess: (r) => setUrl(r.url ?? ""), onError: fail });
  };
  // the window opens on the click itself, or the browser blocks it
  const look = () => {
    const tab = window.open("", "_blank");
    preview.mutate(
      { party_id: partyId, preview: true },
      {
        onSuccess: (r) => tab?.location.assign(`${window.location.origin}${r.path}`),
        onError: (e) => {
          tab?.close();
          fail(e);
        },
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t("core.portal.link_title", { name })}
      description={t("core.portal.link_hint")}
      submitLabel={t("core.portal.make_link")}
      cancelLabel={t("core.portal.close")}
      pending={create.isPending || !reachable}
      onSubmit={make}
      testId="portal-link-dialog"
      extraActions={
        <Button type="button" variant="outline" onClick={look} data-testid="portal-preview">
          <ExternalLink aria-hidden />
          {t("core.portal.preview")}
        </Button>
      }
    >
      {settings.data && !reachable ? (
        <div className="flex flex-col gap-3" data-testid="portal-unreachable">
          <p className="text-body">
            {t("core.portal.unreachable")}{" "}
            <Link to="/portal" className="text-primary underline">
              {t("core.portal.set_address")}
            </Link>
          </p>
          <ShareText
            phone={party?.phone}
            text={[t("core.portal.statement_text", { name }), ...balances.map(balanceLine)].join("\n")}
          />
          <Button variant="outline" render={<Link to={`/contacts/${partyId}`} />}>
            {t("core.portal.statement_print")}
          </Button>
        </div>
      ) : (
        <SelectField
          label={t("core.portal.valid_for")}
          value={days}
          onChange={setDays}
          options={[
            { value: FOREVER, label: t("core.portal.permanent") },
            ...["30", "90", "365"].map((d) => ({ value: d, label: t("core.portal.days", { count: Number(d) }) })),
          ]}
        />
      )}
      {url ? <ShareText url={url} phone={party?.phone} text={t("core.portal.message", { name, url })} /> : null}
      {items.length ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-body font-semibold">{t("core.portal.active_links")}</h3>
          <ul className="flex flex-col divide-y">
            {items.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 py-1" data-testid="portal-link-row">
                <span className="text-caption">
                  {Date.parse(l.expires_at) - now > 2 * YEAR_MS
                    ? t("core.portal.permanent")
                    : t("core.portal.until", { date: stamp(l.expires_at) })}
                  {" · "}
                  {l.last_opened_at
                    ? t("core.portal.opened", { date: stamp(l.last_opened_at) })
                    : t("core.portal.never_opened")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label={t("core.portal.revoke")}
                  onClick={() => revoke.mutate({ party_id: partyId, id: l.id }, { onError: fail })}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            onClick={() => revoke.mutate({ party_id: partyId }, { onSuccess: () => setUrl(""), onError: fail })}
            data-testid="portal-revoke-all"
          >
            {t("core.portal.revoke_all")}
          </Button>
        </div>
      ) : null}
    </FormDialog>
  );
}

/** The "customer page" button of a person card and of a sale; only the shop edition has it. */
export function PortalLinkButton({ partyId }: { partyId: string }) {
  const t = useT();
  const shop = useShop();
  const [open, setOpen] = useState(false);
  if (!shop) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid="portal-link">
        <Link2 aria-hidden />
        {t("core.portal.button")}
      </Button>
      {open ? <LinkDialog partyId={partyId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
