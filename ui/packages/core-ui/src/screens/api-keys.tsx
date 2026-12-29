import type { ApiKey } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  useToast,
} from "@sarbast/ui-kit";
import { type FormEvent, useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText, useStamp } from "../lib";
import { Panel } from "../ui";

const DAYS = [30, 90, 365] as const;

/** Keys that let another program use this company over `/api/v1`. */
export function ApiKeys() {
  const t = useT();
  const toast = useToast();
  const stamp = useStamp();
  const errorText = useErrorText();
  const me = useCoreQuery("core.session.me", {}).data;
  const keys = useCoreQuery("core.token.list", {});
  const create = useCoreMutation("core.token.create");
  const revoke = useCoreMutation("core.token.revoke");
  const [name, setName] = useState("");
  const [days, setDays] = useState<number>(90);
  const [readOnly, setReadOnly] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [asking, setAsking] = useState<ApiKey | null>(null);
  const failed = (error: unknown) => toast.add({ title: errorText(error), type: "error" });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void create.mutateAsync({ name: name.trim(), expires_in_days: days, read_only: readOnly }).then((r) => {
      setMade(r.token);
      setName("");
    }, failed);
  };
  const copy = () => {
    void navigator.clipboard
      ?.writeText(made ?? "")
      .then(() => toast.add({ title: t("core.access.keys.copied"), type: "success" }), failed);
  };

  return (
    <Panel title={t("core.access.keys.title")} testId="api-keys">
      <p className="text-small text-muted-foreground">{t("core.access.keys.lead")}</p>
      {keys.data?.length ? (
        <ul className="flex flex-col gap-2" data-testid="key-list">
          {keys.data.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{k.name}</span>
                <span className="text-small text-muted-foreground">
                  <bdi dir="ltr">{k.prefix}…</bdi> ·{" "}
                  {k.read_only ? t("core.access.keys.read_only") : t("core.access.keys.full")}
                </span>
                <span className="text-small text-muted-foreground">
                  {k.last_used_at
                    ? t("core.access.keys.last_used", { at: stamp(k.last_used_at) })
                    : t("core.access.keys.never_used")}
                  {k.expires_at ? ` · ${t("core.access.keys.expires", { at: stamp(k.expires_at) })}` : null}
                </span>
              </div>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setAsking(k)}>
                {t("core.access.keys.revoke")}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-small" data-testid="key-empty">
          {t("core.access.keys.empty")}
        </p>
      )}
      {made ? (
        <div className="flex max-w-md flex-col gap-2 rounded-lg border-2 border-primary p-3" role="status">
          <FormField label={t("core.access.keys.secret")} htmlFor="key-secret">
            <Input id="key-secret" dir="ltr" readOnly value={made} onFocus={(e) => e.target.select()} />
          </FormField>
          <p className="text-small">{t("core.access.keys.once")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={copy}>
              {t("core.access.keys.copy")}
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setMade(null)}>
              {t("core.access.keys.done")}
            </Button>
          </div>
        </div>
      ) : null}
      <form className="flex max-w-md flex-col gap-3" onSubmit={submit} data-testid="key-form">
        <FormField
          label={t("core.access.keys.name")}
          hint={t("core.access.keys.name_hint")}
          htmlFor="key-name"
          required
        >
          <Input id="key-name" required value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label={t("core.access.keys.lasts")} htmlFor="key-days">
          <NativeSelect id="key-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {t(`core.access.keys.days_${d}`)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {me?.can_read_only_key ? (
          <label className="flex min-h-11 items-center gap-2">
            <Checkbox checked={readOnly} onCheckedChange={(on) => setReadOnly(on === true)} />
            <span>{t("core.access.keys.make_read_only")}</span>
          </label>
        ) : null}
        <Button type="submit" className="min-h-11" disabled={create.isPending}>
          {t("core.access.keys.create")}
        </Button>
      </form>
      <Dialog open={asking !== null} onOpenChange={(open) => (open ? undefined : setAsking(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("core.access.keys.revoke_title")}</DialogTitle>
            <DialogDescription>{t("core.access.keys.revoke_body", { name: asking?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAsking(null)}>
              {t("core.access.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              data-testid="key-revoke-confirm"
              disabled={revoke.isPending}
              onClick={() => {
                if (!asking) return;
                void revoke.mutateAsync({ id: asking.id }).then(() => setAsking(null), failed);
              }}
            >
              {t("core.access.keys.revoke")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
