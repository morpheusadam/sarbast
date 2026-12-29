import { decSum, type JournalDraft } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  useToast,
} from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useMoney, iqdOf } from "../lib";
import { Panel } from "../ui";

/** What the entry moves: its debit side only, a foreign line at its base value. */
function draftAmount(d: JournalDraft) {
  return decSum(d.lines.map((l) => (l.debit_minor && l.debit_minor !== "0" ? (l.base_minor ?? l.debit_minor) : "0")));
}

/** Journal entries kept for later: nothing here is in the books until it is posted. */
export function JournalDrafts({
  current,
  dirty,
  onOpen,
  onGone,
}: {
  current: string | undefined;
  /** The form holds something that opening another draft would lose. */
  dirty: boolean;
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
  const failed = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const [asking, setAsking] = useState<{ what: "post" | "delete" | "open"; draft: JournalDraft } | null>(null);
  const postNow = (d: JournalDraft) =>
    post.mutate(
      { id: d.id },
      {
        onSuccess: (done) => {
          onGone(d.id);
          toast.add({ title: t("core.journal.posted_toast", { number: done.number }), type: "success" });
        },
        onError: failed,
      },
    );
  const answer = () => {
    if (!asking) return;
    const { what, draft } = asking;
    setAsking(null);
    if (what === "open") onOpen(draft);
    else if (what === "post") postNow(draft);
    else remove.mutate({ id: draft.id }, { onSuccess: () => onGone(draft.id), onError: failed });
  };
  const verb = { post: "core.journal.post", delete: "core.journal.draft_delete", open: "core.common.open" } as const;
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
            <span className="tabular-nums">{money.amount(iqdOf(draftAmount(d)))}</span>
            <span className="text-caption text-muted-foreground">{d.by}</span>
            <span className="flex flex-wrap gap-2">
              <Button
                variant={d.id === current ? "default" : "outline"}
                onClick={() => (dirty ? setAsking({ what: "open", draft: d }) : onOpen(d))}
              >
                {t("core.common.open")}
              </Button>
              <Button
                variant="outline"
                disabled={post.isPending}
                data-testid="journal-draft-post"
                onClick={() => setAsking({ what: "post", draft: d })}
              >
                {t("core.journal.post")}
              </Button>
              <Button
                variant="ghost"
                disabled={remove.isPending}
                data-testid="journal-draft-delete"
                onClick={() => setAsking({ what: "delete", draft: d })}
              >
                {t("core.journal.draft_delete")}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        {asking ? (
          <DialogContent data-testid="journal-draft-confirm">
            <DialogHeader>
              <DialogTitle>{t(`core.journal.confirm_${asking.what}`)}</DialogTitle>
              <DialogDescription>
                {asking.draft.memo || t("core.journal.draft_untitled")} · {fmt.date(asking.draft.date)}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAsking(null)}>
                {t("core.common.cancel")}
              </Button>
              <Button data-testid="journal-draft-yes" onClick={answer}>
                {t(verb[asking.what])}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </Panel>
  );
}
