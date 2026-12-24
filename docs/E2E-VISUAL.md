# E2E visual guard (FAM-16, D22)

`ui/apps/web/e2e/visual.spec.ts` snapshots the 12 main screens (home, sales, new sale, contacts, money, items,
reports, settings, gold counter/rates/tags/fixing) in fa (RTL) and en, Chromium only, 1440x900, fixed clock
(2026-03-15), reduced motion, animations disabled, live widgets (clocks, market status, live rates) masked.
It also asserts the sidebar bounding box is identical across navigation and that layout shift (CLS) stays < 0.05.

Run (from `ui/apps/web`): `pnpm e2e:visual`.

## Update baselines (one command)
After an intended UI change (or after a later phase merges): `pnpm e2e:visual:update`, review the PNG diff in
`e2e/visual.spec.ts-snapshots/`, commit them. Never accept a baseline change you did not intend: an unintended
diff is the jank this guard exists to catch. PNGs here ARE committed; `design/v02/*.png` and `test-results/` never are.
