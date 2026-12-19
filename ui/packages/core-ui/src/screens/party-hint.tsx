import { intStr, type Money, type Party } from "@sarbast/client-core";
import { dirOf, useFormat, useLocale, useT } from "@sarbast/i18n";
import { useModules } from "@sarbast/sdk";
import { Amount, Button, Dialog, DialogContent, DialogHeader, DialogTitle, StatusChip } from "@sarbast/ui-kit";
import { MessageSquare, Pencil, Printer } from "lucide-react";
import { useState } from "react";
import { moneyTone, useCoreQuery, useMoney } from "../lib";
import { Group, KeyLabel, useFormKeys } from "./master-lists";
import { useProfileHint } from "./party-profile";

const digits = (s: string) => s.replace(/\D/g, "");

/** A balance as «amount + who owes whom»; a zero balance shows as settled. */
function BalanceLine({ label, money, testId }: { label: string; money: Money; testId?: string }) {
  const t = useT();
  const fmt = useFormat();
  const m = useMoney();
  const minor = BigInt(money.minor);
  const word = minor > 0n ? "owes_us" : minor < 0n ? "we_owe" : "settled";
  return (
    <div className="flex items-center justify-between gap-2" data-testid={testId}>
      <span className="text-small text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        <Amount
          value={m.amount({ unit: money.unit, minor: intStr(minor < 0n ? -minor : minor) })}
          unit={fmt.currency(money.unit)}
          tone={moneyTone(money)}
          className="font-semibold"
        />
        <StatusChip tone={minor > 0n ? "debit" : minor < 0n ? "credit" : "neutral"}>
          {t(`core.contact.filter.${word}`)}
        </StatusChip>
      </span>
    </div>
  );
}

/**
 * «مشخصات حساب» (TMOSHTARI_HINT): who the party is, where the account stands in every currency, the quick
 * actions (SMS, WhatsApp, Telegram, statement on F6, print) and the filled details in the order of the old form.
 * Gold lines come from the enabled modules (`partyHint`), so the general edition shows none.
 */
export function AccountHintDialog({
  party,
  onClose,
  onSms,
  onStatement,
  onEdit,
}: {
  party: Party;
  onClose: () => void;
  onSms: () => void;
  onStatement: () => void;
  onEdit: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const registry = useModules();
  const slots = registry.enabled.flatMap((m) => m.partyHint ?? []);
  const foreign = useCoreQuery("core.party.foreign_balances", {});
  const extra = useProfileHint(party);
  const [split, setSplit] = useState(false);
  const mine =
    (foreign.data ?? []).find((f) => f.party_id === party.id)?.balance.filter((b) => BigInt(b.minor) !== 0n) ?? [];
  const phone = digits(party.phone);
  const tg = party.profile?.telegram_id?.replace(/^@/, "") ?? "";
  const statement = () => {
    onClose();
    onStatement();
  };
  useFormKeys({ F6: statement });

  const details: { key: string; label: string; value: string; ltr?: boolean }[] = [
    { key: "city", label: t("core.contact.city"), value: party.city },
    { key: "phone", label: t("core.contact.phone"), value: party.phone, ltr: true },
    { key: "address", label: t("core.contact.address"), value: party.address },
    {
      key: "more_phones",
      label: t("core.contact.more_phones"),
      value: [party.phone2, party.phone3, party.phone4].filter(Boolean).join(" · "),
      ltr: true,
    },
    ...extra.map((x) => ({ key: x.key, label: x.label, value: x.value, ltr: x.ltr })),
  ].filter((x) => x.value);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        dir={dirOf(locale)}
        closeLabel={t("kit.close")}
        className="max-h-[90dvh] overflow-y-auto md:max-w-2xl"
        data-testid="account-hint"
      >
        <DialogHeader>
          <DialogTitle>{t("gold.ppeople.hint.title")}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Group title={party.name}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
              <span>
                <span className="text-muted-foreground">{t("core.contact.code")}: </span>
                <bdi dir="ltr">{party.code}</bdi>
              </span>
              {party.group ? (
                <span>
                  <span className="text-muted-foreground">{t("core.contact.group")}: </span>
                  {party.group}
                </span>
              ) : null}
            </div>
          </Group>
          <Group title={t("gold.ppeople.hint.balances")} testId="hint-balances">
            <BalanceLine label={t("gold.ppeople.hint.balance_money")} money={party.balance} testId="hint-money" />
            {mine.length > 0 ? (
              split ? (
                mine.map((b) => (
                  <BalanceLine
                    key={b.unit}
                    label={t("gold.ppeople.hint.balance_foreign")}
                    money={b}
                    testId="hint-foreign"
                  />
                ))
              ) : (
                <div className="flex items-center justify-between gap-2" data-testid="hint-foreign">
                  <span className="text-small text-muted-foreground">{t("gold.ppeople.hint.balance_foreign")}</span>
                  <span className="text-small tabular-nums">
                    {t("gold.ppeople.hint.currencies", { n: String(mine.length) })}
                  </span>
                </div>
              )
            ) : null}
            {slots.map((Slot, n) => (
              <Slot key={n} partyId={party.id} />
            ))}
          </Group>
          <div className="flex flex-wrap gap-2">
            {phone ? (
              <Button type="button" variant="outline" onClick={onSms} data-testid="hint-sms">
                <MessageSquare aria-hidden className="size-3.5" />
                {t("gold.ppeople.hint.sms_balance")}
              </Button>
            ) : null}
            {phone ? (
              <Button
                variant="outline"
                data-testid="hint-whatsapp"
                render={<a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer noopener" />}
              >
                {t("gold.ppeople.hint.whatsapp")}
              </Button>
            ) : null}
            {phone || tg ? (
              <Button
                variant="outline"
                data-testid="hint-telegram"
                render={
                  <a
                    href={tg ? `https://t.me/${tg}` : `https://t.me/+${phone}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  />
                }
              >
                {t("gold.ppeople.hint.telegram")}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={statement} data-testid="hint-statement">
              <KeyLabel text={t("gold.ppeople.hint.head")} keyName="F6" />
            </Button>
            <Button type="button" variant="outline" onClick={() => window.print()} data-testid="hint-print">
              <Printer aria-hidden className="size-3.5" />
              {t("gold.ppeople.hint.print")}
            </Button>
            <Button
              type="button"
              variant="outline"
              aria-pressed={split}
              disabled={mine.length === 0}
              onClick={() => setSplit((s) => !s)}
              data-testid="hint-split"
            >
              {t("gold.ppeople.hint.split")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onClose();
                onEdit();
              }}
              data-testid="hint-edit"
            >
              <Pencil aria-hidden className="size-3.5" />
              {t("core.contact.edit")}
            </Button>
          </div>
          <Group title={t("gold.ppeople.hint.details")} testId="hint-details">
            {details.length === 0 ? (
              <p className="text-small text-muted-foreground">{t("gold.ppeople.hint.no_details")}</p>
            ) : (
              <dl className="grid gap-x-6 gap-y-2 text-small md:grid-cols-2">
                {details.map((x) => (
                  <div key={x.key} className="flex flex-col gap-0.5" data-testid={`hint-${x.key}`}>
                    <dt className="text-muted-foreground">{x.label}</dt>
                    <dd className="break-words">{x.ltr ? <bdi dir="ltr">{x.value}</bdi> : x.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Group>
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onClose} data-testid="hint-exit">
              <KeyLabel text={t("gold.ppeople.hint.exit")} keyName="Esc" />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
