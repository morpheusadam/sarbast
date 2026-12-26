import { useT } from "@sarbast/i18n";
import { Dialog, DialogContent, DialogTitle } from "@sarbast/ui-kit";
import { ContactDialog } from "./contacts";
import { ItemPanel } from "./item-panel";
import { JournalScreen } from "./journal";
import { SettlePanel } from "./settle";

/** Palette quick entries: the real screen forms, opened in place. Close (Esc or cancel) hands control back to the palette. */
type Props = { onClose: () => void };

export const QuickReceipt = ({ onClose }: Props) => <SettlePanel prefill={{ kind: "receipt" }} onClose={onClose} />;
export const QuickPayment = ({ onClose }: Props) => <SettlePanel prefill={{ kind: "payment" }} onClose={onClose} />;
export const QuickContact = ({ onClose }: Props) => <ContactDialog onClose={onClose} />;
export const QuickItem = ({ onClose }: Props) => <ItemPanel onClose={onClose} />;

export function QuickJournal({ onClose }: Props) {
  const t = useT();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        closeLabel={t("kit.close")}
        className="max-h-[92vh] overflow-y-auto md:max-w-6xl"
        data-testid="quick-journal"
      >
        <DialogTitle className="sr-only">{t("core.journal.title")}</DialogTitle>
        <JournalScreen onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}
