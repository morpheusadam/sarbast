import { isoDate, type NotebookEntry } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { smsHref } from "@sotun/kit";
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAskDelete } from "./ask-delete";
import { todayIso, useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, TextField } from "../ui";

/** The daily notebook (TD-095, TP-303): dated notes, each with an optional text message to a number. */
export function NotebookPanel() {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.notebook.list", {});
  const save = useCoreMutation("core.notebook.save");
  const remove = useCoreMutation("core.notebook.delete");
  const [ask, askDialog] = useAskDelete();
  const [editing, setEditing] = useState<NotebookEntry | null>(null);
  const [day, setDay] = useState<string>(todayIso());
  const [text, setText] = useState("");
  const [number, setNumber] = useState("");
  const [sms, setSms] = useState("");
  const reset = () => {
    setEditing(null);
    setDay(todayIso());
    setText("");
    setNumber("");
    setSms("");
  };
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const submit = () => {
    if (!text.trim() || !day) return;
    save.mutate(
      { id: editing?.id, day: isoDate(day), text: text.trim(), sms_number: number.trim(), sms_text: sms.trim() },
      { onSuccess: reset, onError: fail },
    );
  };
  const rows = list.data ?? [];
  return (
    <Panel testId="notebook">
      <h2 className="mb-2 font-medium">{t("core.notebook.title")}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        <TextField label={t("core.notebook.day")} value={day} onChange={setDay} type="date" />
        <TextField
          label={t("core.notebook.text")}
          value={text}
          onChange={setText}
          required
          example={t("core.example.note")}
        />
        <TextField
          label={t("core.notebook.number")}
          value={number}
          onChange={setNumber}
          dir="ltr"
          inputMode="tel"
          example={t("core.example.phone")}
        />
        <TextField label={t("core.notebook.sms")} value={sms} onChange={setSms} example={t("core.example.note")} />
      </div>
      <div className="mt-2 flex gap-2">
        <Button disabled={save.isPending || !text.trim()} onClick={submit}>
          {t(editing ? "core.common.save" : "core.notebook.add")}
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
              <span className="text-small text-muted-foreground">{fmt.date(x.day)}</span> {x.text}
              {x.sms_number && x.sms_text ? (
                <a href={smsHref(x.sms_number, x.sms_text)} className="ms-2 text-small text-brand-text hover:underline">
                  {t("core.notebook.send")}
                </a>
              ) : null}
            </span>
            <span className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.notebook.edit")}
                onClick={() => {
                  setEditing(x);
                  setDay(x.day);
                  setText(x.text);
                  setNumber(x.sms_number);
                  setSms(x.sms_text);
                }}
              >
                <Pencil aria-hidden />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t("core.notebook.remove")}
                disabled={remove.isPending}
                onClick={() => ask(x.text, () => remove.mutate({ id: x.id }, { onSuccess: reset, onError: fail }))}
              >
                <Trash2 aria-hidden />
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {!list.isPending && rows.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("core.notebook.empty")}</p>
      ) : null}
      {askDialog}
    </Panel>
  );
}
