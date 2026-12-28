import type { BackupCheck, RestoreResult } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from "@sarbast/ui-kit";
import { useEffect, useState } from "react";
import { useCoreMutation, useErrorText } from "../lib";
import { TextField } from "../ui";

/** The word that confirms a restore; the server wants the same one. */
export const RESTORE_WORD = "RESTORE";

export interface PickedBackup {
  name: string;
  content: string;
  sealed: boolean;
}

/**
 * Restore in three steps: a dry run (checksum, version, counts, is this workspace empty), the typed
 * word, then the restore. A copy password is asked first when the file is sealed.
 */
export function RestoreDialog({
  picked,
  onClose,
  onDone,
  testPrefix,
  canAcceptUnverified = false,
}: {
  picked: PickedBackup | null;
  onClose: () => void;
  onDone: (done: RestoreResult) => void;
  testPrefix: string;
  /** Admins only: offers the explicit override for a copy that carries no integrity data. */
  canAcceptUnverified?: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const check = useCoreMutation("core.backup.check");
  const restore = useCoreMutation("core.backup.restore");
  const [password, setPassword] = useState("");
  const [word, setWord] = useState("");
  const [report, setReport] = useState<BackupCheck | null>(null);
  const [acceptUnverified, setAcceptUnverified] = useState(false);
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const sealed = picked?.sealed === true;
  const run = () => {
    if (!picked) return;
    check.mutateAsync({ content: picked.content, ...(sealed ? { password } : {}) }).then((r) => setReport(r), failed);
  };
  // the caller keys this component by file name, so a new file starts clean; a plain file is checked at once
  useEffect(() => {
    if (picked && !picked.sealed) {
      check.mutateAsync({ content: picked.content }).then((r) => setReport(r), failed);
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per mounted file
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const ready = report !== null && report.target_empty && word === RESTORE_WORD;
  const confirm = () => {
    if (!picked || !ready) return;
    restore
      .mutateAsync({
        content: picked.content,
        confirm: word,
        ...(sealed ? { password } : {}),
        ...(canAcceptUnverified && report?.checksum !== "ok" && acceptUnverified ? { accept_unverified: true } : {}),
      })
      .then(onDone, failed);
  };
  return (
    <Dialog open={picked !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("core.settings.restore.title")}</DialogTitle>
          <DialogDescription>{t("core.settings.restore.warning")}</DialogDescription>
        </DialogHeader>
        {picked ? (
          <div className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3" data-testid={`${testPrefix}-report`}>
            <span dir="ltr" className="break-all text-start font-medium">
              {picked.name}
            </span>
            {report ? (
              <>
                <span className="text-small" data-testid={`${testPrefix}-checksum`}>
                  {report.checksum === "ok"
                    ? t("core.settings.restore.verified")
                    : t("core.settings.restore.no_checksum")}
                </span>
                <span className="text-small text-muted-foreground">
                  {t("core.settings.restore.version", {
                    app: report.app_version || "-",
                    schema: f.number(report.schema_version),
                  })}
                </span>
                <span className="text-small text-muted-foreground">
                  {t("core.settings.restore.counts", {
                    rows: f.number(report.rows),
                    tables: f.number(report.tables.length),
                  })}
                </span>
                {report.company ? (
                  <span className="text-small text-muted-foreground">
                    {t("core.settings.restore.company", { name: report.company })}
                  </span>
                ) : null}
                {report.target_empty ? null : (
                  <span className="text-small font-medium text-destructive" data-testid={`${testPrefix}-not-empty`}>
                    {t("core.settings.restore.not_empty")}
                  </span>
                )}
              </>
            ) : (
              <span className="text-small text-muted-foreground">
                {sealed ? t("core.settings.restore.sealed") : t("core.settings.restore.checking")}
              </span>
            )}
          </div>
        ) : null}
        {sealed && !report ? (
          <>
            <TextField
              type="password"
              dir="ltr"
              label={t("core.settings.restore.password")}
              value={password}
              onChange={setPassword}
              testId={`${testPrefix}-password`}
            />
            <Button
              variant="outline"
              disabled={!password || check.isPending}
              onClick={run}
              data-testid={`${testPrefix}-check`}
            >
              {t("core.settings.restore.check")}
            </Button>
          </>
        ) : null}
        {report?.target_empty ? (
          <TextField
            noExample
            dir="ltr"
            label={t("core.settings.restore.type_word", { word: RESTORE_WORD })}
            value={word}
            onChange={setWord}
            testId={`${testPrefix}-word`}
          />
        ) : null}
        {canAcceptUnverified && report && report.checksum !== "ok" ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-destructive/40 p-3"
            data-testid={`${testPrefix}-unverified`}
          >
            <p className="text-small font-medium text-destructive">{t("core.settings.restore.unverified_warning")}</p>
            <label className="flex items-start gap-2 text-small">
              <input
                type="checkbox"
                checked={acceptUnverified}
                onChange={(e) => setAcceptUnverified(e.target.checked)}
                data-testid={`${testPrefix}-unverified-accept`}
              />
              <span>{t("core.settings.restore.unverified_accept")}</span>
            </label>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("core.common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={restore.isPending || !ready}
            onClick={confirm}
            data-testid={`${testPrefix}-confirm`}
          >
            {t("core.settings.restore.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
