import type { AuditEvent, ImportPreview } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import {
  Button,
  cn,
  type DataColumn,
  DataTable,
  Kbd,
  Label,
  QueryState,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  type Tone,
  useToast,
} from "@sarbast/ui-kit";
import { auditChanges } from "@sotun/kit";
import { Link } from "@tanstack/react-router";
import { BookOpen, CircleCheck, FileUp, Keyboard, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useStamp } from "../lib";
import { Panel, Screen, SelectField } from "../ui";

const ACTION_TONE: Record<AuditEvent["action"], Tone> = {
  create: "info",
  post: "posted",
  void: "loss",
  update: "neutral",
  login: "neutral",
  settings: "warning",
  approve: "profit",
  close: "brand",
};

/** Who did what and when, from which device. Read-only. */
export function AuditScreen() {
  const t = useT();
  const stamp = useStamp();
  const errorText = useErrorText();
  const dt = useDynamicT();
  const list = useCoreQuery("core.audit.list", {});
  const users = [...new Set((list.data ?? []).map((e) => e.user))];

  const columns: DataColumn<AuditEvent>[] = [
    { id: "at", header: t("core.audit.at"), cell: (r) => <bdi dir="auto">{stamp(r.at)}</bdi>, sortValue: (r) => r.at },
    { id: "user", header: t("core.audit.user"), cell: (r) => r.user, sortValue: (r) => r.user },
    {
      id: "action",
      header: t("core.audit.action"),
      cell: (r) => <StatusChip tone={ACTION_TONE[r.action]}>{t(`core.audit.act.${r.action}`)}</StatusChip>,
      sortValue: (r) => r.action,
    },
    {
      id: "entity",
      header: t("core.audit.entity"),
      cell: (r) => <bdi dir="auto">{r.entity}</bdi>,
      sortValue: (r) => r.entity,
    },
    {
      id: "changes",
      header: t("core.audit.changes"),
      cell: (r) => (
        <ul className="grid gap-0.5">
          {auditChanges(r.data).map((c) => (
            <li key={c.field}>
              <span className="text-muted-foreground">{dt(`core.audit.field.${c.field}`)}: </span>
              <del>
                <bdi dir="auto">{c.from || "—"}</bdi>
              </del>
              <span aria-hidden> {"←"} </span>
              <span className="sr-only"> {t("core.audit.became")} </span>
              <bdi dir="auto">{c.to || "—"}</bdi>
            </li>
          ))}
        </ul>
      ),
      hideable: true,
    },
    { id: "device", header: t("core.audit.device"), cell: (r) => <bdi dir="auto">{r.device}</bdi>, hideable: true },
  ];

  return (
    <Screen title={t("core.audit.title")} description={t("core.audit.description")}>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={10}
      >
        <DataTable
          viewKey="system"
          testId="audit-table"
          caption={t("core.audit.title")}
          columns={columns}
          rows={list.data ?? []}
          rowId={(r) => r.id}
          searchText={(r) =>
            `${r.user} ${r.entity} ${r.device} ${auditChanges(r.data)
              .map((c) => `${c.from} ${c.to}`)
              .join(" ")}`
          }
          filters={[
            {
              id: "user",
              label: t("core.audit.user"),
              value: (r) => r.user,
              options: users.map((u) => ({ value: u, label: u })),
            },
            {
              id: "action",
              label: t("core.audit.action"),
              value: (r) => r.action,
              options: (Object.keys(ACTION_TONE) as AuditEvent["action"][]).map((a) => ({
                value: a,
                label: t(`core.audit.act.${a}`),
              })),
            },
          ]}
          initialSort={{ id: "at", desc: true }}
          pageSize={20}
          emptyText={t("core.audit.empty")}
        />
      </QueryState>
    </Screen>
  );
}

const SAMPLES: Record<"parties" | "items", string> = {
  parties: "name,phone,city\nAram Store,07501234567,Erbil\n,07701112233,Duhok\nKawa Trading,07504445566,Sulaymaniyah",
  items: "name,code,price\nUSB cable,USB-01,6000\nPhone case,CASE-02,abc\nScreen guard,SG-03,4000",
};

/** Bring contacts or items in from a spreadsheet: paste, preview with row issues, then import. */
export function ImportScreen() {
  const t = useT();
  const dt = useDynamicT();
  const toast = useToast();
  const errorText = useErrorText();
  const textId = useId();
  const [target, setTarget] = useState<"parties" | "items">("parties");
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const previewCall = useCoreMutation("core.import.preview");
  const commit = useCoreMutation("core.import.commit");
  const issueAt = (row: number, col: string) => preview?.issues.find((i) => i.row === row && i.column === col);

  const runPreview = () => {
    if (!text.trim()) {
      toast.add({ title: t("core.import.empty_text"), type: "error" });
      return;
    }
    previewCall.mutate(
      { target, text },
      { onSuccess: setPreview, onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );
  };
  const runCommit = () =>
    commit.mutate(
      { target, text },
      {
        onSuccess: (r) => {
          toast.add({ title: t("core.import.done_toast", { count: r.imported }), type: "success" });
          setPreview(null);
          setText("");
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );

  return (
    <Screen title={t("core.import.title")} description={t("core.import.description")} wide={false}>
      <Panel>
        <SelectField
          label={t("core.import.target")}
          value={target}
          onChange={(v) => {
            setTarget(v as "parties" | "items");
            setPreview(null);
          }}
          options={[
            { value: "parties", label: t("core.import.target_parties") },
            { value: "items", label: t("core.import.target_items") },
          ]}
          testId="import-target"
        />
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={textId}>{t("core.import.paste")}</Label>
            <Button variant="link" size="sm" onClick={() => setText(SAMPLES[target])} data-testid="import-sample">
              {t("core.import.use_sample")}
            </Button>
          </div>
          <Textarea
            id={textId}
            dir="ltr"
            rows={7}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
            className="font-mono text-small"
            data-testid="import-text"
          />
          <p className="text-caption text-muted-foreground">
            {t(target === "parties" ? "core.import.hint_parties" : "core.import.hint_items")}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={runPreview} disabled={previewCall.isPending} data-testid="import-preview">
            {t("core.import.preview")}
          </Button>
          <Button
            onClick={runCommit}
            disabled={!preview || preview.issues.length > 0 || commit.isPending}
            data-testid="import-commit"
          >
            <FileUp aria-hidden />
            {t("core.import.commit")}
          </Button>
        </div>
      </Panel>
      {preview ? (
        <Panel
          title={t("core.import.preview_title", { count: preview.rows.length })}
          actions={
            preview.issues.length ? (
              <StatusChip tone="warning">
                <TriangleAlert aria-hidden className="size-3.5" />
                {t("core.import.issues", { count: preview.issues.length })}
              </StatusChip>
            ) : (
              <StatusChip tone="profit">
                <CircleCheck aria-hidden className="size-3.5" />
                {t("core.import.ready")}
              </StatusChip>
            )
          }
          testId="import-result"
        >
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">{t("core.import.row")}</TableHead>
                  {preview.columns.map((c) => (
                    <TableHead key={c}>
                      <bdi dir="ltr">{c}</bdi>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.rows.map((row, r) => (
                  <TableRow key={r}>
                    <TableCell className="text-muted-foreground">
                      <bdi dir="ltr">{r + 1}</bdi>
                    </TableCell>
                    {preview.columns.map((c, ci) => {
                      const issue = issueAt(r + 1, c);
                      return (
                        <TableCell key={c} className={cn(issue && "bg-destructive/10")}>
                          <bdi dir="auto">{row[ci]}</bdi>
                          {issue ? (
                            <span className="block text-caption text-destructive">
                              {dt(`core.import.issue.${issue.code}`)}
                            </span>
                          ) : null}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Panel>
      ) : null}
    </Screen>
  );
}

const TOPICS = ["first_sale", "receive", "stock_count", "close_day", "gold_counter", "backup"] as const;
const TOPIC_LINK: Record<(typeof TOPICS)[number], string> = {
  first_sale: "/sales/new",
  receive: "/money",
  stock_count: "/stock/count",
  close_day: "/close",
  gold_counter: "/gold/counter",
  backup: "/settings/backup",
};
const KEYS = [
  ["Ctrl", "K", "shell.help.key_palette"],
  ["F1", "", "shell.help.key_help"],
  ["Ctrl", "J", "shell.help.key_assistant"],
  ["Esc", "", "shell.help.key_close"],
  ["F2", "", "shell.help.key_counter_search"],
  ["F9", "", "shell.help.key_counter_pay"],
  ["F10", "", "shell.help.key_counter_complete"],
] as const;

/** Help centre: short task guides and the keyboard shortcuts. */
export function HelpScreen() {
  const t = useT();
  return (
    <Screen title={t("core.help.title")} description={t("core.help.description")}>
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title={t("core.help.guides")} className="xl:col-span-2">
          <div className="grid gap-3 md:grid-cols-2">
            {TOPICS.map((id) => (
              <article key={id} className="flex flex-col gap-2 rounded-lg border p-4">
                <h3 className="flex items-center gap-2 font-medium">
                  <BookOpen aria-hidden className="size-4 text-brand-text" />
                  {t(`core.help.topic.${id}.title`)}
                </h3>
                <p className="text-small text-muted-foreground">{t(`core.help.topic.${id}.body`)}</p>
                <Link to={TOPIC_LINK[id]} className="mt-auto text-small font-medium text-brand-text hover:underline">
                  {t("core.help.open")}
                </Link>
              </article>
            ))}
          </div>
        </Panel>
        <Panel title={t("shell.help.shortcuts")}>
          <ul className="flex flex-col gap-2">
            {KEYS.map(([a, b, key]) => (
              <li key={key} className="flex items-center justify-between gap-3 text-small">
                <span>{t(key)}</span>
                <span dir="ltr" className="flex gap-1">
                  <Kbd>{a}</Kbd>
                  {b ? <Kbd>{b}</Kbd> : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 text-caption text-muted-foreground">
            <Keyboard aria-hidden className="size-4" />
            {t("core.help.keys_hint")}
          </p>
        </Panel>
      </div>
    </Screen>
  );
}
