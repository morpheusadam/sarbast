import type { ListItem, MasterKind } from "@sarbast/client-core";
import { dirOf, useLocale, useT } from "@sarbast/i18n";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Kbd,
  QueryState,
  useToast,
} from "@sarbast/ui-kit";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { SelectField, TextField } from "../ui";
import { useAskDelete } from "./ask-delete";

/** A labelled box that groups the inputs of one step, like the group boxes of the old forms. */
export function Group({
  title,
  children,
  className,
  testId,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <section data-testid={testId} className={cn("flex flex-col gap-3 rounded-xl border bg-card/50 p-3", className)}>
      <h3 className="text-small font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

type FKey = "F2" | "F3" | "F6";

/** Function keys of a dialog (F6 = save, F2/F3 = delete); capture phase so a screen's own hotkeys stay quiet. */
export function useFormKeys(keys: Partial<Record<FKey, () => void>>) {
  const ref = useRef(keys);
  useEffect(() => {
    ref.current = keys;
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const run = ref.current[e.key as FKey];
      if (!run) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      run();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);
}

/** A button caption followed by its function key. */
export function KeyLabel({ text, keyName }: { text: string; keyName: string }) {
  return (
    <>
      {text}
      <Kbd>{keyName}</Kbd>
    </>
  );
}

export interface MasterProps {
  kind: MasterKind;
  title: string;
  /** Title of the add box (the old forms call it «add», «new», «adding»). */
  addTitle: string;
  nameLabel: string;
  suggestions?: readonly string[];
  /** A second input chosen from a list; its value is stored as the note (headings: the ledger account). */
  pick?: { label: string; options: readonly { value: string; label: string }[] };
  deleteKey: "F2" | "F3";
  onClose: () => void;
  testId: string;
}

/** A master list of names: add box, list, delete, F6 = save, Esc = exit. */
export function MasterDialog({
  kind,
  title,
  addTitle,
  nameLabel,
  suggestions,
  pick,
  deleteKey,
  onClose,
  testId,
}: MasterProps) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const all = useCoreQuery("core.list.list", {});
  const save = useCoreMutation("core.list.save");
  const remove = useCoreMutation("core.list.delete");
  const [askDelete, askDialog] = useAskDelete();
  const rows = (all.data ?? []).filter((x) => x.kind === kind);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [selected, setSelected] = useState("");
  const [tried, setTried] = useState(false);
  const noteOf = (r: ListItem) => (pick ? (pick.options.find((o) => o.value === r.note)?.label ?? "") : r.note);
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });

  const submit = () => {
    setTried(true);
    const n = name.trim().slice(0, 100);
    if (!n || (pick && !target)) return;
    const same = rows.find((r) => r.name.toLowerCase() === n.toLowerCase());
    save.mutate(
      { ...(same ? { id: same.id } : {}), kind, name: n, ...(pick ? { note: target } : {}) },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.ppeople.master.saved"), type: "success" });
          setName("");
          setSelected("");
          setTried(false);
        },
        onError: fail,
      },
    );
  };
  const del = () => {
    const row = rows.find((r) => r.id === selected);
    if (!row) return;
    askDelete(row.name, () =>
      remove.mutate(
        { id: row.id },
        {
          onSuccess: () => {
            toast.add({ title: t("gold.ppeople.master.deleted"), type: "success" });
            setSelected("");
            setName("");
          },
          onError: fail,
        },
      ),
    );
  };
  useFormKeys({ F6: submit, [deleteKey]: del });

  const pickRow = (r: ListItem) => {
    setSelected(r.id);
    setName(r.name);
    if (pick) setTarget(r.note);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-xl"
        data-testid={testId}
      >
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <Group title={addTitle}>
            <div className={cn("grid items-end gap-3", pick ? "md:grid-cols-2" : "")}>
              {pick ? (
                <SelectField
                  label={pick.label}
                  value={target}
                  onChange={setTarget}
                  options={pick.options}
                  placeholder="—"
                  searchable
                  error={tried && !target ? t("core.validation.required") : null}
                  testId={`${testId}-pick`}
                />
              ) : null}
              <TextField
                example={t("core.example.item_category")}
                label={nameLabel}
                value={name}
                onChange={setName}
                suggestions={suggestions}
                autoFocus
                error={tried && !name.trim() ? t("core.validation.required") : null}
                testId={`${testId}-name`}
              />
            </div>
            <div className="flex justify-end">
              <Button type="submit" disabled={save.isPending} data-testid={`${testId}-save`}>
                <KeyLabel text={t("gold.ppeople.master.save")} keyName="F6" />
              </Button>
            </div>
          </Group>
          <Group title={t("gold.ppeople.master.list")}>
            <QueryState pending={all.isPending} error={all.error ? errorText(all.error) : null} rows={3}>
              {rows.length === 0 ? (
                <p className="text-small text-muted-foreground">{t("gold.ppeople.master.empty")}</p>
              ) : (
                <ul className="flex max-h-56 flex-col overflow-y-auto rounded-lg border" data-testid={`${testId}-list`}>
                  {rows.map((r) => (
                    <li key={r.id} className="border-b last:border-b-0">
                      <button
                        type="button"
                        aria-pressed={selected === r.id}
                        data-testid={`${testId}-row`}
                        onClick={() => pickRow(r)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 px-3 py-1.5 text-start text-small hover:bg-muted",
                          selected === r.id && "bg-muted font-medium",
                        )}
                      >
                        <span>{r.name}</span>
                        {noteOf(r) ? <span className="text-muted-foreground">{noteOf(r)}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </Group>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Group title={t("gold.ppeople.master.manage")} className="flex-row items-center">
              <Button
                type="button"
                variant="outline"
                disabled={!selected || remove.isPending}
                onClick={del}
                data-testid={`${testId}-delete`}
              >
                <KeyLabel text={t("gold.ppeople.master.delete")} keyName={deleteKey} />
              </Button>
            </Group>
            <Button type="button" variant="outline" onClick={onClose} data-testid={`${testId}-exit`}>
              <KeyLabel text={t("gold.ppeople.master.exit")} keyName="Esc" />
            </Button>
          </div>
        </form>
      </DialogContent>
      {askDialog}
    </Dialog>
  );
}
