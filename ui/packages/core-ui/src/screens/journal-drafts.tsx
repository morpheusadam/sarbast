import { decSum, type JournalDraft } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, iqdOf } from "../lib";
import { Panel } from "../ui";
import { useAskDelete } from "./ask-delete";

/** Journal entries kept for later: nothing here is in the books until it is posted. */
export function JournalDrafts({
  current,
  onOpen,
  onGone,
}: {
  current: string | undefined;
  onOpen: (draft: JournalDraft) => void;
  /** The draft was posted or deleted here. */
  onGone: (id: string) => void;
}) {
  const t = useT();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.journal.draft_list", {});
  const post = useCoreMutation("core.journal.draft_post");
  const remove = useCoreMutation("core.journal.draft_delete");
  const [askDelete, askDialog] = useAskDelete();
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  if (!list.data?.length) return null;

  return (
    <Panel testId="journal-drafts">
      <h2 className="mb-2 font-semibold">{t("core.journal.drafts")}</h2>
      <ul className="flex flex-col divide-y">
        {list.data.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2" data-testid="journal-draft">
            <span className="text-caption text-muted-foreground">{fmt.date(d.date)}</span>
            <bdi dir="auto" className="min-w-0 flex-1 truncate">
              {d.memo || t("core.journal.draft_untitled")}
            </bdi>
            <span className="tabular-nums">
              {money.amount(iqdOf(decSum(d.lines.map((l) => l.base_minor ?? l.debit_minor ?? "0"))))}
            </span>
            <span className="text-caption text-muted-foreground">{d.by}</span>
            <span className="flex flex-wrap gap-2">
              <Button variant={d.id === current ? "default" : "outline"} onClick={() => onOpen(d)}>
                {t("core.common.open")}
              </Button>
              <Button
                variant="outline"
                disabled={post.isPending}
                data-testid="journal-draft-post"
                onClick={() =>
                  post.mutate(
                    { id: d.id },
                    {
                      onSuccess: (done) => {
                        onGone(d.id);
                        toast.add({
                          title: t("core.journal.posted_toast", { number: done.number }),
                          type: "success",
                        });
                      },
                      onError: failed,
                    },
                  )
                }
              >
                {t("core.journal.post")}
              </Button>
              <Button
                variant="ghost"
                disabled={remove.isPending}
                data-testid="journal-draft-delete"
                onClick={() =>
                  askDelete(d.memo || t("core.journal.draft_untitled"), () =>
                    remove.mutate({ id: d.id }, { onSuccess: () => onGone(d.id), onError: failed }),
                  )
                }
              >
                {t("core.journal.draft_delete")}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {askDialog}
    </Panel>
  );
}
