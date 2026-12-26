import {
  type ExcelApplyResult,
  type ExcelChange,
  type ExcelChangeKind,
  type ExcelChangesetDetail,
  type ExcelFieldChange,
  type ExcelSide,
  type ExcelFolderWatcher,
  type ExcelUndoResult,
  defaultExcelWatcher,
  ingestExcelFile,
  ingestStagedWorkbook,
  useCoreClient,
} from "@sarbast/client-core";
import { isMessageKey, useFormat, useT } from "@sarbast/i18n";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from "@sarbast/ui-kit";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText, useStamp } from "../lib";
import {
  KIND_ORDER,
  SIDES,
  type ReviewState,
  buildRows,
  groupChanges,
  initialReview,
  isSelectable,
  needsRemovalConfirm,
  selectedRemovals,
  setChoice,
  splitCode,
  takesExcel,
  toggle,
} from "./excel-import-logic";
const KIND_TONE: Record<ExcelChangeKind, "info" | "warning" | "success" | "destructive" | "draft"> = {
  update: "info",
  conflict: "warning",
  insert: "success",
  remove: "destructive",
  restore: "success",
  invalid: "draft",
};
/** Settings > Backup: pick an edited workbook, review what changed, apply it, or undo it. */
export function ExcelImportPanel({ watcher }: { watcher?: ExcelFolderWatcher } = {}) {
  const t = useT();
  const dt = useDynamicT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const stamp = useStamp();
  const picker = useRef<HTMLInputElement>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detectedId, setDetectedId] = useState<string | null>(null);
  const w = useMemo(() => watcher ?? defaultExcelWatcher(), [watcher]);
  // Desktop only (no-op on the web): a workbook saved in the watched folder is staged for review,
  // never applied. The user opens the review dialog from the notice below.
  useEffect(() => {
    if (!w.supported) return;
    let off: (() => void) | undefined;
    let gone = false;
    void w
      .onFileChanged(async (ev) => {
        try {
          const id = await ingestStagedWorkbook(client, w, ev);
          if (!id) return;
          setDetectedId(id);
          await queryClient.invalidateQueries({ queryKey: ["cap"] });
        } catch (e) {
          toast.add({ title: errorText(e), type: "error" });
        }
      })
      .then((u) => {
        if (gone) u();
        else off = u;
      });
    return () => {
      gone = true;
      off?.();
    };
  }, [w, client, queryClient, toast, errorText]);
  const recent = useCoreQuery("core.excel.changeset.list", {});
  const ingest = useMutation({
    mutationFn: async (file: File) => ingestExcelFile(client, new Uint8Array(await file.arrayBuffer()), file.name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
  const pick = (file: File) => {
    ingest.mutateAsync(file).then(
      (d) => setOpenId(d.changeset.id),
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  const list = recent.data?.changesets.slice(0, 5) ?? [];
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3" data-testid="excel-import-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{t("core.excel.import.title")}</span>
          <span className="text-small text-muted-foreground">{t("core.excel.import.hint")}</span>
        </div>
        <Button
          variant="outline"
          disabled={ingest.isPending}
          onClick={() => picker.current?.click()}
          data-testid="excel-import-open"
        >
          <FileSpreadsheet aria-hidden />
          {ingest.isPending ? t("core.excel.import.reading") : t("core.excel.import.open")}
        </Button>
        <input
          ref={picker}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          tabIndex={-1}
          aria-label={t("core.excel.import.open")}
          data-testid="excel-import-file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) pick(file);
          }}
        />
      </div>
      {detectedId ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background px-2 py-1"
          role="status"
          data-testid="excel-import-detected"
        >
          <span>{t("core.excel.import.detected")}</span>
          <Button
            size="sm"
            onClick={() => {
              setOpenId(detectedId);
              setDetectedId(null);
            }}
            data-testid="excel-import-detected-open"
          >
            {t("core.excel.import.review_open")}
          </Button>
        </div>
      ) : null}
      {list.length > 0 ? (
        <div className="flex flex-col gap-1" data-testid="excel-import-recent">
          <span className="text-small font-medium text-muted-foreground">{t("core.excel.import.recent")}</span>
          <ul className="flex flex-col gap-1">
            {list.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-background px-2 py-1"
              >
                <span className="flex min-w-0 flex-col">
                  <bdi className="truncate font-medium">{c.file_name}</bdi>
                  <span className="text-small text-muted-foreground">{stamp(c.ingested_at)}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge variant={c.state === "applied" ? "success" : c.state === "staged" ? "info" : "draft"}>
                    {dt(`core.excel.import.state.${c.state}`)}
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setOpenId(c.id)}
                    data-testid={`excel-import-recent-${c.id}`}
                  >
                    {t("core.excel.import.review_open")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {openId ? <ReviewDialog key={openId} id={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}
function ReviewDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT();
  const detail = useCoreQuery("core.excel.changeset.get", { changeset_id: id });
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" data-testid="excel-review">
        <DialogHeader>
          <DialogTitle>{t("core.excel.import.review_title")}</DialogTitle>
          <DialogDescription>{t("core.excel.import.review_hint")}</DialogDescription>
        </DialogHeader>
        {detail.data ? (
          <ReviewBody key={detail.data.changeset.id} detail={detail.data} />
        ) : (
          <span className="text-small text-muted-foreground">{t("core.excel.import.reading")}</span>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid="excel-review-close">
            {t("core.excel.import.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
function ReviewBody({ detail }: { detail: ExcelChangesetDetail }) {
  const t = useT();
  const f = useFormat();
  const dt = useDynamicT();
  const toast = useToast();
  const errorText = useErrorText();
  const { changeset: cs, changes } = detail;
  const apply = useCoreMutation("core.excel.apply");
  const undo = useCoreMutation("core.excel.undo");
  const [review, setReview] = useState<ReviewState>(() => initialReview(changes));
  const [ask, setAsk] = useState(false);
  const [result, setResult] = useState<ExcelApplyResult | null>(null);
  const [undone, setUndone] = useState<ExcelUndoResult | null>(null);
  const staged = cs.state === "staged";
  const rows = buildRows(changes, review);
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const send = (confirm: boolean) => {
    setAsk(false);
    apply
      .mutateAsync({ changeset_id: cs.id, rows, ...(confirm ? { confirm_removals: true } : {}) })
      .then(setResult, failed);
  };
  const go = () => (needsRemovalConfirm(cs, changes, review) ? setAsk(true) : send(false));
  const pickSide = (change: ExcelChange, key: string, side: ExcelSide) =>
    setReview((r) => {
      const choices = setChoice(r.choices, change.id, key, side);
      return { choices, selected: toggle(r.selected, change.id, takesExcel(change, choices)) };
    });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3" data-testid="excel-review-summary">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <bdi className="font-medium">{cs.file_name}</bdi>
          <Badge
            variant={cs.state === "applied" ? "success" : cs.state === "staged" ? "info" : "draft"}
            data-testid="excel-review-state"
          >
            {dt(`core.excel.import.state.${cs.state}`)}
          </Badge>
        </div>
        <span className="text-small text-muted-foreground">
          {t("core.excel.import.summary", {
            rows: f.number(cs.counts.rows_in_file),
            generation: f.number(cs.generation),
          })}
        </span>
        <div className="flex flex-wrap gap-2">
          {KIND_ORDER.map((k) => (
            <Badge key={k} variant={KIND_TONE[k]} data-testid={`excel-review-count-${k}`}>
              {dt(`core.excel.import.kind.${k}`)}: {f.number(cs.counts[k])}
            </Badge>
          ))}
        </div>
        {cs.warnings.map((w) => {
          const { code, arg } = splitCode(w);
          return (
            <span
              key={w}
              className="text-small font-medium text-warning"
              role="status"
              data-testid={`excel-review-warning-${code}`}
            >
              {dt(`core.excel.import.warning.${code}`, { n: arg })}
            </span>
          );
        })}
      </div>
      {groupChanges(changes).map((g) => (
        <section
          key={g.kind}
          className="flex flex-col gap-2"
          aria-labelledby={`grp-${g.kind}`}
          data-testid={`excel-review-group-${g.kind}`}
        >
          <h3 id={`grp-${g.kind}`} className="font-medium">
            {dt(`core.excel.import.kind.${g.kind}`)} ({f.number(g.items.length)})
          </h3>
          <p className="text-small text-muted-foreground">{dt(`core.excel.import.kind_hint.${g.kind}`)}</p>
          {g.items.map((c) => (
            <ChangeRow
              key={c.id}
              change={c}
              review={review}
              editable={staged}
              onSelect={(on) => setReview((r) => ({ ...r, selected: toggle(r.selected, c.id, on) }))}
              onSide={(key, side) => pickSide(c, key, side)}
            />
          ))}
        </section>
      ))}
      {staged ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-small text-muted-foreground" data-testid="excel-review-selected">
            {t("core.excel.import.selected", { n: f.number(rows.length) })}
          </span>
          <Button disabled={apply.isPending || rows.length === 0} onClick={go} data-testid="excel-review-apply">
            {t("core.excel.import.apply", { n: f.number(rows.length) })}
          </Button>
        </div>
      ) : null}
      {result ? <ApplyResult result={result} changes={changes} /> : null}
      {cs.state === "applied" ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-small text-muted-foreground">{t("core.excel.import.undo_hint")}</span>
          <Button
            variant="outline"
            disabled={undo.isPending}
            onClick={() => undo.mutateAsync({ changeset_id: cs.id }).then(setUndone, failed)}
            data-testid="excel-review-undo"
          >
            <Undo2 aria-hidden />
            {t("core.excel.import.undo")}
          </Button>
        </div>
      ) : null}
      {undone ? (
        <div
          className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3"
          role="status"
          data-testid="excel-review-undo-result"
        >
          <span className="font-medium">{t("core.excel.import.undone", { n: f.number(undone.undone) })}</span>
          {undone.skipped.map((s) => (
            <span key={s.record_id} className="text-small text-muted-foreground">
              {s.record_id}: {dt(`core.excel.import.undo_skip.${s.reason}`)}
            </span>
          ))}
        </div>
      ) : null}
      <Dialog open={ask} onOpenChange={setAsk}>
        <DialogContent data-testid="excel-review-confirm-dialog">
          <DialogHeader>
            <DialogTitle>{t("core.excel.import.confirm_title")}</DialogTitle>
            <DialogDescription>
              {t("core.excel.import.confirm_body", { n: f.number(selectedRemovals(changes, review)) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsk(false)}>
              {t("core.excel.import.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => send(true)} data-testid="excel-review-confirm">
              {t("core.excel.import.confirm_go")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
function ApplyResult({ result, changes }: { result: ExcelApplyResult; changes: ExcelChange[] }) {
  const t = useT();
  const f = useFormat();
  const dt = useDynamicT();
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3" role="status" data-testid="excel-review-result">
      <span className="font-medium" data-testid="excel-review-applied">
        {t("core.excel.import.applied", { n: f.number(result.applied) })}
      </span>
      {result.skipped.length > 0 ? (
        <>
          <span className="text-small">{t("core.excel.import.skipped", { n: f.number(result.skipped.length) })}</span>
          <ul className="flex flex-col gap-0.5">
            {result.skipped.map((s) => {
              const label = changes.find((c) => c.id === s.change_id)?.label ?? s.change_id;
              const reason = splitCode(s.reason).code;
              return (
                <li
                  key={s.change_id}
                  className="text-small text-muted-foreground"
                  data-testid={`excel-review-skip-${s.change_id}`}
                >
                  <bdi>{label}</bdi>: {dt(`core.excel.import.skip.${reason}`)}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
function Value({ text }: { text: string }) {
  const t = useT();
  return text === "" ? (
    <span className="text-muted-foreground">{t("core.excel.import.empty")}</span>
  ) : (
    <bdi className="break-words">{text}</bdi>
  );
}
function ChangeRow({
  change,
  review,
  editable,
  onSelect,
  onSide,
}: {
  change: ExcelChange;
  review: ReviewState;
  editable: boolean;
  onSelect: (on: boolean) => void;
  onSide: (key: string, side: ExcelSide) => void;
}) {
  const t = useT();
  const f = useFormat();
  const dt = useDynamicT();
  const conflict = change.kind === "conflict";
  const shown = change.fields.filter((x) => x.class !== "unchanged");
  const selectable = isSelectable(change) && editable && (!conflict || takesExcel(change, review.choices));
  const msg = (m: string) => {
    const { code, arg } = splitCode(m);
    if (code === "rejected") return t("core.excel.import.msg.rejected", { message: arg });
    const key = `core.excel.import.msg.${code}`;
    return isMessageKey(key) ? dt(key, { field: arg }) : t("core.excel.import.msg.generic", { code, field: arg });
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid={`excel-review-row-${change.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        {isSelectable(change) ? (
          <Checkbox
            checked={review.selected.has(change.id)}
            disabled={!selectable}
            onCheckedChange={(on) => onSelect(on === true)}
            aria-label={t("core.excel.import.select", { label: change.label })}
            data-testid={`excel-review-select-${change.id}`}
          />
        ) : null}
        <bdi className="font-medium">{change.label}</bdi>
        <span className="text-small text-muted-foreground">
          {t("core.excel.import.row_no", { n: f.number(change.row_no) })}
        </span>
      </div>
      {change.messages.length > 0 ? (
        <ul className="flex flex-col gap-0.5" data-testid={`excel-review-messages-${change.id}`}>
          {change.messages.map((m) => (
            <li key={m} className="text-small text-destructive">
              {msg(m)}
            </li>
          ))}
        </ul>
      ) : null}
      {shown.length > 0 ? (
        <table className="w-full text-small">
          <thead>
            <tr className="text-muted-foreground">
              <th scope="col" className="py-1 text-start font-normal">
                {t("core.excel.import.col_field")}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {t("core.excel.import.col_base")}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {t("core.excel.import.col_app")}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {t("core.excel.import.col_excel")}
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((fld) => (
              <FieldRows
                key={fld.key}
                change={change}
                field={fld}
                side={review.choices[change.id]?.[fld.key]}
                editable={editable}
                onSide={onSide}
              />
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
function FieldRows({
  change,
  field,
  side,
  editable,
  onSide,
}: {
  change: ExcelChange;
  field: ExcelFieldChange;
  side: ExcelSide | undefined;
  editable: boolean;
  onSide: (key: string, side: ExcelSide) => void;
}) {
  const dt = useDynamicT();
  const pick = change.kind === "conflict" && field.class === "conflict";
  return (
    <>
      <tr className="align-top" data-testid={`excel-review-field-${change.id}-${field.key}`}>
        <th scope="row" className="py-1 pe-2 text-start font-medium">
          {field.label}
        </th>
        <td className="py-1 pe-2">
          <Value text={field.base} />
        </td>
        <td className="py-1 pe-2">
          <Value text={field.app} />
        </td>
        <td className="py-1">
          <Value text={field.excel} />
        </td>
      </tr>
      {pick ? (
        <tr>
          <td colSpan={4} className="pb-2">
            <fieldset className="flex flex-wrap gap-4" disabled={!editable}>
              <legend className="sr-only">{field.label}</legend>
              {SIDES.map((s) => (
                <label key={s} className="flex min-h-touch items-center gap-2">
                  <input
                    type="radio"
                    name={`choice-${change.id}-${field.key}`}
                    checked={(side ?? "app") === s}
                    onChange={() => onSide(field.key, s)}
                    data-testid={`excel-review-choice-${change.id}-${field.key}-${s}`}
                  />
                  {dt(`core.excel.import.choice.${s}`)}
                </label>
              ))}
            </fieldset>
          </td>
        </tr>
      ) : null}
    </>
  );
}
