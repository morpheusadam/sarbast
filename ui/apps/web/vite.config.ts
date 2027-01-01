import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, type PluginOption } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { featureCheck } from "./feature-check.ts";
import { ocrAssets } from "./ocr-assets.ts";

const MODES = ["mock", "web", "tauri", "sotun"] as const;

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
 * One app, four modes (Frontend-Plan §5):
 * - mock:  MockTransport, no backend needed (`pnpm dev`).
 * - web:   HttpTransport + PWA (service worker, offline shell).
 * - tauri: TauriTransport stub, no service worker. The Tauri shell itself is deferred.
 * - sotun: SotunTransport against a real sarbast-server (login gate, no service worker); `/api` is proxied to
 *          SARBAST_API_ORIGIN (default http://127.0.0.1:8700) so the session cookie stays same-origin.
 */
export default defineConfig(({ mode }) => {
  const appMode = (MODES as readonly string[]).includes(mode) ? mode : "mock";
  const plugins: PluginOption[] = [
    modeGuard(mode),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    featureCheck(),
    ocrAssets(),
  ];
  // Always registered so `virtual:pwa-register` resolves; only the web mode emits a service worker.
  plugins.push(
    VitePWA({
      disable: appMode !== "web",
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["icon.svg", "feature-check.js"],
      manifest: {
        name: "Zmeryar Desktop",
        short_name: "Zmeryar Desktop",
        description: "Books for shops",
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
        // the OCR and speech engines are large and only fetched on first use: cached then, never precached
        globIgnores: ["ocr/**", "assets/vosk-*.js"],
        // the app itself must be there offline; it is above the 2 MiB default
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\/ocr\//,
            handler: "CacheFirst",
            options: { cacheName: "sarbast-ocr", expiration: { maxEntries: 12 } },
          },
          {
            urlPattern: /\/assets\/vosk-/,
            handler: "CacheFirst",
            options: { cacheName: "sarbast-voice", expiration: { maxEntries: 2 } },
          },
        ],
        navigateFallback: "/index.html",
        // the customer page is the server's own, not this app
        navigateFallbackDenylist: [/^\/c\//],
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
    server: {
      port: 5173,
      ...(appMode === "sotun"
        ? {
            proxy: {
              "/api": { target: process.env.SARBAST_API_ORIGIN ?? "http://127.0.0.1:8700", changeOrigin: false },
              "^/c/": { target: process.env.SARBAST_API_ORIGIN ?? "http://127.0.0.1:8700", changeOrigin: false },
            },
          }
        : {}),
    },
    preview: { port: 4173 },
  };
});
