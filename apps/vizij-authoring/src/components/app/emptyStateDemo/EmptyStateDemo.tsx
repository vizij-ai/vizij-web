import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VizijRuntimeProvider } from "@vizij/runtime-react";
import { Button } from "../../ui";
import { RuntimeFaceFrame } from "../RuntimeFaceFrame";
import { DemoEmotionRow } from "./DemoEmotionRow";
import { DemoVoicePanel } from "./DemoVoicePanel";
import { useDemoMouseGaze } from "./useDemoMouseGaze";

/** Quori as shipped: its default composition, its active program running
 * from load. */
const DEMO_FACE = "/assets/Quori_Current_Extended.glb";

/** Set on `<html>` while the demo face fills the screen. `styles.css` lifts
 * the page's canvas above the app with it: the face draws on that canvas,
 * which otherwise lies beneath the viewer's panes and covers only the
 * viewer. */
const FULLSCREEN_CLASS = "vizij-demo-fullscreen";

export function EmptyStateDemo() {
  return (
    <VizijRuntimeProvider glb={DEMO_FACE}>
      <EmptyStateDemoBody />
    </VizijRuntimeProvider>
  );
}

/**
 * Whether the demo face fills the screen, and a toggle. The face's frame
 * covers the viewport with CSS, which every browser honours — iPhone Safari
 * has no element Fullscreen API — and, where the browser offers it, the page
 * also enters the browser's fullscreen to hide its chrome, and holds a
 * screen wake lock so a phone showing the face does not dim. Leaving the
 * browser's fullscreen, or pressing Escape, leaves both.
 */
function useDemoFullscreen(): [boolean, () => void] {
  const [fullscreen, setFullscreen] = useState(false);
  const wakeLock = useRef<WakeLockSentinel | null>(null);

  // Keep the screen awake while the face fills it. Taken in the press, where
  // a browser that asks for a gesture sees one, and again whenever the page
  // shows: the browser releases the lock each time the page is hidden.
  const keepAwake = useCallback(() => {
    if (!navigator.wakeLock || document.visibilityState !== "visible") {
      return;
    }
    navigator.wakeLock.request("screen").then(
      (lock) => {
        void wakeLock.current?.release().catch(() => undefined);
        wakeLock.current = lock;
      },
      (error: unknown) => {
        console.warn("[vizij-authoring] the screen wake lock failed", error);
      },
    );
  }, []);

  useEffect(() => {
    if (!fullscreen) {
      return;
    }
    const root = document.documentElement;
    root.classList.add(FULLSCREEN_CLASS);
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setFullscreen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("visibilitychange", keepAwake);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      root.classList.remove(FULLSCREEN_CLASS);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("visibilitychange", keepAwake);
      window.removeEventListener("keydown", onKeyDown);
      void wakeLock.current?.release().catch(() => undefined);
      wakeLock.current = null;
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, [fullscreen, keepAwake]);

  const toggle = useCallback(() => {
    if (fullscreen) {
      setFullscreen(false);
      return;
    }
    // Both requests need the press's user gesture, so they are made here.
    // The browser's fullscreen is best effort: the CSS overlay already
    // fills the viewport.
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    keepAwake();
    setFullscreen(true);
  }, [fullscreen, keepAwake]);

  return [fullscreen, toggle];
}

function EmptyStateDemoBody() {
  const [fullscreen, toggleFullscreen] = useDemoFullscreen();
  // The frame is a new element when it moves to or from the overlay.
  const gazeRef = useDemoMouseGaze(fullscreen);

  const face = (
    <RuntimeFaceFrame
      variant="fill"
      pointerTargetRef={gazeRef}
      overlay={
        <Button
          data-testid="empty-state-demo-fullscreen"
          size="sm"
          variant="secondary"
          className="absolute right-2 top-2 z-10"
          aria-pressed={fullscreen}
          onClick={(event) => {
            // The frame takes presses for gaze; this one is the button's.
            event.stopPropagation();
            toggleFullscreen();
          }}
        >
          {fullscreen ? "Exit full screen" : "Full screen"}
        </Button>
      }
    />
  );

  return (
    <div
      data-testid="empty-state-demo"
      className="flex w-full max-w-xl flex-col items-center gap-3"
    >
      {fullscreen ? (
        // In <body>: an ancestor in the viewer carries a transform, which
        // would make it, not the viewport, what `fixed` covers.
        createPortal(
          <div
            data-testid="empty-state-demo-face"
            className="fixed inset-0 z-[5000] h-[100dvh] w-screen bg-black"
          >
            {face}
          </div>,
          document.body,
        )
      ) : (
        <div
          data-testid="empty-state-demo-face"
          className="h-52 w-full sm:h-60"
        >
          {face}
        </div>
      )}
      <DemoEmotionRow />
      <DemoVoicePanel />
    </div>
  );
}
