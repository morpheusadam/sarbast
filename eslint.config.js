import { readFileSync } from "node:fs";
import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import i18next from "eslint-plugin-i18next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const layers = JSON.parse(readFileSync(new URL("./ui/boundaries.json", import.meta.url), "utf8"));

/** "client:core" means the client element whose captured module is "core". */
function target(spec) {
  const [type, module] = spec.split(":");
  return module ? { element: { type, captured: { module } } } : { element: { type } };
}

const policies = Object.entries(layers.allow).map(([from, allowed]) => ({
  from: { element: { type: from } },
  allow: { to: allowed.length ? allowed.map(target) : [{ element: { type: from } }] },
}));

// Physical direction classes break RTL (UX-04); use logical ones (ms/me/ps/pe/start/end).
const PHYSICAL =
  "(^| |:)-?(ml|mr|pl|pr|left|right|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|border-l|border-r|text-left|text-right|float-left|float-right|scroll-ml|scroll-mr|scroll-pl|scroll-pr)(-| |$)";

const DATE_BAN = [
  {
    selector:
      "CallExpression[callee.property.name=/^(slice|substring|substr)$/][callee.object.type='CallExpression'][callee.object.callee.property.name='toISOString']",
    message:
      "Do not cut toISOString() into a date (that is the UTC day). Use localToday() / toLocalIsoDate() from @sarbast/ui-kit.",
  },
  {
    selector: "CallExpression[callee.property.name='split'][callee.object.callee.property.name='toISOString']",
    message:
      "Do not split toISOString() into a date (that is the UTC day). Use localToday() / toLocalIsoDate() from @sarbast/ui-kit.",
  },
];

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-*/**",
      "**/target/**",
      "**/storybook-static/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "ui/packages/i18n/src/paraglide/**",
      "ui/packages/ui-kit/src/components/ui/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ["ui/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks, boundaries },
    settings: {
      "boundaries/elements": layers.elements,
      "boundaries/include": ["ui/**/*.{ts,tsx}"],
      "import/resolver": { typescript: { alwaysTryTypes: true, project: ["ui/*/*/tsconfig.json"] } },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "boundaries/dependencies": [2, { default: "disallow", policies }],
      "boundaries/no-unknown-files": 2,
    },
  },
  {
    // Tests and stories may use dev-only helpers (mock backend, test kit).
    files: ["ui/**/*.test.{ts,tsx}", "ui/**/*.stories.tsx", "ui/apps/web/e2e/**", "ui/apps/web/.storybook/**"],
    rules: { "boundaries/dependencies": 0 },
  },
  {
    // A document date is the local calendar day, never the UTC day (FAM-8). Use `localToday()` / `toLocalIsoDate()`
    // from @sarbast/ui-kit instead of cutting an ISO timestamp.
    files: ["ui/packages/*/src/**/*.{ts,tsx}", "ui/apps/web/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.stories.tsx", "ui/packages/mock-backend/**", "ui/packages/test-kit/**"],
    rules: { "no-restricted-syntax": [2, ...DATE_BAN] },
  },
  {
    // No hard-coded user-facing strings in components (Frontend-Plan §6).
    files: ["ui/packages/{ui-kit,core-ui,gold-ui,shell}/src/**/*.tsx"],
    ignores: ["**/*.test.tsx", "**/*.stories.tsx"],
    plugins: { i18next },
    rules: {
      "i18next/no-literal-string": [
        2,
        { mode: "jsx-only", "jsx-attributes": { include: ["aria-label", "title", "placeholder", "alt"] } },
      ],
      "no-restricted-syntax": [
        2,
        ...DATE_BAN,
        {
          selector: `JSXAttribute[name.name='className'] Literal[value=/${PHYSICAL}/]`,
          message: "Use logical classes (ms/me/ps/pe/start/end/border-s/border-e), not physical left/right.",
        },
        {
          selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=/${PHYSICAL}/]`,
          message: "Use logical classes (ms/me/ps/pe/start/end/border-s/border-e), not physical left/right.",
        },
      ],
    },
  },
);
