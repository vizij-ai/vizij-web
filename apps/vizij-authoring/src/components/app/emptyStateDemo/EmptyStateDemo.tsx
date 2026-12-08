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

/** How the demo fills the screen: the face alone, for a phone, or the face
 * above its emotion buttons and voice panel, for a desktop. */
type FullscreenMode = "face" | "controls";

/**
 * Which way the demo fills the screen, if it does, and the functions to enter
 * and leave. The overlay covers the viewport with CSS, which every browser
 * honours — iPhone Safari has no element Fullscreen API — and, where the
 * browser offers it, the page also enters the browser's fullscreen to hide
 * its chrome, and holds a screen wake lock so a phone showing the face does
 * not dim. Leaving the browser's fullscreen, or pressing Escape, leaves both.
 */
function useDemoFullscreen(): {
  mode: FullscreenMode | null;
  enter: (mode: FullscreenMode) => void;
  exit: () => void;
} {
  const [mode, setMode] = useState<FullscreenMode | null>(null);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const fullscreen = mode !== null;

  // Keep the screen awake while the demo fills it. Taken in the press, where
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
        setMode(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMode(null);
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

  const enter = useCallback(
    (next: FullscreenMode) => {
      // Both requests need the press's user gesture, so they are made here.
      // The browser's fullscreen is best effort: the CSS overlay already
      // fills the viewport.
      void document.documentElement
        .requestFullscreen?.()
        .catch(() => undefined);
      keepAwake();
      setMode(next);
    },
    [keepAwake],
  );
  const exit = useCallback(() => setMode(null), []);

  return { mode, enter, exit };
}

function EmptyStateDemoBody() {
  const { mode, enter, exit } = useDemoFullscreen();
  // The frame is a new element whenever it moves between layouts.
  const gazeRef = useDemoMouseGaze(mode);

  // The frame takes presses for gaze; these are the buttons'.
  const press = (action: () => void) => (event: React.MouseEvent) => {
    event.stopPropagation();
    action();
  };
  const buttons =
    mode === null ? (
      <div className="absolute right-2 top-2 z-10 flex gap-2">
        <Button
          data-testid="empty-state-demo-fullscreen"
          size="sm"
          variant="secondary"
          title="The face alone fills the screen: for a phone"
          onClick={press(() => enter("face"))}
        >
          Full screen
        </Button>
        <Button
          data-testid="empty-state-demo-fullscreen-controls"
          size="sm"
          variant="secondary"
          title="The face fills the screen above its emotion buttons and voice panel"
          onClick={press(() => enter("controls"))}
        >
          With controls
        </Button>
      </div>
    ) : (
      <Button
        data-testid="empty-state-demo-exit-fullscreen"
        size="sm"
        variant="secondary"
        className="absolute right-2 top-2 z-10"
        onClick={press(exit)}
      >
        Exit full screen
      </Button>
    );

  const face = (
    <RuntimeFaceFrame
      variant="fill"
      pointerTargetRef={gazeRef}
      overlay={buttons}
    />
  );
  const controls = (
    <>
      <DemoEmotionRow />
      <DemoVoicePanel />
    </>
  );

  if (mode === null) {
    return (
      <div
        data-testid="empty-state-demo"
        className="flex w-full max-w-xl flex-col items-center gap-3"
      >
        <div
          data-testid="empty-state-demo-face"
          className="h-52 w-full sm:h-60"
        >
          {face}
        </div>
        {controls}
      </div>
    );
  }

  // In <body>: an ancestor in the viewer carries a transform, which would
  // make it, not the viewport, what `fixed` covers.
  return (
    <div data-testid="empty-state-demo">
      {createPortal(
        <div
          data-testid="empty-state-demo-fullscreen-overlay"
          className="fixed inset-0 z-[5000] flex h-[100dvh] w-screen flex-col items-center gap-3 bg-black"
        >
          <div
            data-testid="empty-state-demo-face"
            className="min-h-0 w-full flex-1"
          >
            {face}
          </div>
          {mode === "controls" ? (
            <div className="flex w-full max-w-xl flex-col items-center gap-3 px-4 pb-4">
              {controls}
            </div>
          ) : null}
        </div>,
        document.body,
      )}
    </div>
  );
}
