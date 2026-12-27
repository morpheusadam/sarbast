import { type AttachmentLink, CapabilityError, capCall, useCoreClient } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, Input, QueryState, useToast } from "@sarbast/ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Eye, EyeOff, FileText, Lock, Paperclip, RefreshCw, ScanText, X } from "lucide-react";
import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { AttachmentFileError, isAcceptable, prepareFile } from "./compress";
import type { SlipApply } from "../slip/apply";
import { SlipReview } from "../slip/slip-review";
import { createUploadQueue, defaultStore, type QueuedUpload, type UploadQueue } from "./queue";

let shared: UploadQueue | null = null;

/** One queue for the whole app, so a file queued on one screen is still sent after the user moves on. */
function sharedQueue(): UploadQueue {
  shared ??= createUploadQueue(
    defaultStore(),
    async () => {
      throw new Error("no sender yet");
    },
    (e) => (e instanceof CapabilityError ? (e.envelope.retryable ? "retry" : "refuse") : "retry"),
  );
  return shared;
}

const sizeText = (t: ReturnType<typeof useT>, bytes: number) =>
  bytes >= 1024 * 1024
    ? t("core.attachment.size_mb", { n: String(Math.round(bytes / 104857.6) / 10) })
    : t("core.attachment.size_kb", { n: String(Math.max(1, Math.round(bytes / 1024))) });

/**
 * Photos and files attached to one record (a slip, a receipt, an ID). Take a photo on a phone, or drop / paste / pick on
 * a desktop; click a thumbnail to read it in the side viewer. Files are never deleted: they can be hidden with a reason or
 * replaced, and the old one stays in the trail. Without a connection a file waits on this device and uploads later.
 */
export function AttachmentsPanel({
  ownerKind,
  ownerId,
  closedPeriod = false,
  onSlipApply,
}: {
  ownerKind: string;
  ownerId: string;
  /** The record sits in a closed period: attaching is still allowed but flagged. */
  closedPeriod?: boolean;
  /** When given, an attached slip image can be read and its checked fields handed to the payment form. */
  onSlipApply?: (slip: SlipApply) => void;
}) {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [showHidden, setShowHidden] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [hiding, setHiding] = useState(false);
  const [slipFor, setSlipFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState<QueuedUpload[]>([]);
  const [dragging, setDragging] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const shoot = useRef<HTMLInputElement>(null);
  const swap = useRef<HTMLInputElement>(null);
  const queue = sharedQueue();

  const list = useCoreQuery("core.attachment.list", {
    owner_kind: ownerKind,
    owner_id: ownerId,
    include_hidden: showHidden,
  });
  const links = list.data?.links ?? [];
  const live = links.filter((l) => !l.hidden).length;
  const max = list.data?.max_per_owner ?? 10;
  const open = links.find((l) => l.id === openId) ?? null;
  const bytes = useCoreQuery("core.attachment.get", { link_id: openId ?? "" }, open !== null && !open.locked);
  const hide = useCoreMutation("core.attachment.hide");
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["cap"] });

  // The sender lives with the latest mounted panel; the queue itself outlives it.
  useEffect(() => {
    queue.setSend(async (input, key) => {
      const r = await capCall(client, "core.attachment.add", input, { idempotencyKey: key });
      if (r.duplicate) toast.add({ title: t("core.attachment.duplicate"), type: "success" });
      else {
        toast.add({ title: t("core.attachment.added"), type: "success" });
        if (r.also_on.length > 0)
          toast.add({ title: t("core.attachment.also_on", { n: String(r.also_on.length) }), type: "success" });
      }
      void refresh();
      return r;
    });
    const sync = () => void queue.list().then(setWaiting);
    sync();
    const off = queue.subscribe(sync);
    const online = () => void queue.flush();
    window.addEventListener("online", online);
    void queue.flush();
    return () => {
      off();
      window.removeEventListener("online", online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the sender only needs the client and the language
  }, [client, t]);

  const mine = waiting.filter((w) => w.input.owner_kind === ownerKind && w.input.owner_id === ownerId);

  const add = async (files: File[]) => {
    const wanted = files.filter(isAcceptable);
    if (wanted.length < files.length) fail(new CapabilityError(refusal("attachment.type_not_allowed")));
    setBusy(true);
    try {
      for (const file of wanted) {
        try {
          const p = await prepareFile(file);
          const out = await queue.enqueue({
            owner_kind: ownerKind,
            owner_id: ownerId,
            name: p.name,
            content_type: p.content_type,
            data_base64: p.data_base64,
            thumb_base64: p.thumb_base64,
            width: p.width,
            height: p.height,
            // advisory only: the server computes this itself from the record's date
            closed_period: closedPeriod || undefined,
          });
          if (out.state === "queued") toast.add({ title: t("core.attachment.queued"), type: "success" });
          if (out.state === "refused") fail(out.error);
        } catch (e) {
          if (e instanceof AttachmentFileError) fail(new CapabilityError(refusal(`attachment.${e.code}`)));
          else fail(e);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const replace = async (file: File) => {
    if (!open) return;
    setBusy(true);
    try {
      const p = await prepareFile(file);
      const r = await capCall(client, "core.attachment.supersede", {
        link_id: open.id,
        name: p.name,
        content_type: p.content_type,
        data_base64: p.data_base64,
        thumb_base64: p.thumb_base64,
      });
      toast.add({ title: t("core.attachment.added"), type: "success" });
      setOpenId(r.link.id);
      void refresh();
    } catch (e) {
      fail(e instanceof AttachmentFileError ? new CapabilityError(refusal(`attachment.${e.code}`)) : e);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void add([...e.dataTransfer.files]);
  };
  const onPaste = (e: ClipboardEvent) => {
    const files = [...e.clipboardData.files];
    if (files.length > 0) {
      e.preventDefault();
      void add(files);
    }
  };
  const full = live >= max;

  return (
    <section
      className={`rounded-lg border p-3 ${dragging ? "border-brand bg-brand/5" : "border-border"}`}
      aria-label={t("core.attachment.title")}
      data-testid="attachments-panel"
      tabIndex={0}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1 text-body font-semibold">
          <Paperclip className="size-4" aria-hidden />
          {t("core.attachment.title")}
          <span className="text-caption font-normal text-muted-foreground" data-testid="attachment-count">
            {t("core.attachment.count", { n: String(live), max: String(max) })}
          </span>
        </h3>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={full || busy}
            onClick={() => pick.current?.click()}
            data-testid="attachment-add"
          >
            <Paperclip aria-hidden />
            {t("core.attachment.add")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={full || busy}
            onClick={() => shoot.current?.click()}
            data-testid="attachment-camera"
          >
            <Camera aria-hidden />
            {t("core.attachment.camera")}
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant={showHidden ? "secondary" : "ghost"}
            aria-pressed={showHidden}
            aria-label={t("core.attachment.show_hidden")}
            title={t("core.attachment.show_hidden")}
            onClick={() => setShowHidden((v) => !v)}
            data-testid="attachment-show-hidden"
          >
            {showHidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
          </Button>
        </div>
        <Input
          ref={pick}
          type="file"
          multiple
          hidden
          accept="image/*,application/pdf"
          data-testid="attachment-add-input"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <Input
          ref={shoot}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          data-testid="attachment-camera-input"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </header>

      <QueryState pending={list.isPending} error={list.error ? errorText(list.error) : null}>
        {links.length === 0 ? (
          <p className="mt-2 text-caption text-muted-foreground" data-testid="attachment-empty">
            {t("core.attachment.empty")}. {t("core.attachment.drop")}
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {links.map((l, i) => (
              <li key={l.id}>
                <Thumb
                  link={l}
                  active={l.id === openId}
                  onOpen={() => {
                    setOpenId(l.id === openId ? null : l.id);
                    setHiding(false);
                  }}
                  index={i}
                />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {full ? (
        <p className="mt-1 text-caption text-muted-foreground">{t("core.attachment.limit", { max: String(max) })}</p>
      ) : null}
      <p className="mt-1 text-caption text-muted-foreground">
        {t("core.attachment.hint_types", { mb: String(list.data?.max_mb ?? 10) })}
      </p>

      {mine.length > 0 ? (
        <ul className="mt-2 space-y-1" data-testid="attachment-pending">
          {mine.map((w) => (
            <li key={w.id} className="flex items-center gap-2 text-caption">
              <span className="truncate">{w.input.name}</span>
              <span className="text-muted-foreground">
                {w.error ? errorText(new CapabilityError(refusal(w.error))) : t("core.attachment.pending", { n: "1" })}
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={() => void queue.retry(w.id)}>
                <RefreshCw aria-hidden />
                {t("core.attachment.retry")}
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void queue.discard(w.id)}>
                {t("core.attachment.discard")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <aside
          className="mt-3 rounded-md border border-border bg-muted/30 p-3"
          aria-label={t("core.attachment.viewer_label")}
          data-testid="attachment-viewer"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-body font-medium" dir="auto">
                {open.name}
              </p>
              <p className="text-caption text-muted-foreground">
                {t(`core.attachment.role.${open.role}`)} · {sizeText(t, open.size)}
                {open.closed_period ? ` · ${t("core.attachment.closed_period")}` : ""}
              </p>
              {open.hidden ? (
                <p className="text-caption text-warning-text" data-testid="attachment-hidden-note">
                  {open.superseded_by ? t("core.attachment.replaced") : t("core.attachment.hidden")}
                  {open.hidden_reason ? `: ${open.hidden_reason}` : ""}
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("core.attachment.close")}
              onClick={() => setOpenId(null)}
            >
              <X aria-hidden />
            </Button>
          </div>
          <div className="mt-2 flex max-h-96 justify-center overflow-auto rounded bg-background p-1">
            {open.locked ? (
              <p className="flex items-center gap-1 p-6 text-caption text-muted-foreground">
                <Lock className="size-4" aria-hidden />
                {t("core.attachment.locked")}
              </p>
            ) : (
              <QueryState pending={bytes.isPending} error={bytes.error ? errorText(bytes.error) : null}>
                {bytes.data?.mime === "application/pdf" ? (
                  <a
                    className="p-6 text-brand-text underline"
                    href={bytes.data.data_url}
                    download={open.name}
                    data-testid="attachment-open-pdf"
                  >
                    <FileText className="me-1 inline size-4" aria-hidden />
                    {t("core.attachment.open")}
                  </a>
                ) : bytes.data ? (
                  <img
                    src={bytes.data.data_url}
                    alt={open.name}
                    className="max-h-96 max-w-full object-contain"
                    data-testid="attachment-image"
                  />
                ) : null}
              </QueryState>
            )}
          </div>
          {!open.hidden && !open.locked ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {onSlipApply && bytes.data && bytes.data.mime !== "application/pdf" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setSlipFor(open.id)}
                  data-testid="attachment-read-slip"
                >
                  <ScanText aria-hidden />
                  {t("core.slip.read")}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => swap.current?.click()}
                data-testid="attachment-replace"
              >
                <RefreshCw aria-hidden />
                {t("core.attachment.replace")}
              </Button>
              <Input
                ref={swap}
                type="file"
                hidden
                accept="image/*,application/pdf"
                data-testid="attachment-replace-input"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void replace(f);
                }}
              />
              {hiding ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t("core.attachment.hide_reason")}
                    aria-label={t("core.attachment.hide_reason")}
                    maxLength={200}
                    data-testid="attachment-hide-reason"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={reason.trim() === "" || hide.isPending}
                    onClick={() =>
                      hide.mutate(
                        { link_id: open.id, reason },
                        {
                          onError: fail,
                          onSuccess: () => {
                            toast.add({ title: t("core.attachment.hidden_done"), type: "success" });
                            setHiding(false);
                            setReason("");
                            setOpenId(null);
                          },
                        },
                      )
                    }
                    data-testid="attachment-hide-confirm"
                  >
                    {t("core.attachment.hide_confirm")}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setHiding(true)}
                  disabled={
                    (open.closed_period || list.data?.closed_period === true) && list.data?.can_hide_closed === false
                  }
                  title={
                    (open.closed_period || list.data?.closed_period === true) && list.data?.can_hide_closed === false
                      ? t("core.attachment.closed_manager_only")
                      : undefined
                  }
                  data-testid="attachment-hide"
                >
                  <EyeOff aria-hidden />
                  {t("core.attachment.hide")}
                </Button>
              )}
            </div>
          ) : null}
          {onSlipApply && slipFor === open.id && bytes.data && bytes.data.mime !== "application/pdf" ? (
            <div className="mt-2">
              <SlipReview
                key={open.id}
                image={bytes.data.data_url}
                onClose={() => setSlipFor(null)}
                onApply={(slip) => {
                  setSlipFor(null);
                  onSlipApply(slip);
                }}
              />
            </div>
          ) : null}
        </aside>
      ) : null}
    </section>
  );
}

function Thumb({
  link,
  active,
  onOpen,
  index,
}: {
  link: AttachmentLink;
  active: boolean;
  onOpen: () => void;
  index: number;
}) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={`${t("core.attachment.view")}: ${link.name}`}
      title={link.name}
      data-testid={`attachment-thumb-${index}`}
      className={`flex size-16 items-center justify-center overflow-hidden rounded-md border bg-muted ${active ? "border-brand ring-2 ring-brand" : "border-border"} ${link.hidden ? "opacity-50" : ""}`}
    >
      {link.locked ? (
        <Lock className="size-5" aria-hidden />
      ) : link.thumb ? (
        <img src={link.thumb} alt="" className="size-full object-cover" />
      ) : (
        <FileText className="size-5" aria-hidden />
      )}
    </button>
  );
}

/** A local refusal shaped like a server one, so the same error text applies. */
function refusal(code: string) {
  return { code, kind: "validation" as const, params: {}, issues: [], retryable: false, correlation_id: "local" };
}
