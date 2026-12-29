import { capCall, useCoreClient } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { useToast } from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { prepareFile } from "../attachments/compress";

/** The photo of the paper beside the form that is typed from it (above it on a narrow screen). */
export function PhotoBeside({ photo, children }: { photo?: File; children: ReactNode }) {
  const t = useT();
  if (!photo) return <>{children}</>;
  return (
    <div className="flex flex-col gap-3 xl:flex-row-reverse xl:items-start">
      <aside className="shrink-0 px-4 pt-3 xl:sticky xl:top-0 xl:w-80">
        <img
          // The address of the picture lives as long as the element does.
          ref={(element) => {
            if (!element) return;
            const url = URL.createObjectURL(photo);
            element.src = url;
            return () => URL.revokeObjectURL(url);
          }}
          alt={t("core.smart.paper")}
          className="max-h-56 w-full rounded-lg border object-contain xl:max-h-[80vh]"
          data-testid="smart-paper"
        />
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Puts the photo on the invoice once it is saved; a failure is said, the invoice stays. */
export function useAttachPhoto() {
  const t = useT();
  const client = useCoreClient();
  const toast = useToast();
  const queryClient = useQueryClient();
  return async (photo: File, invoiceId: string) => {
    try {
      const p = await prepareFile(photo);
      await capCall(client, "core.attachment.add", {
        owner_kind: "invoice",
        owner_id: invoiceId,
        name: p.name,
        content_type: p.content_type,
        data_base64: p.data_base64,
        thumb_base64: p.thumb_base64,
        width: p.width,
        height: p.height,
      });
      await queryClient.invalidateQueries({ queryKey: ["cap"] });
    } catch {
      toast.add({ title: t("core.smart.paper_not_kept"), type: "error" });
    }
  };
}
