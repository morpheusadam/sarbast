import type { ClubLevel } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { Button, useToast } from "@sarbast/ui-kit";
import { useState } from "react";
import { useExample, useShop } from "../shop";
import { useCoreMutation, useCoreQuery, useErrorText } from "../lib";
import { Panel, Screen, TextField } from "../ui";

/** `Silver=500;Gold=2000` to levels; the server validates the same text again. */
const parseLevels = (s: string): ClubLevel[] =>
  s
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [name = "", pts = ""] = p.split("=");
      return { name: name.trim(), min_points: pts.trim() };
    });

/** Customer club (TP-025): the earning rule and levels, and every member with balance and level. */
export function ClubScreen() {
  const example = useExample();
  const shop = useShop();
  const t = useT();
  const toast = useToast();
  const errorText = useErrorText();
  const rules = useCoreQuery("core.club.rules", {});
  const members = useCoreQuery("core.club.members", {});
  const parties = useCoreQuery("core.party.list", { all: true });
  const save = useCoreMutation("core.club.rules_save");
  const [enabled, setEnabled] = useState(false);
  const [earnPer, setEarnPer] = useState("");
  const [levels, setLevels] = useState("");
  const [redeemPer, setRedeemPer] = useState("");
  const [notify, setNotify] = useState(false);
  const [seeded, setSeeded] = useState(false);
  if (rules.data && !seeded) {
    setSeeded(true);
    setEnabled(rules.data.enabled);
    setEarnPer(rules.data.earn_per === "0" ? "" : rules.data.earn_per);
    setRedeemPer(!rules.data.redeem_per || rules.data.redeem_per === "0" ? "" : rules.data.redeem_per);
    setNotify(!!rules.data.notify);
    setLevels(rules.data.levels.map((l) => `${l.name}=${l.min_points}`).join(";"));
  }
  const nameOf = new Map((parties.data ?? []).map((p) => [p.id, p.name]));
  return (
    <Screen title={t("core.club.title")} description={t("core.club.hint")} testId="club-screen">
      <Panel>
        {/* the saved rules fill the fields when they arrive, over anything typed before that */}
        <fieldset disabled={!rules.data} className="contents">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              data-testid="club-enabled"
            />
            {t("core.club.enabled")}
          </label>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <TextField
              label={t("core.club.earn_per")}
              value={earnPer}
              onChange={setEarnPer}
              inputMode="numeric"
              dir="ltr"
              example={t("core.example.club_earn")}
              testId="club-earn-per"
            />
            <TextField
              label={t("core.club.redeem_per")}
              value={redeemPer}
              onChange={setRedeemPer}
              inputMode="numeric"
              dir="ltr"
              example={t("core.example.club_redeem")}
              testId="club-redeem-per"
            />
            <TextField
              label={t(shop ? "core.shop.club_levels" : "core.club.levels")}
              value={levels}
              onChange={setLevels}
              dir="ltr"
              example={example("club_levels")}
              testId="club-levels"
            />
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={notify}
              onChange={(e) => setNotify(e.target.checked)}
              data-testid="club-notify"
            />
            {t("core.club.notify")}
          </label>
          <div className="mt-2">
            <Button
              disabled={save.isPending || !earnPer.trim()}
              data-testid="club-save"
              onClick={() =>
                save.mutate(
                  {
                    enabled,
                    earn_per: earnPer.trim(),
                    redeem_per: redeemPer.trim() || "0",
                    notify,
                    levels: parseLevels(levels),
                  },
                  {
                    onSuccess: () => toast.add({ title: t("core.club.saved"), type: "success" }),
                    onError: (e) => toast.add({ title: errorText(e), type: "error" }),
                  },
                )
              }
            >
              {t("core.common.save")}
            </Button>
          </div>
        </fieldset>
      </Panel>
      <Panel title={t("core.club.members")}>
        <table className="w-full text-sm" data-testid="club-members">
          <thead>
            <tr className="text-start">
              <th>{t("core.club.member")}</th>
              <th>{t("core.club.balance")}</th>
              <th>{t("core.club.level")}</th>
            </tr>
          </thead>
          <tbody>
            {(members.data ?? []).map((m) => (
              <tr key={m.id} data-testid="club-member">
                <td>{nameOf.get(m.id) ?? m.id}</td>
                <td>{m.balance}</td>
                <td>{m.level ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </Screen>
  );
}
