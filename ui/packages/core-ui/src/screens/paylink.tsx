import type { IsoDate, PayKind, PayTxn } from "@sarbast/client-core";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, Screen, SelectField, TextField } from "../ui";

const today = () => new Date().toISOString().slice(0, 10) as IsoDate;

/** Provider setup, start-a-payment and the tracking list of one kind (TP-021, TP-023, TP-067). */
function PaylinkScreen({ kind }: { kind: PayKind }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const providers = useCoreQuery("core.paylink.providers", { kind });
  const txns = useCoreQuery("core.paylink.list", { kind });
  const accounts = useCoreQuery("core.money.accounts", {});
  const parties = useCoreQuery("core.party.list", { all: true });
  const saveProvider = useCoreMutation("core.paylink.provider_save");
  const start = useCoreMutation("core.paylink.start");
  const settle = useCoreMutation("core.paylink.settle");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [adapter, setAdapter] = useState("manual");
  const [account, setAccount] = useState("");
  const [device, setDevice] = useState("");
  const [provider, setProvider] = useState("");
  const [party, setParty] = useState("");
  const [amount, setAmount] = useState("");
  const [tracking, setTracking] = useState("");
  const [slip, setSlip] = useState("");
  const onError = (e: unknown) => toast.add({ title: errorText(e), type: "error" });
  const names = {
    manual: t("core.paylink.adapter_manual"),
    mock: t("core.paylink.adapter_mock"),
    pos_generic: t("core.paylink.adapter_pos_generic"),
    snappay: t("core.paylink.adapter_snappay"),
    digipay: t("core.paylink.adapter_digipay"),
    tara: t("core.paylink.adapter_tara"),
  } as const;
  const ids = (
    kind === "pos" ? ["manual", "mock", "pos_generic"] : ["manual", "mock", "snappay", "digipay", "tara"]
  ) as (keyof typeof names)[];
  const adapters = ids.map((a) => ({ value: a, label: names[a] }));
  const pending = (txns.data ?? []).filter((x: PayTxn) => x.state === "pending");
  return (
    <Screen
      title={t(kind === "pos" ? "core.paylink.pos_title" : "core.paylink.credit_title")}
      description={t("core.paylink.hint")}
      testId={`paylink-${kind}`}
    >
      <Panel title={t("core.paylink.providers")}>
        <div className="grid gap-2 sm:grid-cols-2">
          <TextField label={t("core.paylink.code")} value={code} onChange={setCode} dir="ltr" testId="paylink-code" />
          <TextField label={t("core.paylink.label")} value={label} onChange={setLabel} testId="paylink-label" />
          <SelectField
            label={t("core.paylink.adapter")}
            value={adapter}
            onChange={setAdapter}
            options={adapters}
            testId="paylink-adapter"
          />
          <SelectField
            label={t("core.paylink.account")}
            value={account}
            onChange={setAccount}
            options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
            placeholder={t("core.paylink.pick")}
            testId="paylink-account"
          />
          {kind === "pos" ? (
            <TextField label={t("core.paylink.device")} value={device} onChange={setDevice} dir="ltr" />
          ) : null}
        </div>
        <div className="mt-2">
          <Button
            data-testid="paylink-save"
            disabled={saveProvider.isPending || !code.trim() || !label.trim() || !account}
            onClick={() =>
              saveProvider.mutate(
                { code: code.trim(), label: label.trim(), kind, adapter, cash_account_id: account, device },
                {
                  onSuccess: (p) => {
                    setProvider(p.id);
                    setCode("");
                    setLabel("");
                  },
                  onError,
                },
              )
            }
          >
            {t("core.common.save")}
          </Button>
        </div>
      </Panel>
      <Panel title={t("core.paylink.new")}>
        <div className="grid gap-2 sm:grid-cols-3">
          <SelectField
            label={t("core.paylink.provider")}
            value={provider}
            onChange={setProvider}
            options={(providers.data ?? []).map((p) => ({ value: p.id, label: p.label }))}
            placeholder={t("core.paylink.pick")}
            testId="paylink-provider"
          />
          <SelectField
            label={t("core.paylink.party")}
            value={party}
            onChange={setParty}
            options={(parties.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
            placeholder={t("core.paylink.pick")}
          />
          <TextField
            label={t("core.paylink.amount")}
            value={amount}
            onChange={setAmount}
            inputMode="numeric"
            dir="ltr"
            testId="paylink-amount"
          />
        </div>
        <div className="mt-2">
          <Button
            data-testid="paylink-start"
            disabled={start.isPending || !provider || !amount.trim()}
            onClick={() =>
              start.mutate(
                {
                  provider_id: provider,
                  amount_minor: amount.trim(),
                  date: today(),
                  ...(party ? { party_id: party } : {}),
                },
                { onSuccess: () => setAmount(""), onError },
              )
            }
          >
            {t("core.paylink.start")}
          </Button>
        </div>
      </Panel>
      {pending.length > 0 ? (
        <Panel title={t("core.paylink.pending")}>
          <div className="grid gap-2 sm:grid-cols-2">
            <TextField
              label={t("core.paylink.tracking")}
              value={tracking}
              onChange={setTracking}
              dir="ltr"
              testId="paylink-tracking"
            />
            <TextField label={t("core.paylink.slip")} value={slip} onChange={setSlip} dir="ltr" />
          </div>
          {pending.map((x) => (
            <div key={x.id} className="mt-2 flex items-center gap-2 text-sm" data-testid="paylink-pending">
              <span>{fmt.amount(x.amount)}</span>
              <Button
                size="sm"
                data-testid="paylink-approve"
                onClick={() =>
                  settle.mutate(
                    {
                      id: x.id,
                      outcome: "approved",
                      tracking_code: tracking.trim(),
                      slip_ref: slip.trim(),
                      post: !!x.party_id,
                    },
                    { onSuccess: () => setTracking(""), onError },
                  )
                }
              >
                {t("core.paylink.s_approved")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => settle.mutate({ id: x.id, outcome: "declined" }, { onError })}
              >
                {t("core.paylink.s_declined")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => settle.mutate({ id: x.id, outcome: "cancelled" }, { onError })}
              >
                {t("core.paylink.s_cancelled")}
              </Button>
            </div>
          ))}
        </Panel>
      ) : null}
      <Panel title={t("core.paylink.history")}>
        <table className="w-full text-sm" data-testid="paylink-table">
          <thead>
            <tr className="text-start">
              <th>{t("core.review.date")}</th>
              <th>{t("core.paylink.amount")}</th>
              <th>{t("core.paylink.tracking")}</th>
              <th>{t("core.review.state")}</th>
            </tr>
          </thead>
          <tbody>
            {(txns.data ?? []).map((x) => (
              <tr key={x.id} data-testid="paylink-row" data-state={x.state}>
                <td>{x.date}</td>
                <td>{fmt.amount(x.amount)}</td>
                <td>{x.tracking_code}</td>
                <td>{t(`core.paylink.s_${x.state}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </Screen>
  );
}

export const PosScreen = () => <PaylinkScreen kind="pos" />;
export const CreditPayScreen = () => <PaylinkScreen kind="credit" />;
