import type { Company } from "@sarbast/client-core";
import { useT } from "@sarbast/i18n";
import { TextField } from "../ui";
import { ArtPicker, useCompanyArt } from "./art";
import { badEmail, badWebsite } from "./checks";

const SWATCHES = ["#1d4ed8", "#0f766e", "#15803d", "#b45309", "#b91c1c", "#7e22ce", "#334155"] as const;

/** What a shop adds to the company form: its registration, contact addresses, colour and pictures. */
export function ShopCompanyFields({
  value: v,
  onChange,
}: {
  value: Company;
  onChange: (patch: Partial<Company>) => void;
}) {
  const t = useT();
  const art = useCompanyArt();
  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-3">
        <TextField
          label={t("core.papers.registration_number")}
          value={v.registration_number ?? ""}
          onChange={(x) => onChange({ registration_number: x })}
          dir="ltr"
          testId="company-registration"
          example="12345"
        />
        <TextField
          label={t("core.papers.email")}
          value={v.email ?? ""}
          onChange={(x) => onChange({ email: x.trim() })}
          dir="ltr"
          error={badEmail(v.email) ? t("core.papers.email_bad") : null}
          testId="company-email"
          example="shop@example.test"
        />
        <TextField
          label={t("core.papers.website")}
          value={v.website ?? ""}
          onChange={(x) => onChange({ website: x.trim() })}
          dir="ltr"
          error={badWebsite(v.website) ? t("core.papers.website_bad") : null}
          testId="company-website"
          example="example.test"
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-small font-medium">{t("core.papers.color")}</legend>
        <div className="flex flex-wrap items-center gap-2" data-testid="company-color">
          {["", ...SWATCHES].map((c) => (
            <button
              key={c || "none"}
              type="button"
              aria-pressed={(v.brand_color ?? "") === c}
              aria-label={c || t("core.papers.color_none")}
              onClick={() => onChange({ brand_color: c })}
              className="size-11 rounded-full border-2 border-transparent p-1 aria-pressed:border-foreground md:size-9"
            >
              <span className="block size-full rounded-full border" style={c ? { backgroundColor: c } : undefined} />
            </button>
          ))}
          <input
            type="color"
            value={v.brand_color || "#000000"}
            onChange={(e) => onChange({ brand_color: e.target.value })}
            aria-label={t("core.papers.color_custom")}
            className="size-11 cursor-pointer rounded-md border bg-transparent md:size-9"
          />
        </div>
        <p className="text-caption text-muted-foreground">{t("core.papers.color_hint")}</p>
      </fieldset>
      <div className="grid gap-3 md:grid-cols-3">
        <ArtPicker kind="logo" value={art.logo} />
        <ArtPicker kind="signature" value={art.signature} />
        <ArtPicker kind="stamp" value={art.stamp} />
      </div>
      <p className="text-caption text-muted-foreground">{t("core.papers.pictures_hint")}</p>
    </div>
  );
}
