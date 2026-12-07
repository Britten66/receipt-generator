import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

/*
  vitest.config.js: separate from vite.config.js so the production build
  config stays clean. jsdom gives us a browser-like DOM for the component
  tests and for the CSS setProperty checks.

  The include pattern has to cover .jsx. It used to stop at {js,ts}, which
  meant none of the React component suites ever ran, locally or in CI.
*/
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/__tests__/**/*.test.{js,jsx,ts,tsx}"],
    setupFiles: ["allure-vitest/setup", "./src/tests/setup.js"],
    reporters: [
      "verbose",
      ["allure-vitest/reporter", { resultsDir: "./allure-results" }],
    ],
  },
});
