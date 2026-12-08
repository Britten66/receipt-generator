/*
  COMPONENT TEST: the landing page's video pop-up must not crash the app when
  it goes away. File: components/VideoDialog-unmount.test.jsx

  Bug (Dec 2026): signing in from the landing page swaps it for the
  dashboard. a11y-dialog's destroy() replaces its element with a clone, so
  React then tried to remove a node that was no longer in the page and the
  whole app crashed to a blank screen ("removeChild ... not a child").
*/
import { StrictMode, useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import VideoDialog from "../../layout/VideoDialog";

function Page() {
  const [showLanding, setShowLanding] = useState(true);
  return (
    <div>
      <button type="button" onClick={() => setShowLanding(false)}>Sign in</button>
      {showLanding
        ? <VideoDialog open={false} onClose={() => {}} src="/hero.mp4" poster="/hero-poster.jpg" title="Demo" label="Demo video" />
        : <p>Dashboard</p>}
    </div>
  );
}

describe("Landing Page", () => {
  describe("Video pop-up clean-up", () => {
    it("leaves the page cleanly when the landing page is replaced", () => {
      render(<Page />);
      expect(() => fireEvent.click(screen.getByRole("button", { name: "Sign in" }))).not.toThrow();
      expect(screen.getByText("Dashboard")).toBeInTheDocument();
    });

    it("also in development's Strict Mode, which mounts everything twice (how CI runs the app)", () => {
      render(<StrictMode><Page /></StrictMode>);
      expect(() => fireEvent.click(screen.getByRole("button", { name: "Sign in" }))).not.toThrow();
      expect(screen.getByText("Dashboard")).toBeInTheDocument();
      expect(document.querySelectorAll(".vd").length).toBe(0);
    });
  });
});
