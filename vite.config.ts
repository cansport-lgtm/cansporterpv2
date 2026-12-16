import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon-v3.png", "pwa-192x192-v3.png", "pwa-512x512-v3.png"],
      manifest: {
        name: "Cansport ERP",
        short_name: "Cansport ERP",
        description: "Enterprise Resource Planning System for Cansport Global Industries",
        theme_color: "#0d2a17",
        background_color: "#0d2a17",
        display: "standalone",
        orientation: "portrait",
        scope: "/",
        start_url: "/",
        icons: [
          {
            src: "pwa-192x192-v3.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512-v3.png",
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: "pwa-512x512-v3.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2}"],
        // Excel / Word form printing (Manual Forms): loaded on first use, not pre-cached on every device.
        globIgnores: ["**/exceljs*.js", "**/docx-preview*.js"],
        // Adds Web Push `push`/`notificationclick` handling to the generated
        // service worker without switching off the generateSW strategy —
        // see public/push-sw.js and docs/SYSTEM_NOTIFICATIONS.md.
        importScripts: ["push-sw.js"],
        // App bundle currently builds to ~8 MiB on Vercel; raise the cap until
        // route-level code splitting (React.lazy) lands. Below this the PWA
        // plugin aborts the build.
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/~oauth/, /^\/api\//],
        runtimeCaching: [
          {
            // Always check network for the app shell so new deploys are picked up
            urlPattern: ({ request }) => request.mode === "navigate",
            handler: "NetworkFirst",
            options: {
              cacheName: "html-cache",
              networkTimeoutSeconds: 5,
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24, // 1 day
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            // Live data (REST) and auth must never be served from a stale
            // cache — financial reports (P&L, GL, Sales) would otherwise show
            // outdated numbers for up to 24h. Always go to the network.
            urlPattern: /^https:\/\/ojejlhnthhdvgbgpsgvi\.supabase\.co\/(rest|auth|realtime)\/.*/i,
            handler: "NetworkOnly",
            options: {
              cacheName: "supabase-live",
            },
          },
          {
            // Non-data Supabase assets (e.g. Storage objects) can still be cached.
            urlPattern: /^https:\/\/ojejlhnthhdvgbgpsgvi\.supabase\.co\/storage\/.*/i,
            handler: "NetworkFirst",
            options: {
              cacheName: "supabase-storage-cache",
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24, // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
