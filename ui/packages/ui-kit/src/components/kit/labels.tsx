import { createContext, type ReactNode, useContext } from "react";

/**
 * ui-kit stays free of i18n: the shell provides translated labels and the
 * number formatter through this context.
 */
export interface KitLabels {
  close: string;
  search: string;
  noResults: string;
  columns: string;
  columnsAll: string;
  columnsShare: string;
  columnsCompany: string;
  rowsPerPage: string;
  previous: string;
  next: string;
  clearFilters: string;
  viewTable: string;
  viewChart: string;
  loadingError: string;
  retry: string;
  sortBy: string;
  all: string;
  exportCsv: string;
  groupBy: string;
  noGroup: string;
  rowActions: string;
  photoChoose: string;
  photoCamera: string;
  photoTake: string;
  photoView: string;
  photoRemove: string;
  photoNone: string;
  cameraFailed: string;
  suggestOpen: string;
  numberInvalid: string;
  /** "Filter Description" */
  filterColumn: (column: string) => string;
  /** "Page 2 of 5" */
  pageOf: (page: number, pages: number) => string;
  /** "123 rows" */
  rowCount: (count: number) => string;
  /** "3 selected" */
  selected: (count: number) => string;
  /** Localised digits, no grouping (row counts, pin digits). */
  digits: (value: number | string) => string;
}

const fallback: KitLabels = {
  close: "Close",
  search: "Search",
  noResults: "No results",
  columns: "Columns",
  columnsAll: "Show all columns",
  columnsShare: "Use these columns for everyone",
  columnsCompany: "Back to the company columns",
  rowsPerPage: "Rows",
  previous: "Previous",
  next: "Next",
  clearFilters: "Clear",
  viewTable: "Table",
  viewChart: "Chart",
  loadingError: "Could not load",
  retry: "Retry",
  sortBy: "Sort",
  all: "All",
  exportCsv: "Export",
  groupBy: "Group by",
  noGroup: "none",
  rowActions: "Row actions",
  photoChoose: "Choose picture",
  photoCamera: "Camera",
  photoTake: "Take picture",
  photoView: "View picture",
  photoRemove: "Remove picture",
  photoNone: "No picture",
  cameraFailed: "No camera, or permission was refused",
  suggestOpen: "Show suggestions",
  numberInvalid: "Not a number we can read here. Check it, or turn on spreadsheet input in Settings.",
  filterColumn: (c) => `Filter ${c}`,
  pageOf: (p, n) => `${p} / ${n}`,
  rowCount: (n) => `${n} rows`,
  selected: (n) => String(n),
  digits: (v) => String(v),
};

const KitLabelsContext = createContext<KitLabels>(fallback);

export function KitLabelsProvider({ value, children }: { value: KitLabels; children: ReactNode }) {
  return <KitLabelsContext.Provider value={value}>{children}</KitLabelsContext.Provider>;
}

export function useKitLabels(): KitLabels {
  return useContext(KitLabelsContext);
}
