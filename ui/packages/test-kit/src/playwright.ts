import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import type { GeoBox } from "./geometry";

/** Measure every visible [data-geo] element. */
export async function measureGeo(page: Page): Promise<GeoBox[]> {
  return page.$$eval("[data-geo]", (els) =>
    els
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { geo: el.getAttribute("data-geo") ?? "", x: r.x, width: r.width };
      })
      .filter((b) => b.width > 0),
  );
}

/** Run axe with WCAG 2.2 AA rules and return the violations. */
export async function axeViolations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return result.violations;
}
