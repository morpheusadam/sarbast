import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type PluginOption } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { featureCheck } from "./feature-check.ts";

const MODES = ["mock", "web", "tauri"] as const;

/**
 * Fails a real build in an unknown mode, so a bare `vite build` never ships the mock backend.
 * Tools that only load this config (knip, Storybook) are not affected; Storybook always renders on MockTransport.
 */
function modeGuard(mode: string): PluginOption {
  return {
    name: "sarbast:mode-guard",
    apply: (_config, env) => env.command === "build" && !process.argv.some((arg) => /storybook/i.test(arg)),
    buildStart() {
      if (!(MODES as readonly string[]).includes(mode)) {
        this.error(`Unknown mode "${mode}"; use one of ${MODES.join(", ")}`);
      }
    },
  };
}

/**
 * One app, three modes (Frontend-Plan §5):
 * - mock:  MockTransport, no backend needed (`pnpm dev`).
 * - web:   HttpTransport + PWA (service worker, offline shell).
 * - tauri: TauriTransport stub, no service worker. The Tauri shell itself is deferred.
 */
export default defineConfig(({ mode }) => {
  const appMode = (MODES as readonly string[]).includes(mode) ? mode : "mock";
  const plugins: PluginOption[] = [
    modeGuard(mode),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    featureCheck(),
  ];
  // Always registered so `virtual:pwa-register` resolves; only the web mode emits a service worker.
  plugins.push(
    VitePWA({
      disable: appMode !== "web",
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["icon.svg", "feature-check.js"],
      manifest: {
        name: "Sarbast",
        short_name: "Sarbast",
        description: "Accounting for gold shops",
        lang: "fa",
        dir: "rtl",
        start_url: "/",
        display: "standalone",
        theme_color: "#1d2a44",
        background_color: "#fcfbf8",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,woff2}"],
        navigateFallback: "/index.html",
      },
    }),
  );
  return {
    plugins,
    build: {
      target: ["chrome111", "safari16.4", "firefox128"],
      cssTarget: ["chrome111", "safari16.4", "firefox128"],
      sourcemap: true,
      emptyOutDir: true,
    },
    server: { port: 5173 },
    preview: { port: 4173 },
  };
});
