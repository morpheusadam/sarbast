import { capCall, isoDate, shopDemo, useCoreClient } from "@sarbast/client-core";
import { currencyScale, baseUnit, useT } from "@sarbast/i18n";
import { Button, Input, useToast } from "@sarbast/ui-kit";
import { useEffect, useRef, useState } from "react";
import { useCoreMutation, useCoreQuery, useDynamicT, useErrorText, workingDate } from "../lib";
import { useShop } from "../shop";
import {
  DEMO_PARTIES,
  demoLines,
  hideSample,
  isSample,
  loadSample,
  markSample,
  saveSample,
  seeded,
} from "./sample-company";
import { CORE_COA_TEMPLATES } from "./coa-templates";
import { setupInput } from "./setup-input";

/** Creates a flagged sample company, switches to it and lets the banner fill it with demo data. */
export function useCreateSample() {
  const t = useT();
  const dt = useDynamicT();
  const shop = useShop();
  const client = useCoreClient();
  const create = useCoreMutation("core.company.create");
  const open = useCoreMutation("core.company.switch");
  return {
    pending: create.isPending || open.isPending,
    run: async () => {
      const made = await create.mutateAsync({ name: t("core.sample.company_name") });
      saveSample(localStorage, markSample(loadSample(localStorage), made.slug));
      // a new company has no edition yet: the shop's sample is set up like the one it was asked from
      const mine = shop ? await capCall(client, "core.settings.get", {}) : null;
      await open.mutateAsync({ slug: made.slug });
      if (mine) {
        const company = {
          name: made.name,
          legal_name: "",
          tax_id: "",
          phone: "",
          address: "",
          city: mine.company.city,
        };
        const input = setupInput(t, dt, "inventory", company, mine.profile, CORE_COA_TEMPLATES);
        await capCall(client, "core.setup.complete", input as never, { idempotencyKey: crypto.randomUUID() });
      }
      window.location.reload();
    },
  };
}

/** Shown on the home screen while the open company is a sample: marks it clearly and offers the one-click reset. */
export function SampleBanner() {
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useCoreQuery("core.company.list", {});
  const createParty = useCoreMutation("core.party.create");
  const postOpening = useCoreMutation("core.opening.post");
  const create = useCoreMutation("core.company.create");
  const open = useCoreMutation("core.company.switch");
  const [name, setName] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filling = useRef(false);
  const shop = useShop();
  const client = useCoreClient();

  /** The Sales & Inventory sample: a whole household goods shop, made call by call. */
  const fillShop = async () => {
    const run = shopDemo(workingDate(), baseUnit(), currencyScale(baseUnit()));
    let sent: unknown;
    for (let step = run.next(); !step.done; step = run.next(sent)) {
      const { id, input } = step.value;
      sent = await capCall(client, id as never, input as never, { idempotencyKey: crypto.randomUUID() });
    }
  };

  const current = list.data?.find((c) => c.current);
  const state = loadSample(localStorage);
  const sample = !!current && isSample(state, current.slug);

  // A fresh sample is empty: fill it once with a few demo contacts and one opening batch.
  useEffect(() => {
    if (!current || state.seed !== current.slug || filling.current) return;
    filling.current = true;
    void (async () => {
      if (shop) {
        await fillShop();
        saveSample(localStorage, seeded(loadSample(localStorage)));
        window.location.reload();
        return;
      }
      const ids = new Map<string, string>();
      for (const p of DEMO_PARTIES) {
        const made = await createParty.mutateAsync({
          name: t(`core.sample.party.${p.id}` as never),
          kind: p.kind,
          phone: "",
          phone2: "",
          phone3: "",
          phone4: "",
          group: "",
          city: "",
          credit_limit_minor: null,
          tax_id: "",
          address: "",
          notes: t("core.sample.company_name"),
        });
        ids.set(p.id, made.id);
      }
      const lines = demoLines(ids, currencyScale(baseUnit()));
      await postOpening.mutateAsync({
        date: isoDate(workingDate()),
        memo: t("core.sample.memo"),
        kind: "opening",
        lines,
      } as never);
      saveSample(localStorage, seeded(loadSample(localStorage)));
      window.location.reload();
    })().catch((err: unknown) => {
      filling.current = false;
      setError(errorText(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per sample company
  }, [current?.slug]);

  if (!sample || !current) return null;

  const reset = () => {
    const clean = name.trim();
    if (!clean) return;
    setError(null);
    void (async () => {
      const mine = await create.mutateAsync({ name: clean });
      await open.mutateAsync({ slug: mine.slug });
      saveSample(localStorage, hideSample(loadSample(localStorage), current.slug));
      toast.add({ title: t("core.sample.deleted"), type: "success" });
      window.location.reload();
    })().catch((err: unknown) => setError(errorText(err)));
  };

  return (
    <div
      role="status"
      data-testid="sample-banner"
      className="mb-3 flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3"
    >
      <p className="font-medium">{t("core.sample.banner")}</p>
      {shop && state.seed === current.slug ? <p data-testid="sample-filling">{t("core.shophome.filling")}</p> : null}
      {asking ? (
        <div className="flex flex-wrap items-end gap-2">
          <Input
            dir="auto"
            aria-label={t("core.sample.own_name")}
            placeholder={t("core.sample.own_name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="sample-own-name"
          />
          <Button type="button" onClick={reset} disabled={!name.trim() || create.isPending} data-testid="sample-reset">
            {t("core.sample.reset")}
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" onClick={() => setAsking(true)} data-testid="sample-reset-open">
            {t("core.sample.reset")}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
