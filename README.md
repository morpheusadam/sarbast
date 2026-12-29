# Sarbast

Offline-first accounting for shops: Persian first, with Sorani Kurdish, English, Arabic, Turkish and French.

The first setup asks what the business is, and the program shows only that:

- **Sales & Inventory** for any shop: a home page with today's figures, sales, purchases, returns, quotations, instalments, receipts and payments, expenses, cheques, stock and warehouses, price lists and labels, customers and their own page, text messages, staff roles, reports and an assistant. It can take over a shop's books from an earlier program and compares the totals.
- **Gold & jewelry**: counter sale by tag, trade-in, daily rates per karat, fixing, wholesale, workshops and the reports that go with them.

Under both is one double-entry ledger that is only ever added to: a mistake is voided or corrected, never erased, and money is never a floating-point number.

| Part | Where | Built with |
|---|---|---|
| Server and books | `server/` | Rust on [Sotun](https://github.com/morpheusadam/sotun), PostgreSQL 18 |
| Screens | `ui/` | React 19, TypeScript, Vite |
| Windows program (server, database and screens in one installer) | `desktop/` | Tauri 2 |

What changed in each version is in [docs/STATUS.md](docs/STATUS.md). Android, iOS, macOS and Linux programs are not built yet.

## Quick start

The screens alone, on made-up data. For the real server see [server/README.md](server/README.md).

Prerequisites: **Node 26** (see `.nvmrc`) and **pnpm 12.25.1** (`npm install -g pnpm@12.25.1`; Node 26 no longer ships Corepack).

```sh
pnpm install   # also compiles the Paraglide message functions
pnpm dev       # mock mode, no backend needed
```

Then open <http://localhost:5173>. The app starts in Persian, right to left, with Persian digits. Use the sliders icon in the top bar to switch language, theme (light / dark / high contrast), density and digits. `Ctrl K` opens the command palette, `F1` the help panel.

## Screens

All screens work on mock data and have loading, empty and error states; tables sort, filter and paginate; forms validate before they post. Money travels as decimal strings in minor units (IQD scale 0, USD scale 2) and is never added as floats.

| Area | Routes |
|---|---|
| Desk | `/` home (today's sales, cash, overdue, open drafts, quick actions), `/dashboard` (KPIs, sales trend, by category, top customers, cash flow), `/inbox` (tasks and alerts) |
| Trade | `/sales`, `/sales/new`, `/sales/$id` (view, record payment, void, print), `/purchases`, `/purchases/new`, `/purchases/$id`, `/print/$id` |
| Contacts | `/contacts` (customers and suppliers), `/contacts/$id` (statement, balance, gold balance panel when gold is on) |
| Money | `/money` (receipts, payments, cash and bank balances) |
| Inventory | `/items`, `/stock`, `/stock/count` |
| Accounting | `/documents`, `/accounts` (chart of accounts), `/ledger`, `/journal/new`, `/cheques`, `/bank-rec`, `/cash-count`, `/close` (day and period close) |
| Reports | `/reports` hub and `/reports/$id`: profit and loss, balance sheet, trial balance, cash flow, receivables ageing, daily sales, sales by item, sales by customer, stock value; table view and CSV export |
| System | `/settings/$section` (company, country and currency, numbering, users and roles, devices, backup, language and display, modules, gold), `/audit`, `/import`, `/help`, `/setup`, `/lock` |
| Gold & jewelry | `/gold/counter` (scan tags, trade-in old gold, split payment, F10 to complete), `/gold/rates` (daily buy/sell per karat, trend), `/gold/tags`, `/gold/fixing` (unfixed gold and consignment), `/gold/wholesale`, `/gold/reports/$id` (stock by karat, rate history, unfixed), `/gold/display` (customer display) |

With the gold module off, its menu group, routes, dashboard widgets, reports, settings page, palette commands and contact panel all disappear; opening a gold URL shows a "module is off" page with a link to Settings > Modules.

Layout: sidebar on the inline start (right in RTL), collapsible to an icon rail; below 1200 px it becomes a sheet; on phones a bottom bar shows Home, Sell, Contacts, Money and More. Screenshots of v0.1 are in `design/v01/`.

## Commands

All commands run from the repository root.

| Command | What it does |
|---|---|
| `pnpm dev` | Dev server in **mock** mode on port 5173 (MockTransport, fixture data) |
| `pnpm build` | Builds all three modes: `build:mock` → `ui/apps/web/dist-mock`, `build:web` → `dist-web` (PWA), `build:tauri` → `dist` (stub) |
| `pnpm preview` | Serves `dist-mock` on port 4173 |
| `pnpm check:bundle` | Fails if the mock backend is missing from `dist-mock` or present in `dist-web` / `dist` |
| `pnpm lint` | ESLint (incl. layer boundaries, no literal strings, no physical CSS sides) + knip + CSS feature ban |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm i18n:check` | Fails on key drift between `en`/`fa`/`ckb`, unknown namespaces, missing `en`/`fa` text, placeholder mismatch or missing compiled functions |
| `pnpm test` | Vitest unit tests (jsdom) |
| `pnpm e2e:install` | Downloads Playwright Chromium, Firefox and WebKit |
| `pnpm e2e` | Playwright against the built mock app: Persian default, live locale switch, axe WCAG 2.2 AA zero violations, RTL geometry (UXR-R06), feature check (UXR-O5), a smoke pass over every main route, posting a sale, a gold counter sale, the module switch |
| `pnpm screenshots` | Regenerates `design/v01/*.png` (Chromium, 1440x900 and 390x844) |
| `pnpm storybook` / `pnpm build-storybook` | Storybook dev server on 6006 / static build in `ui/apps/web/storybook-static` |
| `pnpm format` / `pnpm format:check` | Biome, formatting only |
| `pnpm check:names` | Guards against a retired project name in tracked files |

Behind a proxy, set `HTTP_PROXY` / `HTTPS_PROXY` before `pnpm install` and `pnpm e2e:install`.

## Vite modes

| Mode | Transport | Service worker | Used by |
|---|---|---|---|
| `mock` | `MockTransport` (in-memory fixtures, 150 ms latency, error injection) | no | `pnpm dev`, e2e, Storybook |
| `web` | `HttpTransport` → `POST {VITE_API_BASE}/v1/cap/{id}` | yes (installable PWA) | a web deployment against an HTTP server |
| `tauri` | `TauriTransport` stub (returns `unavailable`) | no | not used by the Windows program |
| `sotun` | the Sotun client of `client-sotun` | no | the Windows program and the real-server tests |

The transport is chosen in `ui/apps/web/src/composition.ts` with a dynamic import, so the mock backend is tree-shaken out of `web` and `tauri` builds (`pnpm check:bundle` proves it). A bare `vite build` without `--mode` fails on purpose. Build targets: Chrome 111, Safari 16.4, Firefox 128.

Old browsers get a plain message instead of a broken app: `/feature-check.js` is a classic ES5 script, generated from the message catalogs, that tests `oklch()`, `color-mix()`, `dvh`, `Array.prototype.at` and `structuredClone` before the module bundle runs (append `?feature-check=fail` to see it).

## Layout

```
package.json, pnpm-workspace.yaml   pnpm workspace (root)
scripts/                            i18n-check, check-bundle, check-names, check-css
.github/workflows/                  screens, server, real-server tests, audit, Windows installer
server/                             the server: apps (models, rules), crates, its own README
desktop/                            the Windows program (Tauri 2)
design/                             screenshots
ui/
  boundaries.json                   allowed imports between layers (read by ESLint)
  apps/web/                         the app: Vite config, composition root, e2e, Storybook
  packages/
    client-core/   @sarbast/client-core   Transport interface, DRAFT contract types, typed client, capQuery
    client-gold/   @sarbast/client-gold   gold module contract types and client
    sdk/           @sarbast/sdk           UiModule / NavItem / ModuleRoute types for modules
    i18n/          @sarbast/i18n          Paraglide catalogs, locale + digit stores, translate, formatters
    ui-kit/        @sarbast/ui-kit        tokens.css, fonts, Tailwind globals, shadcn components on Base UI
    client-sotun/  @sarbast/client-sotun  the same contract against the real server
    core-ui/       @sarbast/core-ui       shared and Sales & Inventory screens
    gold-ui/       @sarbast/gold-ui       gold module (counter, rates, tags, fixing, wholesale, display, widgets, reports)
    shell/         @sarbast/shell         app frame: providers, router, layout for four form factors, prefs
    mock-backend/  @sarbast/mock-backend  MockTransport and fixtures (never in production builds)
    test-kit/      @sarbast/test-kit      axe and RTL geometry helpers
```

Layers (enforced by `eslint-plugin-boundaries`): contract → sdk / i18n / ui-kit → client → core-ui, gold-ui, shell → app. Screens never import the mock backend, `fetch` or each other's modules; only the app composes modules and picks a transport.

Design rules in code: `ui-kit/src/styles/tokens.css` is the only place with raw colors, sizes and durations; components use logical properties only (`ms-`, `pe-`, `start-`, never `ml-`, `pr-`, `left-`); every user-visible string comes from the catalogs (`ui/packages/i18n/messages/*.json`, namespaces `shell`, `kit`, `core`, `gold`). Breakpoints: `md` 600 px, `lg` 840 px, `xl` 1200 px, plus `counter` 1024 px.

## Version notes

Policy: pin exact latest stables; a major released less than 14 days ago waits for its first patch.

| Package | Pinned | Note |
|---|---|---|
| Node | 26 (`.nvmrc`; engines `>=26 <27`) | tested on 26.13.0 |
| pnpm | 12.25.1 | 12.26.0 was released on 2026-12-02; kept on the previous patch |
| TypeScript | 6.0.3 | 7.x is out, but `typescript-eslint` 8.74 does not support it yet (peer range) |
| React / React DOM | 19.3.1 | |
| React Compiler | `babel-plugin-react-compiler` 1.0.0 via `@rolldown/plugin-babel` 0.3.2 + `@babel/core` 8.1.4 | Vite 8 uses Rolldown, so the compiler runs through the Rolldown Babel plugin |
| Vite | 8.4.1 | `@vitejs/plugin-react` 6.3.1 |
| Tailwind CSS | 4.3.5 | `tw-animate-css` 1.4.0 |
| Base UI | `@base-ui/react` 1.9.0 | shadcn components copied into `ui-kit/src/components/ui` |
| Paraglide | `@inlang/paraglide-js` 3.2.2 | message format plugin 4.6.2 |
| TanStack Router / Query | 1.170.46 / 5.108.4 | |
| Zustand | 5.1.0 | prefs only (theme, density, rail) |
| Storybook | 10.6.10 | 11.0.0 is less than 14 days old; waiting for 11.0.1 |
| Vitest | 5.1.2 | jsdom 31.0.1, Testing Library React 16.3.3 |
| Playwright | 1.65.2 | `@axe-core/playwright` 4.14.1 |
| ESLint | 10.16.0 | typescript-eslint 8.74.0, boundaries 7.4.5, i18next 6.1.5, react-hooks 7.1.1 |
| knip | 6.50.0 | |
| Biome | 2.6.9 | formatter only; linter off |
| vite-plugin-pwa | 2.0.0 | workbox 7.4.1 |
| Fontsource | Inter, Vazirmatn, Noto Sans Arabic (variable) 5.3.0 | self-hosted, no font CDN |

Other deviations and decisions:

- **Workspace root** is the repository root (not `ui/`), so one lockfile and one install serve everything.
- `pnpm-workspace.yaml` lists a few exact patch releases in `minimumReleaseAgeExclude`: they are newer than pnpm's minimum release age and were checked by hand.
- **Android, iOS, macOS and Linux programs are deferred.** Windows and the web (installable PWA) are built.
- **Sorani, Arabic, Turkish and French** are fully translated but not yet read by native speakers.
- **ckb dates** use the Gregorian calendar for now; fa uses the Persian (Jalali) calendar.
- The **feature-check page** uses inline hex colors on purpose: the browsers it targets cannot parse `oklch()` from `tokens.css`.
- The initial JS of the mock build is about 1.17 MB (351 kB gzip) with every v0.1 screen, **over** the CI-09 budget of 250 kB gzip; the budget is record-only until enforced. Route-level lazy loading of screens is the planned fix.
- **Charts** are small custom SVG components in `ui-kit` (line, bar, paired bar, donut), each with a table view for screen readers, instead of ECharts (decision B07; no new dependency).
- **Date inputs** use the browser's native date picker, which shows Gregorian dates even in fa; a Jalali picker comes later. Dates in lists and headers are Jalali in fa.
- Mock fixture data (names, categories) is Persian in every locale; it is data, not UI text.

## Credits

The app frame (sidebar groups, icon rail, header, command palette, settings sections, dense data tables) follows the layout of [satnaing/shadcn-admin](https://github.com/satnaing/shadcn-admin) (MIT, Copyright (c) 2024 Sat Naing), re-implemented from scratch on Base UI for full RTL. No code is copied from it. See `THIRD-PARTY-NOTICES.md`.
