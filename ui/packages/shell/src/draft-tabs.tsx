import { type MessageKey, useT } from "@sarbast/i18n";
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sarbast/ui-kit";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState } from "react";
import { type DraftTab, useDrafts } from "./drafts";

/** Desktop strip of open documents; `*` marks unsaved input, Alt+1..8 switches. */
export function DraftTabs() {
  const t = useT();
  const navigate = useNavigate();
  const current = useRouterState({ select: (s) => s.location.pathname });
  const tabs = useDrafts((s) => s.tabs);
  const close = useDrafts((s) => s.close);
  const [asking, setAsking] = useState<DraftTab | null>(null);
  if (tabs.length === 0) return null;

  const titleOf = (tab: DraftTab) => [t(tab.titleKey as MessageKey), tab.label].filter(Boolean).join(" ");
  const drop = (tab: DraftTab) => {
    setAsking(null);
    const next = tabs.find((other) => other.path !== tab.path);
    close(tab.path);
    if (tab.path === current) void navigate({ href: next?.path ?? "/" });
  };
  const requestClose = (tab: DraftTab) => (tab.dirty ? setAsking(tab) : drop(tab));

  return (
    <>
      <nav
        aria-label={t("shell.tabs.label")}
        className="flex shrink-0 gap-1 overflow-x-auto border-b bg-card px-2 py-1"
        data-testid="draft-tabs"
      >
        {tabs.map((tab, index) => (
          <span
            key={tab.path}
            className={cn(
              "relative flex max-w-56 shrink-0 items-center rounded-md border text-small",
              tab.path === current ? "bg-accent font-semibold" : "text-muted-foreground",
            )}
            data-hint={`Alt ${index + 1}`}
          >
            <Link
              to={tab.path}
              aria-current={tab.path === current ? "page" : undefined}
              className="min-w-0 truncate rounded-md py-1 ps-2.5 pe-1 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {titleOf(tab)}
              {tab.dirty ? " *" : ""}
            </Link>
            <button
              type="button"
              onClick={() => requestClose(tab)}
              aria-label={t("shell.tabs.close", { title: titleOf(tab) })}
              className="me-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <X aria-hidden className="size-3" />
            </button>
          </span>
        ))}
      </nav>
      <Dialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <DialogContent closeLabel={t("kit.close")}>
          <DialogHeader>
            <DialogTitle>{t("shell.tabs.discard_title")}</DialogTitle>
            <DialogDescription>
              {t("shell.tabs.discard_body", { title: asking ? titleOf(asking) : "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(null)}>
              {t("shell.tabs.keep")}
            </Button>
            <Button variant="destructive" onClick={() => (asking ? drop(asking) : undefined)}>
              {t("shell.tabs.discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
