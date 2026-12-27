import { capQuery, useCoreClient } from "@sarbast/client-core";
import { isMessageKey, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sarbast/ui-kit";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Rocket, X } from "lucide-react";
import { useState } from "react";
import { usePrefs } from "./prefs";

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
