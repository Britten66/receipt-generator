import { useEffect, useRef, useState } from "react";
import { Pause } from "lucide-react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function prefersReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

// The hero demo loops for well over 5 seconds, so WCAG 2.2.2 needs a way to
// stop it. People who ask the OS for reduced motion get the still poster and
// can opt in with the button instead of having motion start on its own.
export default function HeroVideo() {
  const videoRef = useRef(null);
  const [paused, setPaused] = useState(prefersReducedMotion);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || prefersReducedMotion()) return;
    // play() is called here instead of the autoPlay attribute so a blocked
    // autoplay (low power mode, browser policy) leaves the button showing the
    // real state rather than claiming the video is playing.
    const attempt = video.play?.();
    if (attempt && typeof attempt.catch === "function") {
      attempt.catch(() => setPaused(true));
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(REDUCED_MOTION_QUERY);
    // If someone turns on reduced motion while the page is open, stop the video.
    const onChange = (e) => {
      if (e.matches) videoRef.current?.pause?.();
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  function toggle() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      const attempt = video.play?.();
      if (attempt && typeof attempt.catch === "function") attempt.catch(() => setPaused(true));
    } else {
      video.pause?.();
    }
  }

  return (
    <>
      {/* Decorative: muted, no captions needed, so it is hidden from screen
          readers. The pause control below stays in the accessibility tree. */}
      <video
        ref={videoRef}
        className="lv2-hero-video"
        src="/hero.mp4"
        poster="/hero-poster.jpg"
        muted
        loop
        playsInline
        preload="metadata"
        aria-hidden="true"
        onLoadedMetadata={(e) => { e.currentTarget.playbackRate = 0.75; }}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
      />
      {/* A toggle with a fixed name and aria-pressed, per the ARIA toggle
          button pattern: assistive tech hears "Pause demo video, pressed" while
          it is stopped. The visible word stays "Pause" so it always matches the
          spoken name (voice control users can say "click Pause"), and the
          pressed state is shown by inverting the button colors. */}
      <button
        type="button"
        className="lv2-hero-video-toggle"
        onClick={toggle}
        aria-label="Pause demo video"
        aria-pressed={paused}
      >
        <Pause size={12} strokeWidth={2.5} aria-hidden="true" />
        <span aria-hidden="true">Pause</span>
      </button>
    </>
  );
}
