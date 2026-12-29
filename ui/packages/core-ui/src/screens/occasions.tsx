import { isoDate, type Occasion } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAskDelete } from "./ask-delete";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, TextField } from "../ui";

/** The occasions list (TP-295): named days, optionally repeating every year. */
export function OccasionsPanel() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.occasion.list", {});
  const save = useCoreMutation("core.occasion.save");
  const remove = useCoreMutation("core.occasion.delete");
  const [ask, askDialog] = useAskDelete();
  const [editing, setEditing] = useState<Occasion | null>(null);
  const [name, setName] = useState("");
  const [day, setDay] = useState<string>(todayIso());
  const [yearly, setYearly] = useState(false);
  const reset = () => {
    setEditing(null);
    setName("");
    setDay(todayIso());
    setYearly(false);
  };
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const submit = () => {
    if (!name.trim() || !day) return;
    save.mutate({ id: editing?.id, name: name.trim(), day: isoDate(day), yearly }, { onSuccess: reset, onError: fail });
  };
  const rows = list.data ?? [];
  return (
    <Panel testId="occasions">
      <h2 className="mb-2 font-medium">{t("core.occasion.title")}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <TextField
          label={t("core.occasion.name")}
          value={name}
          onChange={setName}
          required
          autoFocus
          example={t("core.example.occasion")}
        />
        <TextField label={t("core.occasion.day")} value={day} onChange={setDay} type="date" />
      </div>
      <label className="mt-2 flex items-center gap-2 text-small">
        <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} />
        {t("core.occasion.yearly")}
      </label>
      <div className="mt-2 flex gap-2">
        <Button disabled={save.isPending || !name.trim()} onClick={submit}>
          {t(editing ? "core.common.save" : "core.occasion.add")}
        </Button>
        {editing ? (
          <Button variant="outline" onClick={reset}>
            {t("core.common.cancel")}
          </Button>
        ) : null}
      </div>
      <ul className="mt-3 divide-y divide-border">
        {rows.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              <span className="text-small text-muted-foreground">{fmt.date(x.day)}</span> {x.name}
              {x.yearly ? (
                <span className="ms-2 text-small text-muted-foreground">{t("core.occasion.yearly_tag")}</span>
              ) : null}
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.occasion.edit")}
                onClick={() => {
                  setEditing(x);
                  setName(x.name);
                  setDay(x.day);
                  setYearly(x.yearly);
                }}
              >
                <Pencil aria-hidden />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.occasion.remove")}
                disabled={remove.isPending}
                onClick={() => ask(x.name, () => remove.mutate({ id: x.id }, { onSuccess: reset, onError: fail }))}
              >
                <Trash2 aria-hidden />
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {!list.isPending && rows.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("core.occasion.empty")}</p>
      ) : null}
      {askDialog}
    </Panel>
  );
}
