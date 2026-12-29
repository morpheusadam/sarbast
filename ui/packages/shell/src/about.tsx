import { capQuery, useCoreClient } from "@sarbast/client-core";
import { getAppLocale, isMessageKey, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useState } from "react";
import { WhatsNewButton } from "./whats-new";

/** About screen: versions, release notes (changelog) and a copyable debug block for support. */
export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const client = useCoreClient();
  const shop = useModules().profile?.id === "inventory";
  const [copied, setCopied] = useState(false);
  const hello = useQuery({ ...capQuery(client, "core.system.hello", {}), enabled: open });
  const update = useQuery({ ...capQuery(client, "core.system.update", {}), enabled: open });
  const info = update.data;
  const debug = [
    `server=${hello.data?.server_version ?? "?"}`,
    `latest=${info?.version ?? "?"}`,
    // a shop has no gold module to report
    ...(shop ? [] : [`gold=${hello.data?.gold_enabled ?? "?"}`]),
    `locale=${getAppLocale()}`,
    `mode=${import.meta.env.MODE}`,
    `online=${navigator.onLine}`,
    `screen=${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
    `agent=${navigator.userAgent}`,
  ].join("\n");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t("kit.close")}>
        <DialogHeader>
          <DialogTitle>{t("shell.about.title")}</DialogTitle>
          <DialogDescription>
            {t("shell.about.server")}: {hello.data?.server_version ?? "…"}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
          <dt className="text-muted-foreground">{t("shell.about.company")}</dt>
          <dd>{hello.data?.company_name ?? "…"}</dd>
          <dt className="text-muted-foreground">{t("shell.about.date")}</dt>
          <dd>{hello.data?.business_date ?? "…"}</dd>
        </dl>
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <h3 className="text-small font-semibold">{t("shell.about.changelog")}</h3>
            <WhatsNewButton />
          </div>
          {info?.notes.length ? (
            <ul className="list-disc ps-5 text-small">
              {info.notes.map((note) => {
                const key = `core.update.note.${note}`;
                return <li key={note}>{isMessageKey(key) ? t(key) : note}</li>;
              })}
            </ul>
          ) : (
            <p className="text-small text-muted-foreground">{t("shell.about.no_notes")}</p>
          )}
        </section>
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <h3 className="text-small font-semibold">{t("shell.about.debug")}</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(debug).then(() => setCopied(true));
              }}
            >
              {copied ? t("shell.about.copied") : t("shell.about.copy")}
            </Button>
          </div>
          <pre dir="ltr" className="max-h-40 overflow-auto rounded-lg border bg-muted p-2 text-caption">
            {debug}
          </pre>
        </section>
      </DialogContent>
    </Dialog>
  );
}

/** Button that opens the About dialog. */
export function AboutButton() {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} data-testid="about-open">
        <Info aria-hidden />
        {t("shell.about.open")}
      </Button>
      <AboutDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
