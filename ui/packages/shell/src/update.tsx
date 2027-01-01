import { capQuery, desktopUpdater, useCoreClient } from "@sarbast/client-core";
import { isMessageKey, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Progress,
} from "@sarbast/ui-kit";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Rocket, X } from "lucide-react";
import { useEffect, useState } from "react";
import { usePrefs } from "./prefs";

const LOOK_EVERY = 6 * 60 * 60 * 1000;

/** The newer version of the installed program, looked for at the start and a few times a day. */
function useDesktopUpdate() {
  return useQuery({
    queryKey: ["desktop-update"],
    // no internet is a normal day: it just asks again later
    queryFn: async () => (await desktopUpdater()?.check()) ?? null,
    enabled: desktopUpdater() !== null,
    networkMode: "always",
    refetchInterval: LOOK_EVERY,
    staleTime: LOOK_EVERY,
    retry: false,
  });
}

/** "Update now?" at the bottom right of the installed program. "Later" keeps quiet until the next start. */
export function DesktopUpdateCard() {
  const t = useT();
  const found = useDesktopUpdate().data;
  const [later, setLater] = useState("");
  const [state, setState] = useState<"ask" | "warn" | "busy" | "failed">("ask");
  const [percent, setPercent] = useState<number | null>(null);
  useEffect(() => {
    if (state !== "busy") return;
    const stop = desktopUpdater()?.onProgress(({ done, total }) => setPercent(total ? (done / total) * 100 : null));
    return () => void stop?.then((off) => off());
  }, [state]);
  if (!found || found.version === later) return null;
  const install = () => {
    setPercent(null);
    setState("busy");
    desktopUpdater()
      ?.install()
      .catch(() => setState("failed"));
  };
  return (
    <div
      role="region"
      aria-label={t("shell.update.available", { version: found.version })}
      // the right-hand corner in every language, where such notes are looked for
      style={{ right: "1rem" }}
      className="fixed bottom-4 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-lg border bg-card p-4 text-small shadow-lg"
      data-testid="desktop-update"
    >
      <div className="flex items-start gap-2">
        <Rocket aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
        <div className="flex min-w-0 flex-col gap-1" aria-live="polite">
          <strong>{t("shell.update.available", { version: found.version })}</strong>
          <span className="text-muted-foreground">
            {state === "busy"
              ? t("shell.update.installing")
              : state === "failed"
                ? t("shell.update.failed")
                : t("shell.update.ask")}
          </span>
        </div>
      </div>
      {state === "busy" ? (
        <Progress value={percent} aria-label={t("shell.update.installing")} />
      ) : (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setLater(found.version)}>
            {t("shell.update.not_now")}
          </Button>
          <Button size="sm" onClick={() => setState("warn")} data-testid="desktop-update-install">
            {t("shell.update.install")}
          </Button>
        </div>
      )}
      <Dialog open={state === "warn"} onOpenChange={(open) => (open ? undefined : setState("ask"))}>
        <DialogContent closeLabel={t("kit.close")} data-testid="desktop-update-warning">
          <DialogHeader>
            <DialogTitle>{t("shell.update.warn_title")}</DialogTitle>
            <DialogDescription>{t("shell.update.warn")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setState("ask")}>
              {t("shell.update.not_now")}
            </Button>
            <Button onClick={install} data-testid="desktop-update-confirm">
              {t("shell.update.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The same note on the sign-in page, which stands outside the app and its query client. */
export function FrontDoorUpdateCard() {
  const [queries] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queries}>
      <DesktopUpdateCard />
    </QueryClientProvider>
  );
}

/** "A new version is ready" strip with a What's-new dialog; dismissed per version. */
export function UpdateBanner() {
  const t = useT();
  const update = useQuery(capQuery(useCoreClient(), "core.system.update", {}));
  const dismissed = usePrefs((s) => s.dismissedUpdate);
  const dismiss = usePrefs((s) => s.dismissUpdate);
  const [open, setOpen] = useState(false);
  const info = update.data;
  if (!info?.available || info.version === dismissed) return null;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b bg-info/8 px-4 py-1.5 text-small" role="status">
      <Rocket aria-hidden className="size-4 text-info" />
      <span className="min-w-0 flex-1 truncate">{t("shell.update.available", { version: info.version })}</span>
      <Dialog open={open} onOpenChange={setOpen}>
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setOpen(true)}>
          {t("shell.update.whats_new")}
        </Button>
        <DialogContent closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("shell.update.title", { version: info.version })}</DialogTitle>
            <DialogDescription>{t("shell.update.current", { version: info.current })}</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-2">
            {info.notes.map((note) => {
              const key = `core.update.note.${note}`;
              return (
                <li key={note} className="flex items-start gap-2">
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-posted" />
                  <span>{isMessageKey(key) ? t(key) : note}</span>
                </li>
              );
            })}
          </ul>
          <DialogFooter>
            <Button
              onClick={() => {
                dismiss(info.version);
                setOpen(false);
              }}
            >
              {t("shell.update.later")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={() => dismiss(info.version)}
        aria-label={t("shell.update.dismiss")}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

/** The update dialog opened from the Help menu: the new version's notes, or a line saying nothing is new. */
export function UpdateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const update = useQuery({ ...capQuery(useCoreClient(), "core.system.update", {}), enabled: open });
  const info = update.data;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t("kit.close")} data-testid="update-dialog">
        <DialogHeader>
          <DialogTitle>{t("gold.menu.help_update")}</DialogTitle>
          <DialogDescription>
            {info?.available
              ? t("shell.update.available", { version: info.version })
              : t("shell.update.none", { version: info?.current ?? "…" })}
          </DialogDescription>
        </DialogHeader>
        {info?.available ? (
          <ul className="flex flex-col gap-2">
            {info.notes.map((note) => {
              const key = `core.update.note.${note}`;
              return (
                <li key={note} className="flex items-start gap-2">
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-posted" />
                  <span>{isMessageKey(key) ? t(key) : note}</span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
