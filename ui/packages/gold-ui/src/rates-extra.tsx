import { capCall, capQuery, useCoreClient } from "@sarbast/client-core";
import type { Currency } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, QueryState, useToast } from "@sarbast/ui-kit";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { toMinor, useGoldErrorText, useGoldMutation, useGoldQuery } from "./lib";
import { FormDialog, LookupField, TextField } from "./ui";
import { PickField } from "./pick-field";

/** Tahesab TARZ: define a currency (name, Latin code, decimals) and show or hide it in lists; nothing is deleted. */
export function CurrencyDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const errorText = useGoldErrorText();
  const list = useQuery(capQuery(client, "core.currency.list", {}));
  const save = useMutation({
    mutationFn: (input: { id?: string; code: string; name: string; scale: number; active: boolean }) =>
      capCall(client, "core.currency.save", input, { idempotencyKey: globalThis.crypto?.randomUUID?.() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["cap"] }),
  });
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [scale, setScale] = useState("2");
  const [tried, setTried] = useState(false);

  const digits = Number(scale);
  const scaleOk = /^\d$/.test(scale.trim()) && digits <= 6;
  const codeOk = /^[A-Za-z0-9]{3,8}$/.test(code.trim());
  const submit = () => {
    setTried(true);
    if (!name.trim() || !codeOk || !scaleOk) return;
    save.mutate(
      { code: code.trim().toUpperCase(), name: name.trim(), scale: digits, active: true },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.pmast.currency.saved"), type: "success" });
          setName("");
          setCode("");
          setTried(false);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };
  const toggle = (c: Currency) =>
    save.mutate(
      { id: c.id, code: c.code, name: c.name, scale: c.scale, active: !c.active },
      { onError: (e) => toast.add({ title: errorText(e), type: "error" }) },
    );

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.pmast.currency.title")}
      submitLabel={t("gold.pmast.save_f6")}
      pending={save.isPending}
      onSubmit={submit}
      testId="currency-dialog"
    >
      <div className="grid gap-3 md:grid-cols-3">
        <TextField
          label={t("gold.pmast.currency.name")}
          value={name}
          onChange={setName}
          error={tried && !name.trim() ? t("gold.validation.required") : null}
          required
          autoFocus
          testId="currency-name"
          example={t("gold.example.name")}
        />
        <TextField
          label={t("gold.pmast.currency.code")}
          value={code}
          onChange={setCode}
          dir="ltr"
          error={tried && !codeOk ? t("gold.validation.required") : null}
          required
          testId="currency-code"
          example={t("gold.example.code")}
        />
        <TextField
          label={t("gold.pmast.currency.scale")}
          value={scale}
          onChange={setScale}
          dir="ltr"
          inputMode="decimal"
          error={tried && !scaleOk ? t("gold.validation.number") : null}
          testId="currency-scale"
          entry="number"
          example={t("gold.example.count")}
        />
      </div>
      <QueryState
        pending={list.isPending}
        error={list.error ? errorText(list.error) : null}
        onRetry={() => list.refetch()}
        rows={3}
      >
        {(list.data ?? []).length === 0 ? (
          <p className="text-muted-foreground">{t("gold.pmast.currency.empty")}</p>
        ) : (
          <ul className="flex flex-col divide-y" data-testid="currency-list">
            {(list.data ?? []).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                <bdi dir="ltr" className="font-mono">
                  {c.code}
                </bdi>
                <span className={c.active ? "font-medium" : "text-muted-foreground line-through"}>{c.name}</span>
                {c.base ? (
                  <span className="text-small text-muted-foreground">{t("gold.pmast.currency.base")}</span>
                ) : null}
                <span className="ms-auto">
                  {c.base ? null : (
                    <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={() => toggle(c)}>
                      {c.active ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                      {t(c.active ? "gold.pmast.hide_in_lists" : "gold.pmast.show_in_lists")}
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </FormDialog>
  );
}

const SOURCES = [
  { id: "union", url: "https://www.tgju.org" },
  { id: "ashrafi", url: "https://www.ashrafigold.com" },
  { id: "taban", url: "https://tabangohar.com" },
  { id: "zarbaha", url: "https://zarbaha.com" },
] as const;
const SOURCE_KEY = "sarbast.pMast.priceSource";

function loadSource(): { id: string; url: string } {
  try {
    const raw = globalThis.localStorage?.getItem(SOURCE_KEY);
    if (raw) {
      const v = JSON.parse(raw) as { id?: unknown; url?: unknown };
      if (typeof v.id === "string" && typeof v.url === "string") return { id: v.id, url: v.url };
    }
  } catch {
    // an unreadable saved value falls back to the default
  }
  return { id: SOURCES[0].id, url: SOURCES[0].url };
}

/** Tahesab TONLINE_PRICES: pick the price source and set the price of the other coins. */
export function OnlinePricesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const coins = useGoldQuery("gold.coin.list", {});
  const saveCoin = useGoldMutation("gold.coin.save");
  const [source, setSource] = useState(loadSource);
  const [remember, setRemember] = useState("yes");
  const [test, setTest] = useState<"ok" | "bad" | null>(null);
  const [coinId, setCoinId] = useState("");
  const [price, setPrice] = useState("");
  const [tried, setTried] = useState(false);

  const coin = (coins.data ?? []).find((c) => c.id === coinId);
  const priceMinor = price.trim() ? toMinor(price) : null;
  const pick = (id: string) => {
    setSource({ id, url: SOURCES.find((s) => s.id === id)?.url ?? "" });
    setTest(null);
  };
  const checkAddress = () => {
    try {
      const url = new URL(source.url.trim());
      setTest(url.protocol === "https:" || url.protocol === "http:" ? "ok" : "bad");
    } catch {
      setTest("bad");
    }
  };
  const submit = () => {
    setTried(true);
    if (remember === "yes") {
      try {
        globalThis.localStorage?.setItem(SOURCE_KEY, JSON.stringify(source));
      } catch {
        // storage can be blocked; the choice just is not kept
      }
    }
    if (!coin) return;
    if (priceMinor === null || priceMinor.startsWith("-")) return;
    saveCoin.mutate(
      {
        id: coin.id,
        name: coin.name,
        weight: coin.weight,
        purity: coin.purity,
        buy_minor: coin.buy.minor,
        sell_minor: priceMinor,
        hidden: coin.hidden,
        ...(coin.metal ? { metal: coin.metal } : {}),
        ...(coin.kind ? { kind: coin.kind } : {}),
        ...(coin.coin_type !== undefined ? { coin_type: coin.coin_type } : {}),
        ...(coin.hide_in_split !== undefined ? { hide_in_split: coin.hide_in_split } : {}),
      },
      {
        onSuccess: () => {
          toast.add({ title: t("gold.pmast.online.saved"), type: "success" });
          setPrice("");
          setTried(false);
        },
        onError: (e) => toast.add({ title: errorText(e), type: "error" }),
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t("gold.pmast.online.title")}
      submitLabel={t("gold.pmast.save_f6")}
      pending={saveCoin.isPending}
      onSubmit={submit}
      testId="online-dialog"
    >
      <div className="grid gap-3 md:grid-cols-2">
        <PickField
          label={t("gold.pmast.online.reference")}
          value={SOURCES.some((x) => x.id === source.id) ? source.id : ""}
          onChange={pick}
          options={SOURCES.map((x) => ({ value: x.id, label: t(`gold.pmast.online.ref.${x.id}`) }))}
          testId="online-source"
          autoFocus
        />
        <TextField
          example={t("gold.example.address")}
          label={t("gold.pmast.online.address")}
          value={source.url}
          onChange={(v) => {
            setSource((s) => ({ ...s, url: v }));
            setTest(null);
          }}
          dir="ltr"
          testId="online-address"
        />
        <LookupField
          label={t("gold.pmast.online.remember")}
          value={remember}
          onChange={setRemember}
          options={[
            { value: "yes", label: t("gold.sheet.yes") },
            { value: "no", label: t("gold.sheet.no") },
          ]}
          testId="online-remember"
        />
        <div className="flex items-end gap-3">
          <Button type="button" variant="outline" onClick={checkAddress} data-testid="online-test">
            {t("gold.pmast.online.test")}
          </Button>
          {test ? (
            <span
              className={test === "ok" ? "text-small text-success" : "text-small text-destructive"}
              role="status"
              data-testid="online-test-result"
            >
              {t(test === "ok" ? "gold.pmast.online.test_ok" : "gold.pmast.online.test_bad")}
            </span>
          ) : null}
        </div>
      </div>
      <h3 className="mt-2 font-medium">{t("gold.pmast.online.other_coins")}</h3>
      <div className="grid gap-3 md:grid-cols-2">
        <LookupField
          label={t("gold.pmast.online.other_coin")}
          value={coinId}
          onChange={setCoinId}
          options={(coins.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
          error={tried && price.trim() && !coin ? t("gold.validation.required") : null}
          testId="online-coin"
        />
        <TextField
          label={t("gold.pmast.online.sell_price")}
          value={price}
          onChange={setPrice}
          dir="ltr"
          inputMode="decimal"
          error={
            tried && price.trim() && (priceMinor === null || priceMinor.startsWith("-"))
              ? t("gold.validation.positive")
              : null
          }
          testId="online-price"
          entry="money"
          example={t("gold.example.amount")}
        />
      </div>
    </FormDialog>
  );
}
