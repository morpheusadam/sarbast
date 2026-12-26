import { devicePref } from "@sotun/kit";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns3Icon,
  DownloadIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { Fragment, type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shareColumns, useCanShareColumns, useCompanyColumns } from "../../lib/column-sets";
import { downloadCsv } from "../../lib/csv";
import { withExcelDecimal } from "../../lib/pref-effects";
import { isTypingTarget, matchKey } from "../../lib/keys";
import { type ListSnapshot, listStateKey, readListState, scrollParent, writeListState } from "../../lib/list-state";
import { matchesText } from "../../lib/text";
import { cn } from "../../lib/utils";
import { Kbd } from "./page";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { NativeSelect } from "../ui/native-select";
import { Table, TableCaption, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "../ui/table";
import { useKitLabels } from "./labels";
import { type RowAction, RowMenu, type RowMenuState } from "./row-menu";

export interface DataColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Enables sorting on this column. */
  sortValue?: (row: T) => string | number | bigint;
  align?: "start" | "end" | "center";
  /** Can be hidden from the Columns menu. */
  hideable?: boolean;
  defaultHidden?: boolean;
  className?: string;
  /** Footer cell (totals). A function gets the rows left after filtering. */
  footer?: ReactNode | ((rows: readonly T[]) => ReactNode);
  /** Adds a box for this column to the filter row under the header. */
  filterText?: (row: T) => string;
  /** Lets rows be grouped by this column; returns the group's title. */
  groupText?: (row: T) => string;
  /** Plain text of the cell for CSV export; columns without it are left out. */
  exportText?: (row: T) => string;
}

export interface DataFilter<T> {
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
  value: (row: T) => string;
}

type Sort = { id: string; desc: boolean } | null;

function compare(a: string | number | bigint, b: string | number | bigint): number {
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

const alignClass = { start: "text-start", end: "text-end", center: "text-center" } as const;
const PAGE_SIZES = [10, 20, 50, 100] as const;

/**
 * Table with search, faceted filters, sorting, column visibility, selection
 * and pagination — all client-side over the rows it is given.
 */
export function DataTable<T>({
  columns,
  rows,
  rowId,
  searchText,
  filters = [],
  initialFacets = {},
  onRowClick,
  selectable = false,
  bulkActions,
  toolbar,
  pageSize: initialPageSize = 10,
  emptyText,
  initialSort = null,
  testId,
  caption,
  activeId,
  exportName,
  rowMenu,
  viewKey,
  onSearch,
}: {
  columns: readonly DataColumn<T>[];
  rows: readonly T[];
  rowId: (row: T) => string;
  searchText?: (row: T) => string;
  filters?: readonly DataFilter<T>[];
  /** Filter values already chosen when the table opens (drill-down links). */
  initialFacets?: Record<string, string>;
  onRowClick?: (row: T) => void;
  selectable?: boolean;
  bulkActions?: (selected: T[], clear: () => void) => ReactNode;
  toolbar?: ReactNode;
  pageSize?: number;
  emptyText?: string;
  initialSort?: Sort;
  testId?: string;
  caption?: string;
  /** Row shown as the open one (master-detail screens). */
  activeId?: string;
  /** File name of the CSV export; shows the Export button. */
  exportName?: string;
  /** Commands of a row, opened with the right button or the menu key. */
  rowMenu?: (row: T) => readonly RowAction[];
  /** Name under which this device remembers the hidden columns. */
  viewKey?: string;
  /** Told of every search change, for a lookup beyond the rows given. */
  onSearch?: (query: string) => void;
}) {
  const labels = useKitLabels();
  const stateKey = useMemo(() => (viewKey ? listStateKey(viewKey) : null), [viewKey]);
  const saved = useMemo(() => (stateKey ? readListState(stateKey) : undefined), [stateKey]);
  const [query, setQuery] = useState(saved?.query ?? "");
  const [facets, setFacets] = useState<Record<string, string>>(saved?.facets ?? initialFacets);
  const [sort, setSort] = useState<Sort>(saved ? saved.sort : initialSort);
  const columnPref = viewKey ? devicePref<string[]>(`sarbast.columns.${viewKey}`) : null;
  const companyColumns = useCompanyColumns(viewKey);
  const canShare = useCanShareColumns();
  const designed = useMemo(() => columns.filter((c) => c.defaultHidden).map((c) => c.id), [columns]);
  // this device's own choice wins over the company set, which wins over the design default
  const [own, setOwn] = useState<string[] | null>(() =>
    columnPref ? columnPref.read(null as unknown as string[]) : null,
  );
  const hidden = useMemo(() => new Set(own ?? companyColumns ?? designed), [own, companyColumns, designed]);
  const chooseHidden = (next: Set<string>) => {
    setOwn([...next]);
    columnPref?.write([...next]);
  };
  const [page, setPage] = useState(saved?.page ?? 0);
  const [columnQueries, setColumnQueries] = useState<Record<string, string>>(saved?.columnQueries ?? {});
  const [groupBy, setGroupBy] = useState(saved?.groupBy ?? "");
  const [menu, setMenu] = useState<RowMenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [selected, setSelected] = useState<Set<string>>(new Set(saved?.selected));
  const rootRef = useRef<HTMLDivElement>(null);
  const latest = useRef<ListSnapshot | null>(null);
  useEffect(() => {
    latest.current = { query, facets, sort, page, columnQueries, groupBy, selected: [...selected], scroll: 0 };
  });
  // remember the list for the session and put the scroll back where the user left it
  useEffect(() => {
    if (!stateKey) return;
    const root = rootRef.current;
    const pane = scrollParent(root);
    if (saved?.scroll) requestAnimationFrame(() => pane.scrollTo({ top: saved.scroll }));
    if (saved?.query) onSearch?.(saved.query);
    return () => {
      if (latest.current) writeListState(stateKey, { ...latest.current, scroll: pane.scrollTop });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateKey]);
  useEffect(() => {
    if (stateKey && latest.current)
      writeListState(stateKey, { ...latest.current, scroll: readListState(stateKey)?.scroll ?? 0 });
  }, [stateKey, query, facets, sort, page, columnQueries, groupBy, selected]);

  const filtered = useMemo(() => {
    const q = query.trim();
    let out = rows.filter((row) => {
      if (q && searchText && !matchesText(searchText(row), q)) return false;
      const inColumns = columns.every((c) => {
        const wanted = columnQueries[c.id]?.trim();
        return !wanted || !c.filterText || matchesText(c.filterText(row), wanted);
      });
      return inColumns && filters.every((f) => !facets[f.id] || f.value(row) === facets[f.id]);
    });
    const col = sort ? columns.find((c) => c.id === sort.id) : undefined;
    if (sort && col?.sortValue) {
      const get = col.sortValue;
      out = [...out].sort((a, b) => compare(get(a), get(b)) * (sort.desc ? -1 : 1));
    }
    const group = columns.find((c) => c.id === groupBy)?.groupText;
    // a stable sort keeps the chosen order inside each group
    if (group) out = [...out].sort((a, b) => group(a).localeCompare(group(b)));
    return out;
  }, [rows, query, facets, columnQueries, groupBy, sort, columns, filters, searchText]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visibleRows = filtered.slice(current * pageSize, current * pageSize + pageSize);
  const shown = columns.filter((c) => !hidden.has(c.id));
  const hasFilter = query !== "" || Object.values(facets).some(Boolean) || Object.values(columnQueries).some(Boolean);
  const selectedRows = rows.filter((r) => selected.has(rowId(r)));
  const allOnPage = visibleRows.length > 0 && visibleRows.every((r) => selected.has(rowId(r)));
  const someOnPage = visibleRows.some((r) => selected.has(rowId(r)));
  const hasFooter = columns.some((c) => c.footer !== undefined);

  const toggleSort = (id: string) => {
    setSort((s) => (s?.id !== id ? { id, desc: false } : s.desc ? null : { id, desc: true }));
  };
  const clear = () => setSelected(new Set());
  const group = columns.find((c) => c.id === groupBy)?.groupText;
  const groupable = columns.filter((c) => c.groupText);
  const filterable = shown.some((c) => c.filterText);
  const span = shown.length + (selectable ? 1 : 0);
  const exportRows = () => {
    const out = shown.filter((c) => c.exportText);
    const source = selected.size ? filtered.filter((r) => selected.has(rowId(r))) : filtered;
    downloadCsv(
      exportName ?? "export",
      withExcelDecimal([out.map((c) => c.header), ...source.map((r) => out.map((c) => c.exportText!(r)))]),
    );
  };
  const filterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!matchKey(e, "filter") || isTypingTarget(e.target) || !filterRef.current) return;
      e.preventDefault();
      filterRef.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, row: T) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") onRowClick?.(row);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const next = e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
    if (next instanceof HTMLElement) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <div ref={rootRef} data-testid={testId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {searchText ? (
          <div className="relative w-full md:w-64">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={filterRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                onSearch?.(e.target.value);
                setPage(0);
              }}
              placeholder={labels.search}
              aria-label={labels.search}
              className="ps-8 pe-8"
            />
            <Kbd className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2">/</Kbd>
          </div>
        ) : null}
        {filters.map((f) => (
          <div key={f.id} className="w-40">
            <NativeSelect
              aria-label={f.label}
              value={facets[f.id] ?? ""}
              onChange={(e) => {
                setFacets((s) => ({ ...s, [f.id]: e.target.value }));
                setPage(0);
              }}
            >
              <option value="">{`${f.label}: ${labels.all}`}</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        ))}
        {hasFilter ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery("");
              onSearch?.("");
              setFacets({});
              setColumnQueries({});
            }}
          >
            <XIcon aria-hidden />
            {labels.clearFilters}
          </Button>
        ) : null}
        <div className="ms-auto flex items-center gap-2">
          {selectable && selectedRows.length > 0 && bulkActions ? (
            <div className="flex items-center gap-2 rounded-lg bg-muted px-2 py-1">
              <span className="text-caption font-medium">{labels.selected(selectedRows.length)}</span>
              {bulkActions(selectedRows, clear)}
            </div>
          ) : null}
          {toolbar}
          {groupable.length > 0 ? (
            <div className="w-40">
              <NativeSelect
                aria-label={labels.groupBy}
                value={groupBy}
                onChange={(e) => {
                  setGroupBy(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">{`${labels.groupBy}: ${labels.noGroup}`}</option>
                {groupable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.header}
                  </option>
                ))}
              </NativeSelect>
            </div>
          ) : null}
          {exportName ? (
            <Button variant="outline" size="sm" onClick={exportRows} disabled={filtered.length === 0}>
              <DownloadIcon aria-hidden />
              <span className="hidden md:inline">{labels.exportCsv}</span>
            </Button>
          ) : null}
          {columns.some((c) => c.hideable) ? (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                <Columns3Icon aria-hidden />
                <span className="hidden md:inline">{labels.columns}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {columns
                  .filter((c) => c.hideable)
                  .map((c) => (
                    <DropdownMenuCheckboxItem
                      key={c.id}
                      checked={!hidden.has(c.id)}
                      onCheckedChange={(on) => {
                        const next = new Set(hidden);
                        if (on) next.delete(c.id);
                        else next.add(c.id);
                        chooseHidden(next);
                      }}
                    >
                      {c.header}
                    </DropdownMenuCheckboxItem>
                  ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => chooseHidden(new Set())}>{labels.columnsAll}</DropdownMenuItem>
                {viewKey && canShare ? (
                  <>
                    <DropdownMenuItem onClick={() => shareColumns(viewKey, [...hidden])}>
                      {labels.columnsShare}
                    </DropdownMenuItem>
                    {companyColumns ? (
                      <DropdownMenuItem
                        onClick={() => {
                          try {
                            globalThis.localStorage?.removeItem(`sarbast.columns.${viewKey}`);
                          } catch {
                            /* not kept */
                          }
                          setOwn(null);
                        }}
                      >
                        {labels.columnsCompany}
                      </DropdownMenuItem>
                    ) : null}
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          {caption ? <TableCaption className="sr-only">{caption}</TableCaption> : null}
          <TableHeader className="sticky top-0 z-10 bg-table-head">
            <TableRow className="hover:bg-transparent">
              {selectable ? (
                <TableHead className="w-8">
                  <Checkbox
                    aria-label={labels.selected(visibleRows.length)}
                    checked={allOnPage}
                    indeterminate={!allOnPage && someOnPage}
                    onCheckedChange={(on) =>
                      setSelected((s) => {
                        const next = new Set(s);
                        for (const r of visibleRows) {
                          if (on) next.add(rowId(r));
                          else next.delete(rowId(r));
                        }
                        return next;
                      })
                    }
                  />
                </TableHead>
              ) : null}
              {shown.map((c) => {
                const active = sort?.id === c.id;
                const SortIcon = !active ? ArrowUpDownIcon : sort.desc ? ArrowDownIcon : ArrowUpIcon;
                return (
                  <TableHead
                    key={c.id}
                    className={cn(alignClass[c.align ?? "start"], c.className)}
                    aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}
                  >
                    {c.sortValue ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(c.id)}
                        className={cn(
                          "-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                          active && "text-foreground",
                        )}
                      >
                        {c.header}
                        <SortIcon aria-hidden className={cn("size-3.5", !active && "opacity-40")} />
                      </button>
                    ) : (
                      c.header
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
            {filterable ? (
              <TableRow className="hover:bg-transparent">
                {selectable ? <TableHead /> : null}
                {shown.map((c) => (
                  <TableHead key={c.id} className="py-1">
                    {c.filterText ? (
                      <Input
                        type="search"
                        aria-label={labels.filterColumn(c.header)}
                        value={columnQueries[c.id] ?? ""}
                        onChange={(e) => {
                          setColumnQueries((q) => ({ ...q, [c.id]: e.target.value }));
                          setPage(0);
                        }}
                        className="h-7 min-w-16 font-normal"
                      />
                    ) : null}
                  </TableHead>
                ))}
              </TableRow>
            ) : null}
          </TableHeader>
          <TableBody>
            {visibleRows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={shown.length + (selectable ? 1 : 0)}
                  className="h-28 text-center text-muted-foreground"
                >
                  {emptyText ?? labels.noResults}
                </TableCell>
              </TableRow>
            ) : (
              visibleRows.map((row, index) => {
                const id = rowId(row);
                const heading = group?.(row);
                const previous = visibleRows[index - 1];
                const startsGroup = heading !== undefined && (!previous || group?.(previous) !== heading);
                return (
                  <Fragment key={id}>
                    {startsGroup ? (
                      <TableRow data-slot="group-row" className="bg-muted/60 hover:bg-muted/60">
                        <TableCell colSpan={span} className="py-1 font-medium">
                          {heading}{" "}
                          <span className="text-caption text-muted-foreground">
                            {labels.rowCount(filtered.filter((r) => group?.(r) === heading).length)}
                          </span>
                        </TableCell>
                      </TableRow>
                    ) : null}
                    <TableRow
                      data-row-id={id}
                      aria-current={id === activeId ? "true" : undefined}
                      data-state={selected.has(id) ? "selected" : undefined}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      onKeyDown={onRowClick ? (e) => onRowKey(e, row) : undefined}
                      onContextMenu={
                        rowMenu
                          ? (e) => {
                              e.preventDefault();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setMenu({
                                // the menu key sends no pointer position
                                x: e.clientX || rect.left + rect.width / 2,
                                y: e.clientY || rect.bottom,
                                actions: rowMenu(row),
                                origin: e.currentTarget,
                              });
                            }
                          : undefined
                      }
                      tabIndex={onRowClick || rowMenu ? 0 : undefined}
                      className={cn(
                        onRowClick && "cursor-pointer focus-visible:bg-muted focus-visible:outline-none",
                        id === activeId && "bg-accent",
                      )}
                    >
                      {selectable ? (
                        <TableCell onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            aria-label={labels.selected(1)}
                            checked={selected.has(id)}
                            onCheckedChange={(on) =>
                              setSelected((s) => {
                                const next = new Set(s);
                                if (on) next.add(id);
                                else next.delete(id);
                                return next;
                              })
                            }
                          />
                        </TableCell>
                      ) : null}
                      {shown.map((c) => (
                        <TableCell key={c.id} className={cn(alignClass[c.align ?? "start"], c.className)}>
                          {c.cell(row)}
                        </TableCell>
                      ))}
                    </TableRow>
                  </Fragment>
                );
              })
            )}
          </TableBody>
          {hasFooter && visibleRows.length > 0 ? (
            <TableFooter>
              <TableRow className="hover:bg-transparent">
                {selectable ? <TableCell /> : null}
                {shown.map((c) => (
                  <TableCell key={c.id} className={cn(alignClass[c.align ?? "start"], c.className)}>
                    {typeof c.footer === "function" ? c.footer(filtered) : c.footer}
                  </TableCell>
                ))}
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </div>

      {menu ? <RowMenu state={menu} label={labels.rowActions} onClose={closeMenu} /> : null}

      {filtered.length > 0 ? (
        <p data-slot="row-count" className="text-caption text-muted-foreground">
          {labels.rowCount(filtered.length)}
        </p>
      ) : null}
      {filtered.length > PAGE_SIZES[0] || pages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-small text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>{labels.rowsPerPage}</span>
            <div className="w-20">
              <NativeSelect
                aria-label={labels.rowsPerPage}
                value={String(pageSize)}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {labels.digits(n)}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span aria-live="polite">{labels.pageOf(current + 1, pages)}</span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={labels.previous}
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeftIcon aria-hidden className="rtl:-scale-x-100" />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={labels.next}
              disabled={current >= pages - 1}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRightIcon aria-hidden className="rtl:-scale-x-100" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
