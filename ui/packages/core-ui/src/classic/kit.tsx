import { useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  EmptyState,
  Input,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from "@sarbast/ui-kit";
import { Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useCoreQuery, useErrorText } from "../lib";
import { FormDialog, Screen, walkFormEnter } from "../ui";
import { Pager } from "../screens/shop-common";

/**
 * The parts every page of the simple shop screens is made of. These pages keep the names, the order of the
 * fields and the way of working shop owners know from their old program; the look is the kit's own.
 */

/** Rows on one page of every list. */
export const PAGE_SIZE = 15;

/** "Account: <company>", the line under the title of every list. */
export function CompanyLine() {
  const t = useT();
  const name = useCoreQuery("core.system.hello", {}).data?.company_name;
  return name ? <>{t("core.classic.account_line", { name })}</> : null;
}

/** A link that looks like a button: the "+ new" of a list, "edit" and "back" of a page. */
export function LinkButton({
  to,
  children,
  primary,
  testId,
}: {
  to: string;
  children: ReactNode;
  primary?: boolean;
  testId?: string;
}) {
  return (
    <Button render={<Link to={to} />} variant={primary ? "default" : "outline"} data-testid={testId}>
      {children}
    </Button>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  cell: (row: T) => ReactNode;
  /** Numbers and amounts. */
  end?: boolean;
}

/** A plain table: the columns, one row each, the row's actions at the end, 15 rows a page. */
export function ListTable<T>({
  rows,
  columns,
  rowKey,
  actions,
  empty,
  page,
  total,
  onPage,
  testId,
  pageSize = PAGE_SIZE,
  footer,
}: {
  rows: readonly T[];
  columns: readonly Column<T>[];
  rowKey: (row: T) => string;
  actions?: (row: T) => ReactNode;
  empty: { title: string; hint?: string; action?: ReactNode };
  page?: number;
  total?: number;
  onPage?: (page: number) => void;
  testId?: string;
  pageSize?: number;
  /** Sum rows under the table. */
  footer?: ReactNode;
}) {
  const t = useT();
  if (!rows.length)
    return (
      <EmptyState title={empty.title}>
        {empty.hint ? <p>{empty.hint}</p> : null}
        {empty.action ? <div className="mt-3">{empty.action}</div> : null}
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table data-testid={testId}>
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c.key} className={c.end ? "text-end" : undefined}>
                  {c.label}
                </TableHead>
              ))}
              {actions ? <TableHead>{t("core.common.actions")}</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={c.end ? "text-end tabular-nums" : undefined}>
                    {c.cell(row)}
                  </TableCell>
                ))}
                {actions ? (
                  <TableCell>
                    <div className="flex flex-wrap gap-1">{actions(row)}</div>
                  </TableCell>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
          {footer ? <tfoot className="border-t font-medium">{footer}</tfoot> : null}
        </Table>
      </div>
      {page && total !== undefined && onPage ? (
        <Pager page={page} size={pageSize} total={total} onChange={onPage} />
      ) : null}
    </div>
  );
}

/** One action of a row: a link, or a button when it does something here. */
export function RowAction({
  to,
  onClick,
  children,
  name,
  testId,
}: {
  to?: string;
  onClick?: () => void;
  children: ReactNode;
  /** What the row is, read out with the action: "Edit: Sugar". */
  name: string;
  testId?: string;
}) {
  const label = typeof children === "string" ? `${children}: ${name}` : name;
  return (
    <Button
      variant="ghost"
      size="sm"
      render={to ? <Link to={to} /> : undefined}
      onClick={onClick}
      aria-label={label}
      data-testid={testId}
    >
      {children}
    </Button>
  );
}

/** Delete with the old program's question. `run` does the work; its error stays in the dialog's toast. */
export function DeleteAction({
  name,
  run,
  done,
  question,
  label,
  outlined,
  plain,
  blocked,
}: {
  name: string;
  run: () => Promise<unknown>;
  /** The message after it worked. */
  done: string;
  question?: string;
  label?: string;
  /** On a page's header instead of in a row. */
  outlined?: boolean;
  /** An action that asks first but destroys nothing. */
  plain?: boolean;
  /** Why this one cannot be deleted; said instead of running. */
  blocked?: string;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = label ?? t("core.classic.delete");
  const submit = async () => {
    if (blocked) {
      toast.add({ title: blocked, type: "error" });
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      await run();
      toast.add({ title: done, type: "success" });
      setOpen(false);
    } catch (e) {
      toast.add({ title: errorText(e), type: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        variant={outlined ? "outline" : "ghost"}
        size={outlined ? undefined : "sm"}
        className={plain ? undefined : "text-destructive"}
        onClick={() => setOpen(true)}
        aria-label={outlined ? undefined : `${text}: ${name}`}
      >
        {text}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={name}
        description={question ?? t("core.classic.sure")}
        submitLabel={text}
        pending={busy}
        onSubmit={() => void submit()}
        testId="ask-delete"
      >
        {null}
      </FormDialog>
    </>
  );
}

/** A number the program gives by itself: shown, never typed. */
export function AutoField({ label, value, hint }: { label: string; value?: string; hint?: string }) {
  const t = useT();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-small font-medium">
        {label}
      </label>
      <Input id={id} value={value ?? t("core.classic.auto")} readOnly className="bg-muted" />
      {hint ? <p className="text-caption text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Instead of a page's content while its record loads, and when there is no such record (an old link). */
export function Missing({ query, back }: { query: { isPending: boolean; error: unknown }; back: string }) {
  const t = useT();
  const errorText = useErrorText();
  if (query.isPending) return null;
  return (
    <EmptyState title={query.error ? errorText(query.error) : t("core.error.not_found")}>
      <LinkButton to={back}>{t("core.classic.back")}</LinkButton>
    </EmptyState>
  );
}

/**
 * The record this page was opened for, also after a save or delete took it off the list: the page stays
 * till it moves on. A form that disappears earlier loses what it does after the save.
 */
export function useKept<T extends { id: string }>(id: string | undefined, found: T | undefined): T | undefined {
  const [kept, setKept] = useState(found);
  if (found && found !== kept) setKept(found);
  return found ?? (kept?.id === id ? kept : undefined);
}

/** A create or edit page: the fields one after another, then the save button and "cancel". */
export function FormPage({
  title,
  submitLabel,
  cancelTo,
  pending,
  onSubmit,
  children,
  testId,
  subtitle,
}: {
  /** In place of the account line. */
  subtitle?: ReactNode;
  title: string;
  submitLabel: string;
  cancelTo: string;
  pending?: boolean;
  onSubmit: () => void;
  children: ReactNode;
  testId?: string;
}) {
  const t = useT();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <Screen title={title} description={subtitle ?? <CompanyLine />} wide={false} testId={testId}>
      <form
        onSubmit={submit}
        onKeyDown={walkFormEnter}
        noValidate
        className="flex flex-col gap-4 rounded-xl border bg-card p-4 md:p-6"
      >
        {children}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="submit" disabled={pending} data-testid="form-save">
            {submitLabel}
          </Button>
          <LinkButton to={cancelTo}>{t("core.common.cancel")}</LinkButton>
        </div>
      </form>
    </Screen>
  );
}

/** Two fields side by side on a wide screen. */
export function Pair({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 md:grid-cols-2">{children}</div>;
}

/** A tick with its words. */
export function CheckField({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-touch items-center gap-2">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={(on) => onChange(on === true)} />
      {label}
    </label>
  );
}

/** Active or not, in the old program's words. */
export function ActiveChip({ active }: { active: boolean }) {
  const t = useT();
  return (
    <StatusChip tone={active ? "profit" : "draft"}>
      {t(active ? "core.classic.active" : "core.classic.inactive")}
    </StatusChip>
  );
}
