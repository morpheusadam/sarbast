import { useFormat, useT } from "@sarbast/i18n";
import { type KitLabels, KitLabelsProvider, Toaster, TooltipProvider } from "@sarbast/ui-kit";
import type { ReactNode } from "react";

/** Feeds translated labels into ui-kit (which stays free of i18n) plus toasts and tooltips. */
export function KitProviders({ children }: { children: ReactNode }) {
  const t = useT();
  const fmt = useFormat();
  const labels: KitLabels = {
    close: t("kit.close"),
    search: t("kit.search"),
    noResults: t("kit.no_results"),
    columns: t("kit.columns"),
    columnsAll: t("kit.columns_all"),
    columnsShare: t("kit.columns_share"),
    columnsCompany: t("kit.columns_company"),
    rowsPerPage: t("kit.rows_per_page"),
    previous: t("kit.previous"),
    next: t("kit.next"),
    clearFilters: t("kit.clear_filters"),
    viewTable: t("kit.view_table"),
    viewChart: t("kit.view_chart"),
    loadingError: t("kit.loading_error"),
    retry: t("kit.retry"),
    sortBy: t("kit.sort_by"),
    all: t("kit.all"),
    exportCsv: t("kit.export_csv"),
    groupBy: t("kit.group_by"),
    noGroup: t("kit.no_group"),
    rowActions: t("kit.row_actions"),
    photoChoose: t("kit.photo_choose"),
    photoCamera: t("kit.photo_camera"),
    photoTake: t("kit.photo_take"),
    photoView: t("kit.photo_view"),
    photoRemove: t("kit.photo_remove"),
    photoNone: t("kit.photo_none"),
    cameraFailed: t("kit.camera_failed"),
    suggestOpen: t("kit.suggest_open"),
    numberInvalid: t("kit.number_invalid"),
    filterColumn: (column) => t("kit.filter_column", { column }),
    pageOf: (page, pages) => t("kit.page_of", { page, pages }),
    rowCount: (count) => t("kit.row_count", { count }),
    selected: (count) => t("kit.selected", { count }),
    digits: (value) => fmt.digits(String(value)),
  };
  return (
    <KitLabelsProvider value={labels}>
      <TooltipProvider>
        <Toaster closeLabel={t("kit.close")}>{children}</Toaster>
      </TooltipProvider>
    </KitLabelsProvider>
  );
}
