/** The shop edition asks before anything is deleted; the other editions delete as they always did. */
import { useT } from "@sarbast/i18n";
import { useState } from "react";
import { useShop } from "../shop";
import { FormDialog } from "../ui";

export function useAskDelete() {
  const t = useT();
  const shop = useShop();
  const [asked, setAsked] = useState<{ name: string; run: () => void } | null>(null);
  const ask = (name: string, run: () => void) => (shop ? setAsked({ name, run }) : run());
  const dialog = asked ? (
    <FormDialog
      open
      onOpenChange={(open) => !open && setAsked(null)}
      title={t("core.sms.delete.title")}
      description={t("core.sms.delete.hint", { name: asked.name })}
      submitLabel={t("core.sms.delete.yes")}
      onSubmit={() => {
        asked.run();
        setAsked(null);
      }}
      testId="ask-delete"
    >
      {null}
    </FormDialog>
  ) : null;
  return [ask, dialog] as const;
}
