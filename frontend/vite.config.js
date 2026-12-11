import process from "node:process";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

/*
  site-config.json: the Supabase project URL for the static pages in public/
  (the voice waitlist form on /voice-invoicing calls the waitlist function).
  The React app gets it from VITE_SUPABASE_URL at build time; the static
  pages are plain HTML, so they fetch it from this file instead. It is made
  at build time from the same variable, so the URL is never written into the
  repo. In dev the server answers the same path.
*/
function siteConfig(env) {
  const body = () => JSON.stringify({ supabaseUrl: env.VITE_SUPABASE_URL || "" });
  return {
    name: "site-config",
    configureServer(server) {
      server.middlewares.use("/site-config.json", (req, res) => {
        res.setHeader("Content-Type", "application/json");
        res.end(body());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "site-config.json", source: body() });
    },
  };
}

export default defineConfig(({ mode }) => {
  // loadEnv also picks up VITE_ variables set in the environment (Cloudflare).
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    plugins: [react(), siteConfig(env)],
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: "./src/tests/setup.js",
      include: ["src/__tests__/**/*.test.{js,jsx,ts,tsx}"],
    },
  };
});
