/**
 * The shop edition's safety block of the backup settings: a warning when the last copy is old, a
 * copy kept on the server or computer with one tap, the second folder and who did what.
 */
import type { BackupEvent, Settings } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { DatabaseBackup } from "lucide-react";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useStamp } from "../lib";
import { TextField } from "../ui";

const OLD_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** The newest moment any copy was made, or empty. */
function newestBackup(backup: Settings["backup"]): string {
  return [backup.last_backup, backup.last_auto, ...(backup.files ?? []).map((f) => f.at)]
    .filter((at): at is string => Boolean(at))
    .reduce((newest, at) => (!newest || Date.parse(at) > Date.parse(newest) ? at : newest), "");
}

export function BackupSafety({ backup }: { backup: Settings["backup"] }) {
  const t = useT();
  const stamp = useStamp();
  const toast = useToast();
  const errorText = useErrorText();
  const keep = useCoreMutation("core.backup.keep");
  const newest = newestBackup(backup);
  const [now] = useState(() => Date.now());
  const old = !newest || now - Date.parse(newest) > OLD_AFTER_MS;
  return (
    <div className="flex flex-col gap-3">
      {old ? (
        <p role="alert" className="rounded-lg border border-destructive p-3 text-destructive" data-testid="backup-old">
          {newest ? t("core.sms.backup.old") : t("core.sms.backup.never")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {t("core.settings.backup.last")}: <strong>{newest ? stamp(newest) : t("core.common.none")}</strong>
        </span>
        <Button
          disabled={keep.isPending}
          data-testid="backup-keep"
          onClick={() =>
            keep.mutate(
              {},
              {
                onSuccess: () => toast.add({ title: t("core.sms.backup.kept"), type: "success" }),
                onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              },
            )
          }
        >
          <DatabaseBackup aria-hidden />
          {t("core.sms.backup.keep")}
        </Button>
      </div>
    </div>
  );
}

export function BackupExtras() {
  const mirror = useCoreQuery("core.backup.mirror", {});
  const history = useCoreQuery("core.backup.history", {});
  return (
    <>
      {mirror.data?.available ? <SecondFolder folder={mirror.data.folder} error={mirror.data.error} /> : null}
      <History rows={history.data?.rows ?? []} />
    </>
  );
}

function SecondFolder({ folder, error }: { folder: string; error: string }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useCoreMutation("core.backup.mirror");
  const [value, setValue] = useState(folder);
  return (
    <div className="flex flex-col gap-2">
      <TextField
        label={t("core.sms.backup.folder2")}
        hint={t("core.sms.backup.folder2_hint")}
        value={value}
        onChange={setValue}
        dir="ltr"
        testId="backup-mirror"
      />
      {error ? <p className="text-small text-destructive">{t("core.sms.backup.folder2_missing")}</p> : null}
      <Button
        variant="outline"
        className="self-start"
        disabled={save.isPending}
        onClick={() =>
          save.mutate(
            { folder: value },
            {
              onSuccess: () => toast.add({ title: t("core.sms.backup.folder2_saved"), type: "success" }),
              onError: (e) => toast.add({ title: errorText(e), type: "error" }),
            },
          )
        }
      >
        {t("core.common.save")}
      </Button>
    </div>
  );
}

function History({ rows }: { rows: BackupEvent[] }) {
  const t = useT();
  const stamp = useStamp();
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="backup-history">
      <span className="text-small font-medium">{t("core.sms.backup.history")}</span>
      <ul className="max-h-64 overflow-y-auto">
        {rows.map((r, i) => (
          // the log has no ids and only grows at the top
          <li key={`${r.at}-${r.action}-${rows.length - i}`} className="flex flex-wrap gap-x-2 text-small">
            <span className="text-muted-foreground">{stamp(r.at)}</span>
            <span>{t(`core.sms.backup.did.${r.action}`)}</span>
            {r.who ? <span className="text-muted-foreground">{r.who}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
