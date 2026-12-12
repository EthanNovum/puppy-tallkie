import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser talks to Supabase directly (Auth + Postgres + Edge Functions),
// so there is no local API proxy in the cloud version.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  build: {
    outDir: "dist",
  },
});
