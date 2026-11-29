import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Served by src/server.ts under /next/, beside v1's Shell at /.
export default defineConfig({
  base: "/next/",
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
  server: { proxy: { "/api": "http://127.0.0.1:7374", "/ws2": { target: "ws://127.0.0.1:7374", ws: true } } },
});
