import type { ListItem } from "@sarbast/client-core";
import { dirOf, useLocale, useT } from "@sarbast/i18n";
import { Button, cn, Dialog, DialogContent, DialogHeader, DialogTitle, QueryState, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { SelectField, TextField } from "../ui";
import { useAskDelete } from "./ask-delete";
import { Group, KeyLabel, useFormKeys } from "./master-lists";

/** One phone book row: the list item name is the person, the rest is kept as JSON in the note. */
export interface PhoneEntry {
  name: string;
  tel: string;
  mobile: string;
  fax: string;
  email: string;
  group: string;
  address: string;
}

/** Longest value of each field, so the JSON note always fits the 300 characters of a list item. */
export const PHONE_LIMITS = { tel: 16, mobile: 16, fax: 16, email: 50, group: 20, address: 90 } as const;
const BLANK: PhoneEntry = { name: "", tel: "", mobile: "", fax: "", email: "", group: "-", address: "" };

export function encodePhone(e: PhoneEntry): string {
  const cut = (s: string, n: number) => s.trim().slice(0, n);
  return JSON.stringify({
    t: cut(e.tel, PHONE_LIMITS.tel),
    m: cut(e.mobile, PHONE_LIMITS.mobile),
    f: cut(e.fax, PHONE_LIMITS.fax),
    e: cut(e.email, PHONE_LIMITS.email),
    g: cut(e.group, PHONE_LIMITS.group),
    a: cut(e.address, PHONE_LIMITS.address),
  });
}

export function decodePhone(item: Pick<ListItem, "name" | "note">): PhoneEntry {
  let o: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(item.note || "{}");
    if (parsed && typeof parsed === "object") o = parsed as Record<string, unknown>;
  } catch {
    o = {};
  }
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
  return {
    name: item.name,
    tel: s("t"),
    mobile: s("m"),
    fax: s("f"),
    email: s("e"),
    group: s("g") || "-",
    address: s("a"),
  };
}

const FIELDS = ["name", "tel", "mobile", "fax", "email", "group", "address"] as const;
type Field = (typeof FIELDS)[number];
const LTR: readonly Field[] = ["tel", "mobile", "fax", "email"];

/** «دفترچه تلفن» (TPHONEBOOK): add a person, search the list, pick a row to edit it, delete the picked row. */
export function PhonebookDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const errorText = useErrorText();
  const all = useCoreQuery("core.list.list", {});
  const save = useCoreMutation("core.list.save");
  const remove = useCoreMutation("core.list.delete");
  const [askDelete, askDialog] = useAskDelete();
  const items = (all.data ?? []).filter((x) => x.kind === "phonebook");
  const entries = items.map((i) => ({ id: i.id, ...decodePhone(i) }));
  const [form, setForm] = useState<PhoneEntry>(BLANK);
  const [selected, setSelected] = useState("");
  const [tried, setTried] = useState(false);
  const [field, setField] = useState<Field>("name");
  const [query, setQuery] = useState("");
  const set = (p: Partial<PhoneEntry>) => setForm((f) => ({ ...f, ...p }));
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const groups = [...new Set(entries.map((e) => e.group).filter((g) => g && g !== "-"))].sort();

  const submit = () => {
    setTried(true);
    const name = form.name.trim().slice(0, 100);
    if (!name) return;
    const same = selected || items.find((i) => i.name.toLowerCase() === name.toLowerCase())?.id;
    save.mutate(
      { ...(same ? { id: same } : {}), kind: "phonebook", name, note: encodePhone(form) },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.ppeople.master.saved"), type: "success" });
          setForm(BLANK);
          setSelected("");
          setTried(false);
        },
        onError: fail,
      },
    );
  };
  const del = () => {
    const row = entries.find((e) => e.id === selected);
    if (!row) return;
    askDelete(row.name, () =>
      remove.mutate(
        { id: row.id },
        {
          onSuccess: () => {
            toast.add({ title: t("gold.ppeople.master.deleted"), type: "success" });
            setForm(BLANK);
            setSelected("");
          },
          onError: fail,
        },
      ),
    );
  };
  useFormKeys({ F6: submit });

  const q = query.trim().toLowerCase();
  const shown = q ? entries.filter((e) => e[field].toLowerCase().includes(q)) : entries;
  const label = (f: Field) => t(`gold.ppeople.phonebook.${f}`);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-3xl"
        data-testid="phonebook"
      >
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("gold.ppeople.phonebook.title")}</DialogTitle>
          </DialogHeader>
          <Group title={t("gold.ppeople.phonebook.add")}>
            <div className="grid gap-3 md:grid-cols-3">
              {FIELDS.map((f) => (
                <TextField
                  key={f}
                  label={label(f)}
                  value={form[f]}
                  onChange={(v) => set({ [f]: v } as Partial<PhoneEntry>)}
                  dir={LTR.includes(f) ? "ltr" : undefined}
                  inputMode={f === "tel" || f === "mobile" || f === "fax" ? "tel" : undefined}
                  suggestions={f === "group" ? groups : undefined}
                  autoFocus={f === "name"}
                  error={f === "name" && tried && !form.name.trim() ? t("core.validation.required") : null}
                  className={f === "address" ? "md:col-span-2" : undefined}
                  testId={`phonebook-${f}`}
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              {selected ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setForm(BLANK);
                    setSelected("");
                  }}
                >
                  {t("core.common.cancel")}
                </Button>
              ) : null}
              <Button type="submit" disabled={save.isPending} data-testid="phonebook-save">
                <KeyLabel text={t("gold.ppeople.master.save")} keyName="F6" />
              </Button>
            </div>
          </Group>
          <Group title={t("gold.ppeople.phonebook.list")}>
            <div className="flex flex-wrap items-end gap-2">
              <SelectField
                label={t("gold.ppeople.phonebook.search_in")}
                value={field}
                onChange={(v) => setField(v as Field)}
                options={FIELDS.map((f) => ({ value: f, label: label(f) }))}
                className="w-40"
                testId="phonebook-search-field"
              />
              <TextField
                label={t("gold.ppeople.phonebook.search")}
                type="search"
                value={query}
                onChange={setQuery}
                className="min-w-48 flex-1"
                testId="phonebook-search"
              />
            </div>
            <QueryState pending={all.isPending} error={all.error ? errorText(all.error) : null} rows={3}>
              {shown.length === 0 ? (
                <p className="text-small text-muted-foreground">{t("gold.ppeople.master.empty")}</p>
              ) : (
                <div className="max-h-56 overflow-auto rounded-lg border">
                  <table className="w-full text-small" data-testid="phonebook-table">
                    <thead className="sticky top-0 bg-muted text-start text-muted-foreground">
                      <tr>
                        {FIELDS.map((f) => (
                          <th key={f} className="px-2 py-1 text-start font-medium">
                            {label(f)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((e) => (
                        <tr
                          key={e.id}
                          aria-selected={selected === e.id}
                          data-testid="phonebook-row"
                          tabIndex={0}
                          onClick={() => {
                            setSelected(e.id);
                            setForm({ ...e });
                          }}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter") {
                              setSelected(e.id);
                              setForm({ ...e });
                            }
                          }}
                          className={cn(
                            "cursor-pointer border-t hover:bg-muted",
                            selected === e.id && "bg-muted font-medium",
                          )}
                        >
                          {FIELDS.map((f) => (
                            <td key={f} className="px-2 py-1">
                              {LTR.includes(f) && e[f] ? <bdi dir="ltr">{e[f]}</bdi> : e[f]}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </QueryState>
          </Group>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Group title={t("gold.ppeople.phonebook.tools")} className="flex-row items-center">
              <Button
                type="button"
                variant="outline"
                disabled={!selected || remove.isPending}
                onClick={del}
                data-testid="phonebook-delete"
              >
                {t("gold.ppeople.phonebook.delete_selected")}
              </Button>
            </Group>
            <Button type="button" variant="outline" onClick={onClose} data-testid="phonebook-exit">
              <KeyLabel text={t("gold.ppeople.master.exit")} keyName="Esc" />
            </Button>
          </div>
        </form>
      </DialogContent>
      {askDialog}
    </Dialog>
  );
}
