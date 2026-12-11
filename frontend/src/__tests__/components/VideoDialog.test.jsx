/*
  ══════════════════════════════════════════════════════════════════════════════
  COMPONENT TEST: VideoDialog, HeroVideo and FloatingCurrency (landing hero)
  File: components/VideoDialog.test.jsx
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS:
  ─────────────────
  The demo video pop-up uses a11y-dialog, the same library as the First Sip
  salon concept. If the parent's open state and the library drift apart, the
  pop-up can stay open with no way out, or keep playing after it closes.
  The floating currency is decoration and must stay out of screen readers.

  WHAT WE VERIFY:
  ───────────────
  1. Closed: the dialog is hidden from assistive tech
  2. Open: it shows as a labelled modal dialog
  3. The close button calls onClose
  4. Escape calls onClose
  5. Closing pauses the video
  6. The video has controls and an accessible name
  7. The hero pause control is icon only, and its name follows the state
  8. Clicking the hero video opens the pop-up
  9. FloatingCurrency is aria-hidden with 16 symbols
  ══════════════════════════════════════════════════════════════════════════════
*/

import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import VideoDialog from "../../layout/VideoDialog";
import FloatingCurrency from "../../layout/FloatingCurrency";
import HeroVideo from "../../layout/HeroVideo";

function renderDialog(open, onClose = vi.fn()) {
  const utils = render(
    <VideoDialog open={open} onClose={onClose} src="/hero.mp4" poster="/hero-poster.jpg" title="InvoicePrepper in action" label="Demo video" />
  );
  return { ...utils, onClose };
}

describe("Landing Page", () => {
  beforeEach(() => {
    // jsdom has no media playback
    window.HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
    window.HTMLMediaElement.prototype.pause = vi.fn();
  });

  describe("Demo video pop-up", () => {
    it("is hidden while closed", () => {
      renderDialog(false);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("opens as a labelled modal dialog", () => {
      renderDialog(true);
      const dialog = screen.getByRole("dialog", { name: "InvoicePrepper in action" });
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).not.toHaveAttribute("aria-hidden", "true");
    });

    it("calls onClose from the close button", () => {
      const { onClose } = renderDialog(true);
      fireEvent.click(screen.getByRole("button", { name: "Close video" }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("calls onClose on Escape", () => {
      const { onClose } = renderDialog(true);
      // a11y-dialog listens on the dialog itself, where focus is while it is open
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
      expect(onClose).toHaveBeenCalled();
    });

    it("pauses the video when it closes", () => {
      const { rerender, onClose } = renderDialog(true);
      act(() => {
        rerender(<VideoDialog open={false} onClose={onClose} src="/hero.mp4" poster="/hero-poster.jpg" title="InvoicePrepper in action" label="Demo video" />);
      });
      expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    });

    it("gives the video controls and a name", () => {
      renderDialog(true);
      const video = document.querySelector(".vd-video");
      expect(video).toHaveAttribute("controls");
      expect(video).toHaveAttribute("aria-label", "Demo video");
    });
  });

  describe("Hero video controls", () => {
    it("shows a pause icon with no visible word, named for screen readers", () => {
      render(<HeroVideo />);
      const toggle = screen.getByRole("button", { name: "Pause demo video" });
      expect(toggle.textContent).toBe("");
    });

    it("pauses on click, then offers Play", () => {
      const { container } = render(<HeroVideo />);
      const video = container.querySelector("video");
      // jsdom never plays media, so report it as playing for this test
      Object.defineProperty(video, "paused", { configurable: true, get: () => false });
      fireEvent.click(screen.getByRole("button", { name: "Pause demo video" }));
      expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
      fireEvent.pause(video);
      expect(screen.getByRole("button", { name: "Play demo video" })).toBeInTheDocument();
    });

    it("opens the full-size pop-up when the video is clicked", () => {
      const onExpand = vi.fn();
      render(<HeroVideo onExpand={onExpand} />);
      fireEvent.click(screen.getByRole("button", { name: "Watch the demo full size" }));
      expect(onExpand).toHaveBeenCalledTimes(1);
    });

    it("has no full-size button when no pop-up is wired up", () => {
      render(<HeroVideo />);
      expect(screen.queryByRole("button", { name: "Watch the demo full size" })).toBeNull();
    });

    it("loads the file only near the screen, and pauses off screen until it's back", () => {
      const watchers = [];
      window.IntersectionObserver = class { constructor(cb) { this.cb = cb; watchers.push(this); } observe() {} disconnect() {} };
      try {
        const { container } = render(<HeroVideo src="/clips/hero-dashboard.mp4" />);
        const video = container.querySelector("video");
        expect(video.getAttribute("src")).toBeNull();
        expect(video.getAttribute("preload")).toBe("none");
        act(() => watchers[0].cb([{ isIntersecting: true }]));
        expect(video.getAttribute("src")).toBe("/clips/hero-dashboard.mp4");
        Object.defineProperty(video, "paused", { configurable: true, get: () => false });
        window.HTMLMediaElement.prototype.pause.mockClear();
        window.HTMLMediaElement.prototype.play.mockClear();
        act(() => watchers[0].cb([{ isIntersecting: false }]));
        expect(window.HTMLMediaElement.prototype.pause).toHaveBeenCalled();
        act(() => watchers[0].cb([{ isIntersecting: true }]));
        expect(window.HTMLMediaElement.prototype.play).toHaveBeenCalled();
      } finally {
        delete window.IntersectionObserver;
      }
    });

    it("plays the phone clip with its own file and name", () => {
      const { container } = render(
        <HeroVideo src="/clips/phone-dashboard.mp4" poster="/clips/phone-dashboard-poster.jpg" name="phone demo video" rate={1} />
      );
      const video = container.querySelector("video");
      expect(video.getAttribute("src")).toBe("/clips/phone-dashboard.mp4");
      expect(video.getAttribute("poster")).toBe("/clips/phone-dashboard-poster.jpg");
      expect(video.muted).toBe(true);
      expect(screen.getByRole("button", { name: "Pause phone demo video" })).toBeInTheDocument();
    });
  });

  describe("Floating currency", () => {
    it("is decorative and hidden from screen readers", () => {
      const { container } = render(<FloatingCurrency />);
      const layer = container.querySelector(".fc-layer");
      expect(layer).toHaveAttribute("aria-hidden", "true");
      expect(layer.querySelectorAll(".fc-item")).toHaveLength(16);
    });
  });
});
