import { useLocale, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { FileSpreadsheet } from "lucide-react";
import { useCoreMutation, useErrorText } from "../lib";

/** Bytes of a base64 string (the server sends the zip inside the JSON reply). */
export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The call body: the screen language drives the headers, the zip is for web and mock. */
export function exportRequest(locale: string) {
  return { locale, as: "zip" as const };
}

function saveZip(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Settings > Backup: "Export to Excel folder" (one workbook per model, zipped). */
export function ExcelExportPanel() {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const run = useCoreMutation("core.excel.export");
  const go = () => {
    void run.mutateAsync(exportRequest(locale)).then(
      (r) => {
        if (r.zip_b64) saveZip(r.zip_name ?? "Sarbast-Excel.zip", b64ToBytes(r.zip_b64));
        toast.add({ title: t("core.settings.excel.done", { files: r.file_count, rows: r.rows }), type: "success" });
      },
      (e: unknown) => toast.add({ title: errorText(e), type: "error" }),
    );
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{t("core.settings.excel.title")}</span>
        <span className="text-small text-muted-foreground">{t("core.settings.excel.hint")}</span>
      </div>
      <Button variant="outline" disabled={run.isPending} onClick={go} data-testid="excel-export-now">
        <FileSpreadsheet aria-hidden />
        {t("core.settings.excel.now")}
      </Button>
    </div>
  );
}
