import type { BackupCheck, FiscalYear, SessionMe, Settings } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, StatusChip, useToast } from "@sarbast/ui-kit";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { type PickedBackup, RestoreDialog } from "../screens/restore-dialog";
import { ApiKeys } from "../screens/api-keys";
import { saveFile } from "../screens/settings";
import { backupToSql } from "./sql-export";
import { TotpSection } from "../screens/users";
import { FormDialog, Panel, Screen, SelectField, TextField } from "../ui";
import { useChooseYear, useFiscalYears, useYearName } from "../years";
import { CheckField, CompanyLine, ListTable, RowAction } from "./kit";

export function ClassicYears() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const years = useFiscalYears();
  const name = useYearName();
  const choose = useChooseYear();
  const close = useCoreMutation("core.years.close");
  const [asking, setAsking] = useState<FiscalYear | null>(null);
  const closable = (y: FiscalYear) => y.to < (years?.today ?? "") && (!y.closed || y.closing_due) && !y.drafts;

  return (
    <Screen title={t("core.classic.office.years")} description={t("core.classic.office.years_hint")} wide={false}>
      <Panel title={t("core.classic.office.years_list")}>
        <ListTable
          testId="classic-years"
          rows={years?.years ?? []}
          rowKey={(y) => y.from}
          empty={{ title: t("core.classic.office.no_years") }}
          columns={[
            {
              key: "title",
              label: t("core.classic.office.year_title"),
              cell: (y) => (
                <>
                  {name(y)}
                  {y.from === years?.selected.from ? (
                    <span className="text-muted-foreground"> {t("core.classic.office.year_in_use")}</span>
                  ) : null}
                </>
              ),
            },
            {
              key: "range",
              label: t("core.classic.office.year_range"),
              cell: (y) => t("core.classic.office.range", { from: fmt.date(y.from), to: fmt.date(y.to) }),
            },
            {
              key: "state",
              label: t("core.classic.status"),
              cell: (y) => (
                <StatusChip tone={y.closed ? "draft" : "profit"}>
                  {t(y.closed ? "core.classic.office.closed" : "core.classic.office.open")}
                </StatusChip>
              ),
            },
          ]}
          actions={(y) => (
            <>
              {y.from === years?.selected.from ? null : (
                <RowAction name={name(y)} onClick={() => choose(y.from)}>
                  {t(y.closed ? "core.classic.office.enter_closed" : "core.classic.office.activate")}
                </RowAction>
              )}
              {closable(y) ? (
                <RowAction name={name(y)} onClick={() => setAsking(y)}>
                  {t("core.classic.office.close_year")}
                </RowAction>
              ) : null}
            </>
          )}
        />
      </Panel>
      <FormDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        title={asking ? name(asking) : ""}
        description={t("core.classic.office.close_question")}
        submitLabel={t("core.classic.office.close_year")}
        pending={close.isPending}
        testId="ask-close-year"
        onSubmit={() => {
          if (!asking) return;
          close.mutate(
            { date: asking.to },
            {
              onSuccess: () => toast.add({ title: t("core.classic.office.year_closed"), type: "success" }),
              onError: (e) => toast.add({ title: errorText(e), type: "error" }),
              onSettled: () => setAsking(null),
            },
          );
        }}
      >
        {null}
      </FormDialog>
    </Screen>
  );
}

const WORD = "RESTORE";

export function ClassicBackup() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const settings = useCoreQuery("core.settings.get", {}).data as Settings | undefined;
  const run = useCoreMutation("core.backup.run");
  const save = useCoreMutation("core.settings.save");
  const get = useCoreMutation("core.backup.get");
  const check = useCoreMutation("core.backup.check");
  const restore = useCoreMutation("core.backup.restore");
  const [file, setFile] = useState("");
  const [sure, setSure] = useState(false);
  const [word, setWord] = useState("");
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const files = settings?.backup.files ?? [];
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const done = (previousName: string, previous: string) => {
    if (previous) saveFile(previousName, previous);
    toast.add({ title: t("core.classic.office.restored"), type: "success" });
    setFile("");
    setSure(false);
    setWord("");
  };

  const restoreNow = async () => {
    if (!file || !sure || word !== WORD) {
      toast.add({ title: t("core.classic.office.restore_confirm_first"), type: "error" });
      return;
    }
    try {
      const { content, file_name } = await get.mutateAsync({ name: file });
      const sealed = content.startsWith("sotun-seal/1\n");
      const report: BackupCheck | null = sealed ? null : await check.mutateAsync({ content });
      // a locked or unsigned copy needs more questions than the old page asked
      if (!report || report.checksum !== "ok") return setPicked({ name: file_name, content, sealed });
      if (!report.target_empty) {
        toast.add({ title: t("core.classic.office.restore_not_empty"), type: "error" });
        return;
      }
      const result = await restore.mutateAsync({ content, confirm: report.confirm_word });
      done(result.previous_name, result.previous);
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Screen
      title={t("core.classic.office.backup")}
      description={t("core.classic.office.backup_hint")}
      wide={false}
      testId="classic-backup"
    >
      <p className="text-small text-muted-foreground">{t("core.classic.office.backup_note")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={run.isPending}
          data-testid="backup-make"
          onClick={() =>
            run.mutate(
              {},
              {
                onSuccess: (made) => {
                  saveFile(made.file_name, made.content);
                  toast.add({ title: t("core.classic.office.backup_made"), type: "success" });
                },
                onError: fail,
              },
            )
          }
        >
          {t("core.classic.office.backup_make")}
        </Button>
        <Button
          variant="outline"
          disabled={run.isPending}
          data-testid="backup-sql"
          onClick={() =>
            run.mutate(
              {},
              {
                onSuccess: (made) => saveFile(made.file_name.replace(/\.ndjson$/, ".sql"), backupToSql(made.content)),
                onError: fail,
              },
            )
          }
        >
          {t("core.classic.office.backup_sql")}
        </Button>
      </div>
      <p className="text-small text-muted-foreground">{t("core.classic.office.backup_sql_note")}</p>
      {settings ? (
        <div className="flex flex-col" data-testid="backup-auto">
          <CheckField
            label={t("core.settings.backup.auto")}
            checked={settings.backup.auto}
            onChange={(auto) =>
              save.mutate(
                { section: "backup", value: { ...settings.backup, auto } },
                {
                  onSuccess: () => toast.add({ title: t("core.settings.saved_toast"), type: "success" }),
                  onError: fail,
                },
              )
            }
          />
          <p className="text-small text-muted-foreground">{t("core.settings.backup.auto_hint")}</p>
        </div>
      ) : null}
      <Panel title={t("core.classic.office.backup_kept")}>
        <ListTable
          testId="backup-files"
          rows={files}
          rowKey={(f) => f.name}
          empty={{ title: t("core.classic.office.backup_none") }}
          columns={[
            { key: "name", label: t("core.classic.office.file_name"), cell: (f) => <bdi dir="ltr">{f.name}</bdi> },
            {
              key: "size",
              label: t("core.classic.office.file_size"),
              cell: (f) => t("core.classic.office.kb", { size: fmt.number((f.bytes / 1024).toFixed(1)) }),
              end: true,
            },
            { key: "at", label: t("core.classic.date"), cell: (f) => fmt.date(f.at.slice(0, 10)) },
          ]}
          actions={(f) => (
            <RowAction
              name={f.name}
              onClick={() =>
                get.mutate({ name: f.name }, { onSuccess: (x) => saveFile(x.file_name, x.content), onError: fail })
              }
            >
              {t("core.classic.office.download")}
            </RowAction>
          )}
        />
      </Panel>
      <Panel title={t("core.classic.office.restore")}>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void restoreNow();
          }}
        >
          <p className="text-small text-destructive">{t("core.classic.office.restore_warning")}</p>
          <SelectField
            label={t("core.classic.office.pick_file")}
            value={file}
            onChange={setFile}
            placeholder={t("core.classic.office.pick")}
            options={files.map((f) => ({ value: f.name, label: f.name }))}
          />
          <CheckField label={t("core.classic.office.restore_sure")} checked={sure} onChange={setSure} />
          <TextField label={t("core.classic.office.restore_word")} value={word} onChange={setWord} dir="ltr" />
          <Button
            type="submit"
            variant="destructive"
            className="self-start"
            disabled={restore.isPending}
            data-testid="restore-go"
          >
            {t("core.classic.office.restore")}
          </Button>
        </form>
      </Panel>
      <RestoreDialog
        picked={picked}
        onClose={() => setPicked(null)}
        onDone={(r) => done(r.previous_name, r.previous)}
        testPrefix="classic-restore"
      />
    </Screen>
  );
}

function AccountForm({ me }: { me: SessionMe }) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const navigate = useNavigate();
  const profile = useCoreMutation("core.account.profile");
  const password = useCoreMutation("core.account.password");
  const [name, setName] = useState(me.display_name);
  const [email, setEmail] = useState(me.email ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const mismatch = next !== again && again !== "";

  const submit = async () => {
    if (next !== again) return;
    const renamed = name.trim() !== me.display_name || email.trim() !== (me.email ?? "");
    try {
      if (renamed)
        await profile.mutateAsync({ display_name: name.trim(), email: email.trim(), current_password: current });
      if (next) await password.mutateAsync({ current_password: current, new_password: next });
      setCurrent("");
      setNext("");
      setAgain("");
      toast.add({
        title: t(next ? "core.classic.office.account_password_saved" : "core.classic.office.account_saved"),
        type: "success",
      });
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    }
  };

  return (
    <form
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-6"
      noValidate
      data-testid="classic-account"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="font-semibold">{t("core.classic.office.user_info")}</h2>
      <TextField label={t("core.classic.name")} value={name} onChange={setName} required />
      <TextField label={t("core.classic.office.user_name")} value={email} onChange={setEmail} dir="ltr" required />
      <h2 className="font-semibold">{t("core.classic.office.change_password")}</h2>
      <p className="text-small text-muted-foreground">{t("core.classic.office.change_password_hint")}</p>
      <TextField
        label={t("core.classic.office.current_password")}
        value={current}
        onChange={setCurrent}
        type="password"
        dir="ltr"
      />
      <TextField
        label={t("core.classic.office.new_password")}
        value={next}
        onChange={setNext}
        type="password"
        dir="ltr"
      />
      <TextField
        label={t("core.classic.office.new_password_again")}
        value={again}
        onChange={setAgain}
        type="password"
        dir="ltr"
        error={mismatch ? t("core.classic.office.password_mismatch") : undefined}
      />
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button type="submit" disabled={profile.isPending || password.isPending} data-testid="form-save">
          {t("core.classic.office.save_settings")}
        </Button>
        <Button type="button" variant="outline" onClick={() => void navigate({ to: "/" })}>
          {t("core.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

export function ClassicAccount() {
  const t = useT();
  const me = useCoreQuery("core.session.me", {}).data;
  return (
    <Screen
      title={t("core.classic.office.settings")}
      description={t("core.classic.office.account_hint")}
      wide={false}
      testId="settings-account"
    >
      <p className="text-small text-muted-foreground">
        <CompanyLine />
      </p>
      {me?.can_edit_profile ? <AccountForm key={`${me.display_name}:${me.email}`} me={me} /> : null}
      <h2 className="font-semibold">{t("core.classic.office.login_security")}</h2>
      <TotpSection />
      {/* the one address these have in the shop */}
      <ApiKeys />
    </Screen>
  );
}
