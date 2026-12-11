import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function prefersReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

// The hero demo loops for well over 5 seconds, so WCAG 2.2.2 needs a way to
// stop it. People who ask the OS for reduced motion get the still poster and
// can opt in with the button instead of having motion start on its own.
// onExpand, if given, opens the full-size pop-up when the video is clicked.
// The phone clip further down the page uses the same player with its own
// file, name and speed.
export default function HeroVideo({
  onExpand,
  src = "/hero.mp4",
  poster = "/hero-poster.jpg",
  name = "demo video",
  videoClassName = "lv2-hero-video",
  toggleClassName = "lv2-hero-video-toggle",
  rate = 0.75,
}) {
  const videoRef = useRef(null);
  const [paused, setPaused] = useState(prefersReducedMotion);
  // The file loads only once the player is near the screen, so it never
  // competes with the headline and button for the first paint. Browsers
  // without IntersectionObserver (and tests) load it straight away.
  const [nearScreen, setNearScreen] = useState(() => typeof IntersectionObserver === "undefined");
  // Paused by us for being off screen (resumed when back), as opposed to
  // paused by the person (left paused).
  const autoPaused = useRef(false);
  const userPaused = useRef(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNearScreen(true);
        if (autoPaused.current && !userPaused.current && !prefersReducedMotion()) {
          autoPaused.current = false;
          video.play?.()?.catch?.(() => setPaused(true));
        }
      } else if (!video.paused) {
        // Off screen: stop decoding frames nobody can see.
        autoPaused.current = true;
        video.pause?.();
      }
    }, { rootMargin: "200px 0px" });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !nearScreen || prefersReducedMotion()) return;
    // play() is called here instead of the autoPlay attribute so a blocked
    // autoplay (low power mode, browser policy) leaves the button showing the
    // real state rather than claiming the video is playing.
    const attempt = video.play?.();
    if (attempt && typeof attempt.catch === "function") {
      attempt.catch(() => setPaused(true));
    }
  }, [nearScreen]);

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
      userPaused.current = false;
      const attempt = video.play?.();
      if (attempt && typeof attempt.catch === "function") attempt.catch(() => setPaused(true));
    } else {
      userPaused.current = true;
      video.pause?.();
    }
  }

  return (
    <>
      {/* Decorative: muted, no captions needed, so it is hidden from screen
          readers. The two buttons below stay in the accessibility tree. */}
      <video
        ref={videoRef}
        className={videoClassName}
        src={nearScreen ? src : undefined}
        poster={poster}
        muted
        loop
        playsInline
        preload={nearScreen ? "metadata" : "none"}
        aria-hidden="true"
        onLoadedMetadata={(e) => { e.currentTarget.playbackRate = rate; }}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
      />
      {/* Clicking the video opens it full size. Sits under the pause icon. */}
      {onExpand && (
        <button
          type="button"
          className="lv2-hero-video-open"
          onClick={onExpand}
          aria-label="Watch the demo full size"
        />
      )}
      {/* Icon only, top right. The icon and the name change together: it
          shows Pause while the video plays and Play while it is stopped. */}
      <button
        type="button"
        className={toggleClassName}
        onClick={toggle}
        aria-label={paused ? `Play ${name}` : `Pause ${name}`}
      >
        {paused
          ? <Play size={18} strokeWidth={2} fill="currentColor" aria-hidden="true" />
          : <Pause size={18} strokeWidth={2} fill="currentColor" aria-hidden="true" />}
      </button>
    </>
  );
}
