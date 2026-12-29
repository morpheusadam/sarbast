import type { StockMove } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, StatusChip } from "@sarbast/ui-kit";
import { fitSize, toJpeg } from "@sotun/kit";
import { ChevronLeft, ChevronRight, Package } from "lucide-react";
import { useCoreQuery } from "../lib";

/** Long edge of the picture kept on an item: enough for a list and the picker. */
const PICTURE_EDGE = 160;

export function KindChip({ kind }: { kind: StockMove["kind"] }) {
  const t = useT();
  return (
    <StatusChip tone={kind === "in" ? "profit" : kind === "out" ? "loss" : kind === "transfer" ? "info" : "warning"}>
      {t(`core.stock.kind.${kind}`)}
    </StatusChip>
  );
}

/** The names the owner gave the second and third price lists. */
export function usePriceNames() {
  const t = useT();
  const s = useCoreQuery("core.price.settings_get", {}).data;
  return {
    retail: t("core.item.price"),
    wholesale: s?.second_name || t("core.price.second"),
    colleague: s?.third_name || t("core.price.third"),
  };
}

/** A square picture of the goods, or a plain box. */
export function Picture({ url, className = "size-11" }: { url?: string; className?: string }) {
  return url ? (
    <img src={url} alt="" className={`${className} shrink-0 rounded-md border object-cover`} />
  ) : (
    <span className={`${className} grid shrink-0 place-items-center rounded-md bg-muted text-muted-foreground`}>
      <Package aria-hidden className="size-1/2" />
    </span>
  );
}

/** The picture of an item that says it has one, fetched when it is first shown. */
export function ItemThumb({ id, has, className }: { id: string; has?: boolean; className?: string }) {
  const found = useCoreQuery("core.item.picture", { id }, Boolean(has));
  return <Picture url={found.data?.picture} className={className} />;
}

/** A picked photo, made small enough to travel with every list. */
export async function smallPicture(photo: { content_type: string; data_base64: string }): Promise<string> {
  // decoded by hand: the page's security policy need not allow fetching data URLs
  const bytes = Uint8Array.from(atob(photo.data_base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: photo.content_type }));
  try {
    const edge = Math.max(...Object.values(fitSize(bitmap.width, bitmap.height, PICTURE_EDGE)));
    const small = toJpeg(bitmap, bitmap.width, bitmap.height, "item.jpg", edge);
    return `data:${small.content_type};base64,${small.data_base64}`;
  } finally {
    bitmap.close();
  }
}

/** Previous and next page of a list the server cuts into pages. */
export function Pager({
  page,
  size,
  total,
  onChange,
}: {
  page: number;
  size: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const pages = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  return (
    <nav className="flex items-center justify-between gap-2" data-testid="pager">
      <Button variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
        {t("core.pager.previous")}
      </Button>
      <span className="text-small text-muted-foreground">
        {t("core.pager.of", { page: fmt.number(page), pages: fmt.number(pages) })}
      </span>
      <Button variant="outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        {t("core.pager.next")}
        <ChevronRight aria-hidden className="rtl:rotate-180" />
      </Button>
    </nav>
  );
}
