/// <reference types="vitest/config" />
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "./src") },
  },
  server: {
    // Keep the browser's Host: the API refuses mutations whose Origin differs.
    proxy: { "/api": { target: "http://localhost:8080", changeOrigin: false, ws: true } },
  },
  // Dates format in the same locale and time zone on every machine.
  test: { env: { TZ: "UTC", LC_ALL: "en_US.UTF-8" } },
});
