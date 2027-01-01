// @vitest-environment jsdom
import { StrictMode, useEffect } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ValueJSON } from "@vizij/runtime";
// `vi.mock` is hoisted above these imports: the package sees the stand-ins.
import {
  VizijRuntimeFace,
  VizijRuntimeProvider,
  useAnimateValue,
  useOptionalVizijRuntime,
  useVizijChanges,
  useVizijRuntime,
  useVizijValues,
  type VizijChanges,
} from "../index";

/** A stand-in for `@vizij/runtime`'s `Runtime`: a store with a change cursor. */
class FakeRuntime {
  store: Record<string, ValueJSON> = {};
  private changes: Record<string, ValueJSON | null> | null = null;
  running = false;
  behaviorError: string | undefined = undefined;
  writes: Array<[string, ValueJSON]> = [];
  run = vi.fn(() => {
    this.running = true;
    return new Promise<void>(() => undefined);
  });
  step = vi.fn();
  drains = 0;
  stop = vi.fn(() => {
    this.running = false;
  });
  dispose = vi.fn();
  constructor(initial: Record<string, ValueJSON> = {}) {
    this.store = { ...initial };
  }
  readValues(paths: string[]) {
    return Object.fromEntries(paths.map((p) => [p, this.store[p] ?? null]));
  }
  setValue(path: string, value: ValueJSON) {
    this.writes.push([path, value]);
    this.store[path] = value;
    this.changes = { ...(this.changes ?? {}), [path]: value };
  }
  drainChanges() {
    this.drains += 1;
    // The first drain is the whole store, as the runtime's is.
    const drained = this.changes ?? { ...this.store };
    this.changes = {};
    return drained;
  }
  behaviorErrorChanged() {
    return new Promise<string | undefined>(() => undefined);
  }
  /** Keys the store declares without holding a value, with their meta. */
  declared: Record<string, Record<string, unknown>> = {};
  async listKeys(prefix = "") {
    return Object.entries(this.declared)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, __meta]) => ({ path, __meta }));
  }
}

const runtime = vi.hoisted(() => ({ describe: vi.fn() }));
vi.mock("@vizij/runtime", () => runtime);
/** The App's handle, as `@vizij/render` hands it out once mounted. */
const app = vi.hoisted(() => ({ load: vi.fn(), unload: vi.fn() }));
/** The page's canvas: whether each face is drawn, and who listens to the
 * App's events. */
const page = vi.hoisted(() => ({
  drawn: vi.fn(),
  listeners: new Set<(event: { type: string; instance?: string }) => void>(),
}));
const progress = vi.hoisted(() => vi.fn());
vi.mock("@vizij/render", () => ({
  vizijHandle: () => Promise.resolve(app),
  isVizijDrawn: page.drawn,
  onVizijEvent: (listener: (event: { type: string }) => void) => {
    page.listeners.add(listener);
    return () => page.listeners.delete(listener);
  },
  setVizijProgress: progress,
  Vizij: ({ vizijId }: { vizijId: string }) => (
    <div data-testid="slot" data-vizij-id={vizijId} />
  ),
}));

/** The App reports face `instance` drawn. */
function ready(instance: string) {
  act(() => {
    for (const listener of [...page.listeners]) {
      listener({ type: "ready", instance });
    }
  });
}

const DESCRIPTION = { faceId: "quori", rigPrefix: "rig/quori/" };
const HAPPY = "rig/quori/standard/vizij/expression/happy";

let loaded: FakeRuntime[];
beforeEach(() => {
  loaded = [];
  runtime.describe.mockResolvedValue(DESCRIPTION);
  page.drawn.mockReturnValue(true);
  app.load.mockImplementation(async () => {
    const face = new FakeRuntime({ [HAPPY]: { f32: 0 } });
    loaded.push(face);
    return face;
  });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  setVisibility("visible");
  // Let the unmounted providers' teardowns run before the next test.
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.clearAllMocks();
});

function Status() {
  const { status, runtime: rt, description, vizijId } = useVizijRuntime();
  return (
    <span data-testid="status" data-rig={description?.rigPrefix}>
      {status}|{rt ? loaded.indexOf(rt as never) : "-"}|
      {description ? "described" : "-"}|{vizijId}
    </span>
  );
}

const bytes = (n: number) => new Uint8Array([n]);

/** Animation frames the test hands out itself: `frame()` runs the ones
 * requested so far, as the browser does on its next frame. */
let requested: Map<number, FrameRequestCallback>;
function takeFrames() {
  requested = new Map();
  let next = 1;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    requested.set(next, callback);
    return next++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    requested.delete(id);
  });
}
function frame() {
  const due = [...requested.values()];
  requested.clear();
  act(() => due.forEach((callback) => callback(performance.now())));
}

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", {
  configurable: true,
  get: () => visibility,
});
function setVisibility(state: DocumentVisibilityState) {
  if (visibility === state) return;
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("VizijRuntimeProvider", () => {
  it("loads the face and hands out its Runtime unwrapped", async () => {
    render(
      <VizijRuntimeProvider
        glb={bytes(1)}
        vizijId="hero"
        options={{ program: "none" }}
      >
        <Status />
        <VizijRuntimeFace />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe(
        "ready|0|described|hero",
      ),
    );
    expect(app.load).toHaveBeenCalledWith("hero", bytes(1), {
      program: "none",
    });
    expect(loaded[0].run).not.toHaveBeenCalled();
    expect(screen.getByTestId("slot").getAttribute("data-vizij-id")).toBe(
      "hero",
    );
  });

  it("loads once under StrictMode", async () => {
    render(
      <StrictMode>
        <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
          <Status />
        </VizijRuntimeProvider>
      </StrictMode>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    expect(app.load).toHaveBeenCalledTimes(1);
    expect(app.unload).not.toHaveBeenCalled();
  });

  it("leaves a stopped device to the page when run is false", async () => {
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero" run={false}>
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    // The provider stops the device from an effect that runs once the face
    // is set, which React may flush after the page shows "ready".
    await waitFor(() => expect(loaded[0].stop).toHaveBeenCalled());
    expect(loaded[0].run).not.toHaveBeenCalled();
    await sleep(50);
    expect(loaded[0].step).not.toHaveBeenCalled();
  });

  it("reloads in place on a new glb, disposing the previous Runtime", async () => {
    const { rerender } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready\|0/),
    );
    rerender(
      <VizijRuntimeProvider glb={bytes(2)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready\|1/),
    );
    expect(app.load).toHaveBeenLastCalledWith("hero", bytes(2), undefined);
    expect(loaded[0].stop).toHaveBeenCalled();
    expect(loaded[0].dispose).toHaveBeenCalled();
    expect(app.unload).not.toHaveBeenCalled();
  });

  it("shows no face for a null glb, its children mounted and seeing none", async () => {
    let mounts = 0;
    function Child() {
      const face = useOptionalVizijRuntime();
      useEffect(() => {
        mounts += 1;
      }, []);
      return (
        <span data-testid="face">
          {face
            ? `${face.status}|${loaded.indexOf(face.runtime as never)}`
            : "none"}
        </span>
      );
    }
    const page = (glb: Uint8Array | null) => (
      <VizijRuntimeProvider glb={glb} vizijId="main">
        <Child />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(page(null));
    await act(async () => undefined);
    expect(screen.getByTestId("face").textContent).toBe("none");
    expect(app.load).not.toHaveBeenCalled();

    rerender(page(bytes(1)));
    await waitFor(() =>
      expect(screen.getByTestId("face").textContent).toBe("ready|0"),
    );

    rerender(page(null));
    await waitFor(() =>
      expect(screen.getByTestId("face").textContent).toBe("none"),
    );
    await waitFor(() => expect(app.unload).toHaveBeenCalledWith("main"));
    expect(loaded[0].stop).toHaveBeenCalled();
    expect(loaded[0].dispose).toHaveBeenCalled();

    rerender(page(bytes(2)));
    await waitFor(() =>
      expect(screen.getByTestId("face").textContent).toBe("ready|1"),
    );
    expect(mounts).toBe(1);
  });

  it("takes the face down on unmount", async () => {
    const { unmount } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    unmount();
    await waitFor(() => expect(loaded[0].dispose).toHaveBeenCalled());
    expect(loaded[0].stop).toHaveBeenCalled();
    expect(app.unload).toHaveBeenCalledWith("hero");
  });

  it("stays loading until the face is drawn, however long that takes", async () => {
    page.drawn.mockReturnValue(false);
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() => expect(page.listeners.size).toBe(1));
    expect(page.drawn).toHaveBeenCalledWith("hero");
    await sleep(50);
    expect(screen.getByTestId("status").textContent).toMatch(/^loading\|0/);
    // Another face's readiness is not this one's.
    ready("other");
    await act(() => sleep(50));
    expect(screen.getByTestId("status").textContent).toMatch(/^loading\|0/);
    expect(page.listeners.size).toBe(1);
    ready("hero");
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready\|0/),
    );
    expect(page.listeners.size).toBe(0);
  });

  it("takes down a face unmounted before it is drawn", async () => {
    page.drawn.mockReturnValue(false);
    const { unmount } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() => expect(page.listeners.size).toBe(1));
    unmount();
    await waitFor(() => expect(loaded[0].dispose).toHaveBeenCalled());
    expect(app.unload).toHaveBeenCalledWith("hero");
    // It stopped waiting for the face to be drawn.
    expect(page.listeners.size).toBe(0);
  });

  it("keeps the shown face's description when the next device fails to load", async () => {
    const slot = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(slot(bytes(1)));
    const status = screen.getByTestId("status");
    await waitFor(() => expect(status.textContent).toMatch(/^ready[|]0/));
    runtime.describe.mockResolvedValueOnce({ rigPrefix: "rig/hugo/" });
    app.load.mockRejectedValueOnce(new Error("invalid graph"));
    rerender(slot(bytes(2)));
    await waitFor(() => expect(status.textContent).toMatch(/^error[|]0/));
    expect(status.getAttribute("data-rig")).toBe(DESCRIPTION.rigPrefix);
    expect(loaded[0].dispose).not.toHaveBeenCalled();

    runtime.describe.mockResolvedValueOnce({ rigPrefix: "rig/hugo/" });
    rerender(slot(bytes(3)));
    await waitFor(() => expect(status.textContent).toMatch(/^ready[|]1/));
    expect(status.getAttribute("data-rig")).toBe("rig/hugo/");
    expect(loaded[0].dispose).toHaveBeenCalledTimes(1);
  });

  it("reports a failed load", async () => {
    app.load.mockRejectedValueOnce(new Error("no rig"));
    function Failure() {
      const { status, error } = useVizijRuntime();
      return <span data-testid="failure">{`${status}:${error?.message}`}</span>;
    }
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Failure />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("failure").textContent).toBe("error:no rig"),
    );
  });
});

describe("a load the App has not answered", () => {
  /** A load whose answer the test gives. */
  function pendingLoad() {
    let answer!: (runtime: FakeRuntime) => void;
    app.load.mockImplementationOnce(
      () =>
        new Promise<FakeRuntime>((resolve) => {
          answer = resolve;
        }),
    );
    return (runtime: FakeRuntime) => answer(runtime);
  }

  it("is cancelled at once when the provider unmounts", async () => {
    pendingLoad();
    const { unmount } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() => expect(app.load).toHaveBeenCalled());
    unmount();
    expect(app.unload).toHaveBeenCalledWith("hero");
  });

  it("is cancelled by a null glb", async () => {
    pendingLoad();
    const page = (glb: Uint8Array | null) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero" />
    );
    const { rerender } = render(page(bytes(1)));
    await waitFor(() => expect(app.load).toHaveBeenCalled());
    rerender(page(null));
    await waitFor(() => expect(app.unload).toHaveBeenCalledWith("hero"));
  });

  it("does not hold up the load of a new glb", async () => {
    pendingLoad();
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(page(bytes(1)));
    await waitFor(() => expect(app.load).toHaveBeenCalled());
    rerender(page(bytes(2)));
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready\|0/),
    );
    expect(app.load).toHaveBeenLastCalledWith("hero", bytes(2), undefined);
    // A replacement unloads nothing: the App replaces the face in place.
    expect(app.unload).not.toHaveBeenCalled();
  });

  it("answered after a new glb replaced it, keeps its device until the new face replaces it", async () => {
    const answerFirst = pendingLoad();
    const answerSecond = pendingLoad();
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(page(bytes(1)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(1));
    rerender(page(bytes(2)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(2));
    const stale = new FakeRuntime();
    await act(async () => answerFirst(stale));
    // Its face may still show: the device stays, the instance stays loaded.
    expect(stale.stop).toHaveBeenCalled();
    expect(stale.dispose).not.toHaveBeenCalled();
    expect(app.unload).not.toHaveBeenCalled();
    const next = new FakeRuntime();
    loaded.push(next);
    await act(async () => answerSecond(next));
    await waitFor(() => expect(stale.dispose).toHaveBeenCalled());
    expect(next.dispose).not.toHaveBeenCalled();
  });

  it("kept for a face it may show, has its device freed at teardown", async () => {
    const answerFirst = pendingLoad();
    pendingLoad();
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender, unmount } = render(page(bytes(1)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(1));
    rerender(page(bytes(2)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(2));
    const stale = new FakeRuntime();
    await act(async () => answerFirst(stale));
    expect(stale.dispose).not.toHaveBeenCalled();
    unmount();
    await waitFor(() => expect(stale.dispose).toHaveBeenCalled());
    expect(app.unload).toHaveBeenCalledWith("hero");
  });

  it("answered after a new glb replaced it, is adopted when the new glb's load fails", async () => {
    const answerFirst = pendingLoad();
    let failSecond!: (error: Error) => void;
    app.load.mockImplementationOnce(
      () =>
        new Promise<FakeRuntime>((_, reject) => {
          failSecond = reject;
        }),
    );
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(page(bytes(1)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(1));
    runtime.describe.mockResolvedValueOnce({ rigPrefix: "rig/hugo/" });
    rerender(page(bytes(2)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(2));
    const stale = new FakeRuntime();
    loaded.push(stale);
    await act(async () => answerFirst(stale));
    // The App shows the first face again once the second fails to load:
    // the context names its device, which is not freed.
    await act(async () => failSecond(new Error("its scene failed to load")));
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^error\|0/),
    );
    expect(screen.getByTestId("status").getAttribute("data-rig")).toBe(
      DESCRIPTION.rigPrefix,
    );
    expect(stale.dispose).not.toHaveBeenCalled();
  });

  it("adopts a pending face that answers after its replacement already failed", async () => {
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider glb={glb} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender, unmount } = render(page(bytes(1)));
    const status = screen.getByTestId("status");
    await waitFor(() => expect(status.textContent).toMatch(/^ready[|]0/));
    const answer = pendingLoad();
    runtime.describe.mockResolvedValueOnce({ rigPrefix: "rig/hugo/" });
    rerender(page(bytes(2)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(2));
    app.load.mockRejectedValueOnce(new Error("invalid graph"));
    rerender(page(bytes(3)));
    await waitFor(() => expect(status.textContent).toMatch(/^error[|]0/));
    const shown = new FakeRuntime();
    loaded.push(shown);
    await act(async () => answer(shown));
    expect(status.textContent).toMatch(/^error[|]1/);
    expect(status.getAttribute("data-rig")).toBe("rig/hugo/");
    expect(loaded[0].dispose).toHaveBeenCalledTimes(1);
    expect(shown.dispose).not.toHaveBeenCalled();
    unmount();
    await waitFor(() => expect(shown.dispose).toHaveBeenCalledTimes(1));
  });

  it("answered after it was cancelled, has its device freed", async () => {
    const answer = pendingLoad();
    const { unmount } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() => expect(app.load).toHaveBeenCalled());
    unmount();
    const stale = new FakeRuntime();
    await act(async () => answer(stale));
    expect(stale.stop).toHaveBeenCalled();
    expect(stale.dispose).toHaveBeenCalled();
  });
});

describe("a load of the content already shown", () => {
  it("keeps live the device it hands back", async () => {
    const shown = new FakeRuntime();
    loaded.push(shown);
    app.load.mockResolvedValue(shown);
    const page = (glb: Uint8Array) => (
      <VizijRuntimeProvider
        glb={glb}
        vizijId="hero"
        options={{ key: "quori" } as never}
      >
        <Status />
      </VizijRuntimeProvider>
    );
    const { rerender } = render(page(bytes(1)));
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready\|0/),
    );
    rerender(page(bytes(2)));
    await waitFor(() => expect(app.load).toHaveBeenCalledTimes(2));
    await act(() => sleep(20));
    expect(screen.getByTestId("status").textContent).toMatch(/^ready\|0/);
    expect(shown.dispose).not.toHaveBeenCalled();
  });
});

describe("the face's stages, for its slot's loading view", () => {
  /** The stages reported for `vizijId`, in order. */
  const reported = (vizijId: string) =>
    progress.mock.calls
      .filter(([id]) => id === vizijId)
      .map(([, stage]) => stage);

  it("reports a fetched GLB's bytes, then its load, then its first frame", async () => {
    const chunks = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])];
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      });
      return new Response(body, { headers: { "Content-Length": "5" } });
    });
    render(
      <VizijRuntimeProvider glb="/faces/quori.glb" vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    expect(reported("hero")).toEqual([
      { stage: "fetch", loaded: 0, total: 5 },
      { stage: "fetch", loaded: 2, total: 5 },
      { stage: "fetch", loaded: 5, total: 5 },
      { stage: "load" },
      { stage: "draw" },
    ]);
    expect(app.load).toHaveBeenCalledWith(
      "hero",
      new Uint8Array([1, 2, 3, 4, 5]),
      undefined,
    );
  });

  it("reports a compressed body's total as unknown", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "Content-Length": "2", "Content-Encoding": "gzip" },
        }),
    );
    render(
      <VizijRuntimeProvider glb="/faces/quori.glb" vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    expect(reported("hero").at(0)).toEqual({
      stage: "fetch",
      loaded: 0,
      total: null,
    });
  });

  it("goes straight to the load for bytes, reports a failure, and clears on unmount", async () => {
    app.load.mockRejectedValueOnce(new Error("no rig"));
    const { unmount } = render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^error/),
    );
    expect(reported("hero")).toEqual([
      { stage: "load" },
      { stage: "failed", error: new Error("no rig") },
    ]);
    unmount();
    await waitFor(() => expect(reported("hero").at(-1)).toBeNull());
  });
});

describe("the device's pace", () => {
  it("steps the device once per animation frame while the page is visible", async () => {
    takeFrames();
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    const face = loaded[0];
    // The provider paces the device from an effect that runs once the face
    // is set, which React may flush after the page shows "ready".
    await waitFor(() => {
      frame();
      expect(face.step).toHaveBeenCalled();
    });
    const before = face.step.mock.calls.length;
    frame();
    frame();
    frame();
    expect(face.step.mock.calls.length - before).toBe(3);
    expect(face.step.mock.calls.at(-1)?.[0]).toBeGreaterThan(0);
    expect(face.run).not.toHaveBeenCalled();
  });

  it("steps on a timer while hidden, until the first frame after the page returns", async () => {
    takeFrames();
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Status />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    const face = loaded[0];
    act(() => setVisibility("hidden"));
    // The browser draws no frame while hidden; the timer steps.
    const hidden = face.step.mock.calls.length;
    await waitFor(() =>
      expect(face.step.mock.calls.length).toBeGreaterThan(hidden + 2),
    );

    // Shown again, before its first frame: the timer still steps.
    act(() => setVisibility("visible"));
    const shown = face.step.mock.calls.length;
    await waitFor(() =>
      expect(face.step.mock.calls.length).toBeGreaterThan(shown + 2),
    );

    // The first frame takes over: one step per frame, the timer gone.
    frame();
    const framed = face.step.mock.calls.length;
    await sleep(50);
    expect(face.step.mock.calls.length).toBe(framed);
    frame();
    expect(face.step.mock.calls.length).toBe(framed + 1);
  });
});

describe("the change fan-out", () => {
  it("drains per frame only while something listens", async () => {
    takeFrames();
    let listening = false;
    function Listener() {
      useVizijChanges(() => undefined);
      return null;
    }
    function Page({ listen }: { listen: boolean }) {
      listening = listen;
      return (
        <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
          <Status />
          {listen ? <Listener /> : null}
        </VizijRuntimeProvider>
      );
    }
    const { rerender } = render(<Page listen={false} />);
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    const face = loaded[0];
    // Nothing listens: neither frames nor time drain anything; the runtime
    // holds what is not drained as one value per key.
    const idle = face.drains;
    frame();
    frame();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(face.drains).toBe(idle);

    rerender(<Page listen />);
    expect(listening).toBe(true);
    const heard = face.drains;
    frame();
    frame();
    expect(face.drains).toBe(heard + 2);
  });

  it("drains once per frame and hands each batch to every subscriber", async () => {
    const batches: VizijChanges[] = [];
    function Listener() {
      useVizijChanges((changes) => batches.push(changes));
      return null;
    }
    function Happy() {
      const values = useVizijValues([HAPPY]);
      return <span data-testid="happy">{JSON.stringify(values[HAPPY])}</span>;
    }
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Listener />
        <Happy />
      </VizijRuntimeProvider>,
    );
    await waitFor(() => expect(batches.length).toBeGreaterThan(0));
    // The first batch is the whole store.
    expect(batches[0]).toEqual({ [HAPPY]: { f32: 0 } });
    expect(screen.getByTestId("happy").textContent).toBe('{"f32":0}');

    act(() => loaded[0].setValue(HAPPY, { f32: 1 }));
    await waitFor(() =>
      expect(screen.getByTestId("happy").textContent).toBe('{"f32":1}'),
    );
    expect(batches.at(-1)).toEqual({ [HAPPY]: { f32: 1 } });
  });
});

describe("useAnimateValue", () => {
  it("tweens a key in the numeric kind it holds, a newer tween replacing the running one", async () => {
    let animate: ReturnType<typeof useAnimateValue> | null = null;
    function Animator() {
      animate = useAnimateValue();
      return <Status />;
    }
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Animator />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    const face = loaded[0];

    let firstDone = false;
    const first = animate!.animateValue(HAPPY, 1, { duration: 10 }).then(() => {
      firstDone = true;
    });
    const second = animate!.animateValue(HAPPY, 0.5, { duration: 0.05 });
    await first;
    expect(firstDone).toBe(true);
    await second;
    expect(face.store[HAPPY]).toEqual({ f32: 0.5 });
    expect(face.writes.every(([, value]) => "f32" in (value as object))).toBe(
      true,
    );
  });

  it("starts an unwritten key from the value the device lists it resting at", async () => {
    let animate: ReturnType<typeof useAnimateValue> | null = null;
    function Animator() {
      animate = useAnimateValue();
      return <Status />;
    }
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Animator />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    const blink = "rig/quori/standard/vizij/blink";
    loaded[0].declared[blink] = { default: { f32: 0 } };
    loaded[0].declared[`${blink}_rate`] = { default: { f64: 3 } };
    await animate!.animateValue(blink, 1, { duration: 0 });
    expect(loaded[0].writes).toEqual([[blink, { f32: 1 }]]);
  });

  it("rejects a key that holds no number", async () => {
    let animate: ReturnType<typeof useAnimateValue> | null = null;
    function Animator() {
      animate = useAnimateValue();
      return <Status />;
    }
    render(
      <VizijRuntimeProvider glb={bytes(1)} vizijId="hero">
        <Animator />
      </VizijRuntimeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toMatch(/^ready/),
    );
    await expect(animate!.animateValue("rig/quori/unset", 1)).rejects.toThrow(
      /holds no number/,
    );
  });
});
