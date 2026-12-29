import { useT } from "@sarbast/i18n";
import { Input } from "@sarbast/ui-kit";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useId, useRef } from "react";
import { DESCRIBED_DOC_TYPES, useDocDescription } from "../doc-descriptions";
import { useShop } from "../shop";
import { Panel } from "../ui";

function Row({ docType }: { docType: string }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useDocDescription(docType);
  return (
    <div className="grid items-center gap-2 md:grid-cols-[12rem_1fr]">
      <label htmlFor={id} className="text-small font-medium">
        {t(`core.doc_type.${docType}` as "core.doc_type.journal")}
      </label>
      <Input
        example={t("core.example.doc_desc")}
        id={id}
        dir="auto"
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid={`doc-description-${docType}`}
      />
    </div>
  );
}

/** Settings > Numbering > Descriptions: the text each new document of a kind starts with (this device). */
export function DocDescriptions() {
  const shop = useShop();
  const t = useT();
  const view = (useSearch({ strict: false }) as { view?: string }).view;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (view !== "descriptions") return;
    ref.current?.scrollIntoView?.({ block: "center" });
    ref.current?.querySelector("input")?.focus();
  }, [view]);
  return (
    <div ref={ref} data-view="descriptions" data-testid="numbering-descriptions">
      <Panel title={t("core.settings.numbering.descriptions_title")}>
        <p className="text-small text-muted-foreground">{t("core.settings.numbering.descriptions_hint")}</p>
        {DESCRIBED_DOC_TYPES.filter((d) => !shop || d !== "gold_voucher").map((d) => (
          <Row key={d} docType={d} />
        ))}
      </Panel>
    </div>
  );
}
