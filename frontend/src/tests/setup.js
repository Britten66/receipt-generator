// Shared test setup. Adds the jest-dom matchers (toBeInTheDocument,
// toHaveAccessibleName and friends) so component tests can assert on what a
// user or screen reader would actually get, not on implementation details.
import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// With globals on, RTL usually cleans up by itself, but being explicit keeps
// one test's DOM from leaking into the next if that ever changes.
afterEach(() => cleanup());

// jsdom has no matchMedia. Components read it for pointer type and reduced
// motion, so give them a quiet default instead of crashing.
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  });
}
