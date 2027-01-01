import {
  capCall,
  isoDate,
  runShopDemo,
  shopDemo,
  shopDemoSteps,
  shopDemoYearStart,
  useCoreClient,
} from "@sarbast/client-core";
import { currencyScale, baseUnit, useFormat, useT } from "@sarbast/i18n";
import { Button, Input, useToast } from "@sarbast/ui-kit";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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

/** The shop sample being filled in this tab; it outlives the banner, which leaves with its screen. */
let filled: { slug: string; done: number } | null = null;
const watchers = new Set<() => void>();
const setFilled = (next: typeof filled) => {
  filled = next;
  for (const tell of watchers) tell();
};
const watchFilled = (tell: () => void) => {
  watchers.add(tell);
  return () => watchers.delete(tell);
};

/** Creates a flagged sample company, switches to it and lets the banner fill it with demo data. */
export function useCreateSample() {
  const t = useT();
  const dt = useDynamicT();
  const shop = useShop();
  const client = useCoreClient();
  const create = useCoreMutation("core.company.create");
  const open = useCoreMutation("core.company.switch");
  const toast = useToast();
  const errorText = useErrorText();
  const setUp = async () => {
    const made = await create.mutateAsync({
      name: t("core.sample.company_name"),
      ...(shop ? { fiscal_start: shopDemoYearStart(workingDate()) } : {}),
    });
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
    // only now may the banner fill it: a company that is not set up yet takes no data
    saveSample(localStorage, markSample(loadSample(localStorage), made.slug, isoDate(workingDate())));
    window.location.reload();
  };
  return {
    pending: create.isPending || open.isPending,
    run: () => setUp().catch((err: unknown) => toast.add({ title: errorText(err), type: "error" })),
  };
}

/** Shown on the home screen while the open company is a sample: marks it clearly and offers the one-click reset. */
export function SampleBanner() {
  const t = useT();
  const fmt = useFormat();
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
  const fillShop = async (slug: string, day: string) => {
    setFilled({ slug, done: 0 });
    await runShopDemo(
      shopDemo(day, baseUnit(), currencyScale(baseUnit())),
      `shop-sample:${slug}`,
      (id, input, idempotencyKey) => capCall(client, id as never, input as never, { idempotencyKey }),
      (done) => setFilled({ slug, done }),
    );
  };
  const progress = useSyncExternalStore(watchFilled, () => filled);

  const current = list.data?.find((c) => c.current);
  const state = loadSample(localStorage);
  const sample = !!current && isSample(state, current.slug);

  // A fresh sample is empty: fill it once with a few demo contacts and one opening batch.
  useEffect(() => {
    if (!current || state.seed !== current.slug || filling.current) return;
    filling.current = true;
    void (async () => {
      if (shop) {
        if (filled?.slug === current.slug) return;
        await fillShop(current.slug, state.day ?? isoDate(workingDate()));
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
      setFilled(null);
      setError(errorText(err));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per sample company
  }, [current?.slug]);

  if (!sample || !current) return null;

  const total = shop && state.seed === current.slug ? shopDemoSteps(workingDate(), baseUnit(), 0) : 0;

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
      {total ? (
        <p data-testid="sample-filling">
          {t("core.shophome.filling")}{" "}
          {progress ? (
            <bdi className="tabular-nums">
              {t("core.shophome.filling_step", { done: fmt.number(progress.done), total: fmt.number(total) })}
            </bdi>
          ) : null}
        </p>
      ) : null}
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
