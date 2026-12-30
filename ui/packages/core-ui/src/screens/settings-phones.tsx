import { desktopPhones, type PhonesStatus } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, Switch } from "@sarbast/ui-kit";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { useCoreQuery, useErrorText, useStamp } from "../lib";
import { Panel, SelectField } from "../ui";

const KEY = ["desktop", "phones"];

/** On the shop's own computer, for its owner and manager: let phones on the same Wi-Fi in. */
export function PhonesPanel() {
  const roles = useCoreQuery("core.session.me", {}).data?.roles ?? [];
  const door = desktopPhones();
  return door && (roles.includes("owner") || roles.includes("admin")) ? <Phones door={door} /> : null;
}

function Phones({ door }: { door: NonNullable<ReturnType<typeof desktopPhones>> }) {
  const t = useT();
  const stamp = useStamp();
  const errorText = useErrorText();
  const cache = useQueryClient();
  const [picked, setPicked] = useState("");
  const keep = { onSuccess: (s: PhonesStatus) => cache.setQueryData(KEY, s) };
  const set = useMutation({ mutationFn: door.set, ...keep });
  const forget = useMutation({ mutationFn: door.forget, ...keep });
  const link = useMutation({ mutationFn: (v: { address: string; known: string[] }) => door.link(v.address) });
  const status = useQuery({
    queryKey: KEY,
    queryFn: door.status,
    // while a code is on the screen: see the phone arrive
    refetchInterval: link.data ? 2000 : false,
  });
  const { data: code, reset } = link;
  useEffect(() => {
    if (!code) return;
    // the code is spent after ten minutes: take it off the screen
    const late = setTimeout(reset, 10 * 60_000);
    return () => clearTimeout(late);
  }, [code, reset]);
  const s = status.data;
  if (!s) return null;
  const address = s.addresses.includes(picked) ? picked : (s.addresses[0] ?? "");
  const known = link.variables?.known ?? [];
  const arrived = link.data ? s.phones.find((p) => !known.includes(p.id)) : undefined;
  const error = set.error ?? link.error ?? forget.error;
  return (
    <Panel title={t("core.settings.phones.title")} testId="phones">
      <p className="text-small text-muted-foreground">{t("core.settings.phones.hint")}</p>
      <label className="mt-3 flex min-h-11 items-center gap-2 text-small">
        <Switch
          checked={s.on}
          disabled={set.isPending}
          onCheckedChange={(on) => {
            link.reset();
            set.mutate(on);
          }}
          data-testid="phones-on"
        />
        {t("core.settings.phones.on")}
      </label>
      {error ? (
        <p role="alert" className="text-small text-destructive">
          {t("core.settings.phones.failed")} <bdi>{errorText(error)}</bdi>
        </p>
      ) : null}
      {s.on && !address ? <p className="text-small">{t("core.settings.phones.no_network")}</p> : null}
      {s.on && address ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-caption text-muted-foreground">{t("core.settings.phones.firewall")}</p>
          <p className="text-caption text-muted-foreground">{t("core.settings.phones.new_address")}</p>
          {s.addresses.length > 1 ? (
            <SelectField
              label={t("core.settings.phones.address")}
              value={address}
              onChange={(a) => {
                setPicked(a);
                link.reset();
              }}
              options={s.addresses.map((a) => ({ value: a, label: a }))}
              testId="phones-address"
            />
          ) : null}
          <Button
            disabled={link.isPending}
            onClick={() => link.mutate({ address, known: s.phones.map((p) => p.id) })}
            data-testid="phones-connect"
          >
            {t(link.data ? "core.settings.phones.new_code" : "core.settings.phones.connect")}
          </Button>
          {arrived ? (
            <p role="status" className="text-small" data-testid="phones-arrived">
              {t("core.settings.phones.arrived", { name: arrived.name })}
            </p>
          ) : link.data ? (
            <div className="flex flex-wrap items-start gap-4" data-testid="phones-code">
              <img
                alt={t("core.settings.phones.code")}
                className="size-60 rounded-lg bg-white"
                src={`data:image/svg+xml,${encodeURIComponent(link.data.picture)}`}
              />
              <ol className="flex max-w-prose list-decimal flex-col gap-2 ps-5 text-small">
                <li>{t("core.settings.phones.step_wifi")}</li>
                <li>{t("core.settings.phones.step_scan")}</li>
                <li>{t("core.settings.phones.step_warning")}</li>
                <li>{t("core.settings.phones.step_sign_in")}</li>
              </ol>
            </div>
          ) : null}
        </div>
      ) : null}
      {s.phones.length ? (
        <ul className="mt-3 flex flex-col divide-y" data-testid="phones-list">
          {s.phones.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-small">
              <Smartphone aria-hidden className="size-4 text-muted-foreground" />
              <bdi>{p.name}</bdi>
              <span className="text-muted-foreground">{stamp(new Date(p.added * 1000).toISOString())}</span>
              <Button
                size="sm"
                variant="outline"
                className="ms-auto"
                disabled={forget.isPending}
                onClick={() => forget.mutate(p.id)}
                aria-label={`${t("core.settings.phones.remove")}: ${p.name}`}
              >
                {t("core.settings.phones.remove")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}
