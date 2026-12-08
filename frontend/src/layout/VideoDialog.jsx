import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import A11yDialog from "a11y-dialog";
import { X } from "lucide-react";
import "./VideoDialog.css";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/*
  Full-size demo video in a pop-up. Same library and markup as the First Sip
  salon concept's booking pop-up: a11y-dialog (MIT) traps focus inside, closes
  on Escape or a click on the dark overlay, and puts focus back on the button
  that opened it. It adds role="dialog" and aria-modal itself.

  The parent owns `open`; closing from inside (Escape, overlay, X) calls
  onClose so the parent's state stays in step.
*/
export default function VideoDialog({ open, onClose, src, poster, title, label }) {
  const containerRef = useRef(null);
  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    const dialog = new A11yDialog(containerRef.current);
    dialogRef.current = dialog;
    const handleShow = () => {
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = 0;
      // People who ask their system for less motion press play themselves.
      const reduce = typeof window.matchMedia === "function" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
      if (!reduce) video.play?.()?.catch?.(() => {});
    };
    const handleHide = () => {
      videoRef.current?.pause?.();
      onCloseRef.current?.();
    };
    dialog.on("show", handleShow);
    dialog.on("hide", handleHide);
    return () => {
      dialog.off("show", handleShow);
      dialog.off("hide", handleHide);
      // Not dialog.destroy(): it replaces this element with a clone, but React
      // still owns the original. In development's Strict Mode (mount, unmount,
      // mount) that left React holding a detached node, and leaving the
      // landing page (signing in) crashed the app with "removeChild ... not a
      // child". So do the useful half of destroy() by hand: close it if open
      // and remove the one document listener a11y-dialog added.
      if (dialog.shown) dialog.hide();
      document.removeEventListener("click", dialog.handleTriggerClicks, true);
      dialogRef.current = null;
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.shown) dialog.show();
    if (!open && dialog.shown) dialog.hide();
  }, [open]);

  return createPortal(
    <div className="vd" ref={containerRef} aria-labelledby="vd-title" aria-hidden="true">
      <div className="vd-overlay" data-a11y-dialog-hide />
      <div className="vd-content" role="document">
        <div className="vd-head">
          <h2 id="vd-title" className="vd-title">{title}</h2>
          <button type="button" className="vd-close" data-a11y-dialog-hide aria-label="Close video">
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <video
          ref={videoRef}
          className="vd-video"
          src={src}
          poster={poster}
          controls
          muted
          playsInline
          preload="none"
          aria-label={label}
        />
      </div>
    </div>,
    document.body
  );
}
