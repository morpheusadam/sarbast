import type { GoldTag } from "@sarbast/client-gold";
import { useFormat, useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { Hammer } from "lucide-react";
import { useState } from "react";
import { toGrams, useGoldErrorText, useGoldMutation, useGoldQuery } from "./lib";
import { FormDialog, TextField } from "./ui";
import { PickField } from "./pick-field";

/** The stones of one piece: set loose stones into it, or take the whole piece apart. */
export function JewelDialog({ tag, onClose }: { tag: GoldTag; onClose: () => void }) {
  const t = useT();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useGoldErrorText();
  const stones = useGoldQuery("gold.stone.list", {});
  const move = useGoldMutation("gold.stone.move");
  const breakdown = useGoldMutation("gold.tag.breakdown");
  const [stoneId, setStoneId] = useState("");
  const [carats, setCarats] = useState("");
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // carats carry three decimals, like grams
  const parsed = toGrams(carats);
  const set = tag.stones ?? [];
  const fail = (e: unknown) => toast.add({ title: errorText(e), type: "error" });

  const submit = () => {
    if (confirming) {
      breakdown.mutate(
        { id: tag.id },
        {
          onSuccess: () => {
            toast.add({ title: t("gold.jewel.broken"), type: "success" });
            onClose();
          },
          onError: fail,
        },
      );
      return;
    }
    setTried(true);
    if (!stoneId || parsed === null) return;
    move.mutate(
      { side: "set", stone_id: stoneId, carats: parsed, tag_id: tag.id },
      {
        onSuccess: (d) => {
          toast.add({ title: t("gold.stone.saved", { number: d.number }), type: "success" });
          onClose();
        },
        onError: fail,
      },
    );
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${t(confirming ? "gold.jewel.breakdown" : "gold.jewel.title")} ${tag.tag}`}
      description={confirming ? t("gold.jewel.breakdown_confirm") : undefined}
      submitLabel={t(confirming ? "gold.jewel.breakdown" : "gold.jewel.set")}
      pending={move.isPending || breakdown.isPending}
      onSubmit={submit}
      testId="jewel-dialog"
    >
      {set.length === 0 ? (
        <p className="text-small text-muted-foreground">{t("gold.jewel.none")}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-small" data-testid="jewel-stones">
          {set.map((s) => (
            <li key={s.stone} className="flex justify-between gap-2">
              <span>{s.stone}</span>
              <span className="tabular-nums">
                {t("gold.stone.carats")}: {fmt.number(s.carats)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {confirming ? null : (
        <>
          <PickField
            label={t("gold.jewel.stone")}
            value={stoneId}
            onChange={setStoneId}
            options={(stones.data ?? []).filter((s) => !s.hidden).map((s) => ({ value: s.id, label: s.name }))}
            error={tried && !stoneId ? t("gold.validation.required") : null}
            testId="jewel-stone"
            autoFocus
          />
          <TextField
            label={t("gold.stone.carats")}
            value={carats}
            onChange={setCarats}
            dir="ltr"
            inputMode="decimal"
            error={tried && parsed === null ? t("gold.error.stone.carats") : null}
            testId="jewel-carats"
            entry="weight"
            example={t("gold.example.weight")}
          />
          {tag.status === "in_stock" ? (
            <Button type="button" variant="outline" onClick={() => setConfirming(true)} data-testid="jewel-breakdown">
              <Hammer aria-hidden />
              {t("gold.jewel.breakdown")}
            </Button>
          ) : null}
        </>
      )}
    </FormDialog>
  );
}
