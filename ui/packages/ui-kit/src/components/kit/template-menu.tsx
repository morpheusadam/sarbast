import { BookmarkPlus, Repeat, Trash2 } from "lucide-react";
import { useState } from "react";
import { type FormTemplate, isDue } from "../../lib/form-templates";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

export interface TemplateMenuLabels {
  trigger: string;
  save: string;
  namePlaceholder: string;
  everyDays: string;
  empty: string;
  due: string;
  remove: string;
}

/** «Templates» popover: apply a saved entry, delete it, or save the current one (optionally recurring). */
export function TemplateMenu<P>({
  labels,
  templates,
  today,
  canSave,
  onApply,
  onSave,
  onRemove,
  testId = "template-menu",
}: {
  labels: TemplateMenuLabels;
  templates: FormTemplate<P>[];
  today: string;
  canSave: boolean;
  onApply: (template: FormTemplate<P>) => void;
  onSave: (name: string, everyDays: number | undefined) => void;
  onRemove: (id: string) => void;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [every, setEvery] = useState("");
  const due = templates.filter((tpl) => isDue(tpl, today)).length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" data-testid={testId} />}>
        <Repeat aria-hidden />
        {labels.trigger}
        {due > 0 ? <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs">{due}</span> : null}
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-3">
        {templates.length === 0 ? (
          <p className="text-muted-foreground text-sm">{labels.empty}</p>
        ) : (
          <ul className="space-y-1" data-testid={`${testId}-list`}>
            {templates.map((tpl) => (
              <li key={tpl.id} className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-w-0 flex-1 justify-start"
                  data-testid={`${testId}-apply`}
                  onClick={() => {
                    onApply(tpl);
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{tpl.name}</span>
                  {isDue(tpl, today) ? <span className="text-primary text-xs">{labels.due}</span> : null}
                </Button>
                <Button size="icon" variant="ghost" aria-label={labels.remove} onClick={() => onRemove(tpl.id)}>
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {canSave ? (
          <div className="flex items-end gap-2 border-t pt-3">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={labels.namePlaceholder}
              data-testid={`${testId}-name`}
            />
            <Input
              value={every}
              onChange={(e) => setEvery(e.target.value.replace(/\D/g, ""))}
              placeholder={labels.everyDays}
              inputMode="numeric"
              className="w-24"
              aria-label={labels.everyDays}
            />
            <Button
              size="icon"
              aria-label={labels.save}
              disabled={!name.trim()}
              data-testid={`${testId}-save`}
              onClick={() => {
                onSave(name, every ? Number(every) : undefined);
                setName("");
                setEvery("");
              }}
            >
              <BookmarkPlus aria-hidden />
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
