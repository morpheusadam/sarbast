import { useT } from "@sarbast/i18n";
import { Button, PrefGroup } from "@sarbast/ui-kit";
import {
  type ExcelFolderWatcher,
  type ExcelWatchStatus,
  UNSUPPORTED_STATUS,
  defaultExcelWatcher,
} from "@sarbast/client-core";
import { useEffect, useMemo, useState } from "react";

const STATE_KEY = {
  stopped: "core.prefs.excel_sync.state_stopped",
  watching: "core.prefs.excel_sync.state_watching",
  paused: "core.prefs.excel_sync.state_paused",
  error: "core.prefs.excel_sync.state_error",
} as const;

/** Status of the Live Excel Folder watcher (desktop app only; on the web it says so and stays idle). */
export function ExcelSyncStatus({ watcher }: { watcher?: ExcelFolderWatcher }) {
  const t = useT();
  const w = useMemo(() => watcher ?? defaultExcelWatcher(), [watcher]);
  const [status, setStatus] = useState<ExcelWatchStatus>(UNSUPPORTED_STATUS);

  useEffect(() => {
    let off: (() => void) | undefined;
    let alive = true;
    void w.status().then((s) => alive && setStatus(s));
    void w
      .onStatus((s) => alive && setStatus(s))
      .then((u) => {
        if (alive) off = u;
        else u();
      });
    return () => {
      alive = false;
      off?.();
    };
  }, [w]);

  const chooseFolder = async () => {
    const folder = await w.pickFolder();
    if (!folder) return;
    try {
      await w.setFolder(folder);
      setStatus(await w.start());
    } catch (e) {
      setStatus((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
    }
  };

  return (
    <PrefGroup title={t("core.prefs.excel_sync.title")} hint={t("core.prefs.excel_sync.hint")}>
      {w.supported ? (
        <dl className="grid gap-1 text-body" data-testid="excel-sync-status" data-state={status.state}>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t("core.prefs.excel_sync.state")}</dt>
            <dd>{t(STATE_KEY[status.state])}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t("core.prefs.excel_sync.folder")}</dt>
            <dd dir="ltr">{status.folder ?? t("core.prefs.excel_sync.no_folder")}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t("core.prefs.excel_sync.last_change")}</dt>
            <dd>
              {status.lastChange
                ? `${status.lastChange.model} · ${new Date(status.lastChange.atMs).toLocaleString()}`
                : t("core.prefs.excel_sync.none_yet")}
            </dd>
          </div>
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void chooseFolder()}
              data-testid="excel-sync-choose-folder"
            >
              {t("core.prefs.excel_sync.choose_folder")}
            </Button>
          </div>
          {status.error ? (
            <div className="text-destructive" role="alert">
              {t("core.prefs.excel_sync.failed")}
              <bdi className="block text-small text-muted-foreground">{status.error}</bdi>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="text-caption text-muted-foreground" data-testid="excel-sync-unsupported">
          {t("core.prefs.excel_sync.desktop_only")}
        </p>
      )}
    </PrefGroup>
  );
}
