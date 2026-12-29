import { Switch, useToast } from "@sarbast/ui-kit";
import { useT } from "@sarbast/i18n";

import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { useShop } from "../shop";

/** Stops text messages to one contact, also before the first one was ever written. */
export function SmsOptOut({ partyId }: { partyId: string }) {
  const shop = useShop();
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const state = useCoreQuery("core.sms.opt_state", { party_id: partyId }, shop);
  const stop = useCoreMutation("core.sms.opt_out");
  if (!shop || !state.data) return null;
  return (
    <label className="flex min-h-touch items-center justify-between gap-3">
      <span className="font-medium">{t("core.sms.shop.no_texts")}</span>
      <Switch
        checked={state.data.off}
        disabled={stop.isPending}
        onCheckedChange={(off) =>
          stop.mutate({ party_id: partyId, off }, { onError: (e) => toast.add({ title: errorText(e), type: "error" }) })
        }
        data-testid="contact-no-texts"
      />
    </label>
  );
}
