import { useT } from "@sarbast/i18n";
import { Button } from "@sarbast/ui-kit";
import { MessageCircle, MessageSquare, Send } from "lucide-react";
import { shareLinks } from "./share";

const APPS = [
  { id: "whatsapp", icon: MessageCircle, label: "core.people.share.whatsapp" },
  { id: "telegram", icon: Send, label: "core.people.share.telegram" },
  { id: "sms", icon: MessageSquare, label: "core.people.share.sms" },
] as const;

/** Opens WhatsApp, Telegram or the SMS app with the text ready. */
export function ShareLinks({ phone, text }: { phone: string; text: string }) {
  const t = useT();
  const links = shareLinks(phone, text);
  return (
    <>
      {APPS.map((a) => (
        <Button
          key={a.id}
          variant="outline"
          className="h-11"
          nativeButton={false}
          render={
            <a href={links[a.id]} target="_blank" rel="noreferrer" data-testid={`share-${a.id}`}>
              <a.icon aria-hidden />
              {t(a.label)}
            </a>
          }
        />
      ))}
    </>
  );
}
