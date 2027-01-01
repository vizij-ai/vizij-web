import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  describe,
  type Runtime,
  type VizijDescription,
  type VizijHandle,
  type VizijOptions,
} from "@vizij/runtime";
import {
  isVizijDrawn,
  onVizijEvent,
  setVizijProgress,
  vizijHandle,
} from "@vizij/render";
import {
  VizijChangeContext,
  VizijRuntimeContext,
  type VizijChangeSource,
  type VizijChanges,
  type VizijRuntimeContextValue,
  type VizijRuntimeStatus,
} from "./context";
import { TweenContext, createTweens, type Tweens } from "./tweens";

/** How often the provider steps the device while the page is hidden, in
 * milliseconds. The browser throttles a hidden page's timers (to about once
 * a second, and less as the page stays hidden) unless it plays audio. */
const HIDDEN_STEP_MS = 10;

/** A face's GLB: a URL to fetch, or its bytes. */
export type VizijSource = string | URL | Blob | ArrayBuffer | Uint8Array;

export interface VizijRuntimeProviderProps {
  /** The face to show. A different source reloads the face in place;
   * `null` shows none: the provider takes its face down, and its children,
   * which stay mounted, see no face (`useOptionalVizijRuntime()` is
   * `null`). */
  glb: VizijSource | null;
  /** The id the face is loaded and shown under; one is derived from
   * React's `useId()` when absent. */
  vizijId?: string;
  /** The load's options (the App handle's `load`), passed through
   * unchanged. Read at each load: a change shows from the next `glb`. */
  options?: VizijOptions;
  /** `true` (default): the provider steps the device, once per animation
   * frame while the page is visible and on a timer while it is hidden.
   * `false`: the device is stopped, and the page steps it
   * (`runtime.step(dtMs)`). */
  run?: boolean;
  children?: ReactNode;
}

interface Loaded {
  status: VizijRuntimeStatus;
  error: Error | null;
  runtime: Runtime | null;
  description: VizijDescription | null;
}

/** The state before a face has loaded, and once it is taken down. */
const NO_FACE: Loaded = {
  status: "loading",
  error: null,
  runtime: null,
  description: null,
};

/** The face shown, and the App it was loaded into. */
interface Shown {
  runtime: Runtime;
  description: VizijDescription;
  app: VizijHandle;
}

/** Take the face shown down: stop its device, unload it, dispose it, and
 * dispose the devices of loads answered after they were abandoned. */
function takeDown(
  current: { current: Shown | null },
  orphans: { current: Shown[] },
  vizijId: string,
  tweens: Tweens,
  setLoaded: (update: (previous: Loaded) => Loaded) => void,
): void {
  const shown = current.current;
  const left = orphans.current;
  orphans.current = [];
  const app = shown?.app ?? left[0]?.app;
  if (!app) return;
  current.current = null;
  tweens.cancelAll();
  shown?.runtime.stop();
  app.unload(vizijId);
  shown?.runtime.dispose();
  for (const orphan of left) orphan.runtime.dispose();
  if (shown)
    setLoaded((previous) => ({
      ...previous,
      runtime: null,
      description: null,
    }));
}

/** `promise`'s outcome, or `undefined` as soon as `signal` aborts first. */
function unlessAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const aborted = () => resolve(undefined);
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", aborted);
        reject(error);
      },
    );
  });
}

/** Resolves `true` once the face is drawn (its `ready` event), or `false`
 * once `signal` aborts first. It sets no deadline: the App reports a face
 * ready after at most ten seconds of drawn frames, whatever holds it back,
 * so only the GPU's pace bounds the wait — and a software GPU compiles a
 * face's pipelines for a minute or more. A hidden page draws nothing, so its
 * face stays loading until the page shows again. */
function drawn(vizijId: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    if (isVizijDrawn(vizijId)) return resolve(true);
    const settle = (result: boolean) => {
      stop();
      signal.removeEventListener("abort", aborted);
      resolve(result);
    };
    const aborted = () => settle(false);
    const stop = onVizijEvent((event) => {
      if (event.type === "ready" && event.instance === vizijId) settle(true);
    });
    signal.addEventListener("abort", aborted);
  });
}

/**
 * One face's lifecycle in React, over `@vizij/runtime`.
 *
 * It fetches the GLB, reads it with `describe`, waits for the page's canvas
 * (`<VizijCanvas>`), loads the face into the App under `vizijId` once its
 * scene is indexed and its device built, and hands its children
 * the face's `Runtime` unwrapped (`useVizijRuntime`). A new `glb` reloads
 * the face under the same id: the previous scene draws until the new one is
 * ready, and the previous `Runtime` is stopped and disposed once the new one
 * exists. Unmounting stops the device, unloads the face and disposes it; a
 * `null` `glb` does the same and keeps the children mounted, so a page whose
 * face comes and goes keeps its tree.
 *
 * Unless `run` is `false`, it steps the device: once per animation frame
 * while the page is visible — one step per drawn frame, each by the time
 * since the previous step — and every {@link HIDDEN_STEP_MS} while it is
 * hidden, where the browser throttles timers and draws nothing. A page
 * shown again keeps that timer until its first animation frame, so the
 * device is never left unstepped between the two.
 *
 * It is the one caller of the runtime's `drainChanges`, whose cursor is one
 * per `Runtime`. While something listens (`useVizijChanges`,
 * `useVizijValues`) it drains once per animation frame and hands each batch
 * to every listener; while nothing does, it does not drain. The runtime
 * holds what is not drained as the latest value per key, so a batch is the
 * net change since the previous drain, however long ago that was. The first
 * batch after a (re)load is the whole store.
 *
 * It reports the face's stages to `@vizij/render` (`setVizijProgress`), for
 * the loading view of the face's slot: the GLB's bytes as they arrive, then
 * its load, then the face's first frame. Unloading the face clears them.
 *
 * Showing the face is the page's `<Vizij>` slot, bound to this provider by
 * `<VizijRuntimeFace>`.
 */
export function VizijRuntimeProvider({
  glb,
  vizijId: givenId,
  options,
  run = true,
  children,
}: VizijRuntimeProviderProps): ReactNode {
  const derivedId = useId();
  const vizijId = givenId ?? derivedId;
  const [loaded, setLoaded] = useState<Loaded>(NO_FACE);
  const [behaviorError, setBehaviorError] = useState<string | undefined>();

  const latest = useRef({ glb, options });
  latest.current = { glb, options };
  /** The face's live `Runtime`: set as soon as its load resolves. */
  const current = useRef<Shown | null>(null);
  /** Loads and teardowns, one at a time and in order. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  /** How many loads this provider has asked of the App, so a load that
   * finishes after being abandoned can tell whether a later one followed. */
  const started = useRef(0);
  /** The load the App has not answered yet: what a teardown unloads to
   * cancel it, since the queue no longer waits for it once abandoned. */
  const inFlight = useRef<{ app: VizijHandle; vizijId: string } | null>(null);
  /** Devices of loads answered after they were abandoned, whose faces the
   * App may still show: freed once a later load replaces them, or at
   * teardown, since a device is disposed only once its face is gone. */
  const orphans = useRef<Shown[]>([]);
  // An invalid replacement can fail before the App answers the prior load.
  // In that case its late answer becomes the face shown after the failure.
  const failedInstance = useRef<string | null>(null);
  const listeners = useRef(new Set<(changes: VizijChanges) => void>());
  const source = useMemo<VizijChangeSource>(
    () => ({
      subscribe(listener) {
        listeners.current.add(listener);
        return () => {
          listeners.current.delete(listener);
        };
      },
    }),
    [],
  );
  const tweens = useMemo(createTweens, []);

  /** Whether the provider is mounted, for a load answered after it was
   * abandoned. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Unmounting, or moving to another id, takes the face down.
  useEffect(
    () => () => {
      failedInstance.current = null;
      // A load still under way is cancelled now: the App rejects it, rather
      // than leaving the teardown to wait for an answer that may be slow.
      inFlight.current?.app.unload(inFlight.current.vizijId);
      queue.current = queue.current
        .then(() => takeDown(current, orphans, vizijId, tweens, setLoaded))
        .finally(() => setVizijProgress(vizijId, null));
    },
    [vizijId, tweens],
  );

  const glbKey = glb instanceof URL ? glb.href : glb;
  useEffect(() => {
    const load = new AbortController();
    const cancelled = () => load.signal.aborted;
    queue.current = queue.current.then(async () => {
      if (cancelled()) return;
      failedInstance.current = null;
      const face = latest.current.glb;
      if (face === null) {
        // No face: cancel a load still under way, and take down the one
        // shown, if any.
        inFlight.current?.app.unload(inFlight.current.vizijId);
        takeDown(current, orphans, vizijId, tweens, setLoaded);
        setLoaded(NO_FACE);
        setVizijProgress(vizijId, null);
        return;
      }
      setLoaded((previous) => ({
        ...previous,
        status: "loading",
        error: null,
      }));
      try {
        const bytes = await bytesOf(face, (loaded, total) => {
          if (!cancelled()) {
            setVizijProgress(vizijId, { stage: "fetch", loaded, total });
          }
        });
        if (cancelled()) return;
        setVizijProgress(vizijId, { stage: "load" });
        const description = await describe(bytes);
        if (cancelled()) return;
        const app = await vizijHandle();
        if (cancelled()) return;
        const mine = ++started.current;
        const loading = app.load(vizijId, bytes, latest.current.options);
        inFlight.current = { app, vizijId };
        const answered = () => {
          if (started.current === mine) inFlight.current = null;
        };
        loading.then(answered, answered);
        // The queue waits for the load only until it is cancelled, so a slow
        // load holds up neither the next load, which replaces it in the App,
        // nor a teardown, which unloads it.
        const next = await unlessAborted(loading, load.signal);
        if (next === undefined) {
          abandon(loading, mine, app, description);
          return;
        }
        setVizijProgress(vizijId, { stage: "draw" });
        const previous = current.current;
        current.current = { runtime: next, app, description };
        // A load of the content already shown hands back the device showing
        // it, which stays live.
        if (previous && previous.runtime !== next) {
          tweens.cancelAll();
          previous.runtime.stop();
          previous.runtime.dispose();
        }
        // This load replaced the faces of loads answered after they were
        // abandoned.
        const replaced = orphans.current;
        orphans.current = [];
        for (const orphan of replaced) {
          if (orphan.runtime !== next) orphan.runtime.dispose();
        }
        setLoaded((state) => ({ ...state, runtime: next, description }));
        if (!(await drawn(vizijId, load.signal))) return;
        setLoaded((state) => ({ ...state, status: "ready" }));
      } catch (error) {
        if (cancelled()) return;
        failedInstance.current = vizijId;
        adoptAfterFailure();
        const failure =
          error instanceof Error ? error : new Error(String(error));
        setVizijProgress(vizijId, { stage: "failed", error: failure });
        setLoaded((state) => ({ ...state, status: "error", error: failure }));
      }
    });
    // The App answers loads in order. When the latest request has failed,
    // follow the last successful answer even if it came after the error.
    function adoptAfterFailure() {
      const showing = orphans.current.pop();
      if (showing) {
        for (const orphan of orphans.current) orphan.runtime.dispose();
        orphans.current = [];
        const previous = current.current;
        current.current = showing;
        if (previous) {
          tweens.cancelAll();
          previous.runtime.stop();
          previous.runtime.dispose();
        }
        setLoaded((state) => ({
          ...state,
          runtime: showing.runtime,
          description: showing.description,
        }));
      }
    }
    /** A load abandoned unanswered that the App answers after all: its
     * device is this provider's to free. When the provider shows no face
     * any more, its face is taken down and its device freed at once.
     * Otherwise the App shows its face until the load queued after it
     * replaces it, so its device is kept until then: unloading first would
     * blank the instance, and a device is disposed only once its face is
     * gone. */
    function abandon(
      loading: Promise<Runtime>,
      mine: number,
      app: VizijHandle,
      description: VizijDescription,
    ) {
      loading.then(
        (stale) => {
          if (current.current?.runtime === stale) return;
          stale.stop();
          const wanted = mounted.current && latest.current.glb !== null;
          if (wanted) {
            orphans.current.push({ runtime: stale, app, description });
            if (failedInstance.current === vizijId) adoptAfterFailure();
            return;
          }
          if (started.current === mine) app.unload(vizijId);
          stale.dispose();
        },
        () => undefined,
      );
    }
    return () => {
      load.abort();
    };
  }, [vizijId, glbKey, tweens]);

  const { runtime } = loaded;

  // The device's pace: a step per animation frame while the page is
  // visible, a timer while it is hidden.
  useEffect(() => {
    if (!runtime) return;
    runtime.stop();
    if (!run) return;
    let last = performance.now();
    let frame: number | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    const fail = (error: unknown) => {
      stopPacing();
      if (current.current?.runtime !== runtime) return;
      setLoaded((state) => ({
        ...state,
        status: "error",
        error: error instanceof Error ? error : new Error(String(error)),
      }));
    };
    const step = () => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      if (dt <= 0) return;
      try {
        runtime.step(dt);
      } catch (error) {
        fail(error);
      }
    };
    const onFrame = () => {
      // The page draws again: the hidden timer has done its part.
      if (timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
      step();
      frame = requestAnimationFrame(onFrame);
    };
    const follow = () => {
      if (document.visibilityState === "hidden") {
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = undefined;
        timer ??= setInterval(step, HIDDEN_STEP_MS);
      } else {
        frame ??= requestAnimationFrame(onFrame);
      }
    };
    function stopPacing() {
      document.removeEventListener("visibilitychange", follow);
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (timer !== undefined) clearInterval(timer);
      frame = undefined;
      timer = undefined;
    }
    follow();
    document.addEventListener("visibilitychange", follow);
    return stopPacing;
  }, [runtime, run]);

  // The device's standing behavior error, followed until it is disposed.
  useEffect(() => {
    if (!runtime) return;
    let following = true;
    setBehaviorError(runtime.behaviorError);
    void (async () => {
      try {
        while (following) {
          const next = await runtime.behaviorErrorChanged();
          if (following) setBehaviorError(next);
        }
      } catch {
        // The device is gone.
      }
    })();
    return () => {
      following = false;
    };
  }, [runtime]);

  // The one drain of the face's store, per animation frame while something
  // listens. What nobody reads stays in the runtime as one value per key.
  useEffect(() => {
    const drain = () => {
      const live = current.current?.runtime;
      if (!live) return;
      const changes = live.drainChanges();
      if (Object.keys(changes).length > 0) {
        for (const listener of listeners.current) listener(changes);
      }
    };
    let frame = requestAnimationFrame(function onFrame() {
      if (listeners.current.size > 0) drain();
      frame = requestAnimationFrame(onFrame);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const shown = glb !== null;
  const value = useMemo<VizijRuntimeContextValue | null>(
    () => (shown ? { vizijId, behaviorError, ...loaded } : null),
    [shown, vizijId, behaviorError, loaded],
  );

  return (
    <VizijRuntimeContext.Provider value={value}>
      <VizijChangeContext.Provider value={source}>
        <TweenContext.Provider value={tweens}>{children}</TweenContext.Provider>
      </VizijChangeContext.Provider>
    </VizijRuntimeContext.Provider>
  );
}

/** The GLB's bytes; a URL is fetched, with `progress` told the bytes
 * received so far and the total, `null` while it is unknown. */
async function bytesOf(
  glb: VizijSource,
  progress: (loaded: number, total: number | null) => void,
): Promise<Uint8Array> {
  if (glb instanceof Uint8Array) return glb;
  if (glb instanceof ArrayBuffer) return new Uint8Array(glb);
  if (glb instanceof Blob) return new Uint8Array(await glb.arrayBuffer());
  const response = await fetch(String(glb));
  if (!response.ok) {
    throw new Error(`Fetching ${String(glb)}: ${response.status}`);
  }
  let total = declaredLength(response);
  progress(0, total);
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    progress(bytes.byteLength, total);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    // A body longer than its declared length was declared compressed.
    if (total !== null && loaded > total) total = null;
    progress(loaded, total);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The byte count a response announces for its body: `Content-Length`,
 * unless a `Content-Encoding` says it counts the compressed bytes. */
function declaredLength(response: Response): number | null {
  const encoding = response.headers.get("Content-Encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return null;
  const length = Number(response.headers.get("Content-Length") ?? NaN);
  return Number.isFinite(length) && length > 0 ? length : null;
}
