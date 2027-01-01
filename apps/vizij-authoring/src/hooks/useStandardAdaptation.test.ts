import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { VizijBundleExtension, VizijBundleProfile } from "@vizij/render";
import {
  STANDARD_ADAPTATION_KIND,
  adaptationGraphId,
  isAdaptationEntry,
  useStandardAdaptation,
} from "./useStandardAdaptation";

/**
 * A minimal bundle, as an imported face would carry. `metadata` is passed
 * whole so a test can hand over one with no `faceId` at all.
 */
function bundleWith(
  graphs: VizijBundleExtension["graphs"] = [],
  metadata: Record<string, unknown> = { faceId: "quori_latest" },
): VizijBundleExtension {
  return { version: 1, metadata, graphs } as VizijBundleExtension;
}

/**
 * Drive the hook against a mutable bundle, the way the loader does — the
 * updater is functional, so each call sees the previous value.
 */
function renderAgainst(initial: VizijBundleExtension | null) {
  let current = initial;
  const view = renderHook(() =>
    useStandardAdaptation({
      bundle: current,
      updateBundle: (updater) => {
        current =
          typeof updater === "function"
            ? (updater as (p: typeof current) => typeof current)(current)
            : updater;
      },
    }),
  );
  return {
    view,
    bundle: () => current,
    rerender: () => view.rerender(),
  };
}

/** A three-key profile, standing in for one the runtime would serve. */
const PROFILE: VizijBundleProfile = {
  id: "vizij-face",
  version: "v1",
  keys: [
    { path: "rig/quori_latest/standard/vizij/expression/happy" },
    { path: "rig/quori_latest/standard/vizij/expression/sad" },
    { path: "rig/quori_latest/standard/vizij/viseme/aa" },
  ],
};

describe("useStandardAdaptation", () => {
  it("names the graph after the face, matching the native bundler", () => {
    expect(adaptationGraphId("quori_latest")).toBe(
      "quori_latest_standard_adaptation",
    );
  });

  it("adds an adaptation declaring every profile path, wired to nothing", () => {
    const harness = renderAgainst(bundleWith());
    act(() => {
      harness.view.result.current.toggleAdaptation(true, PROFILE);
    });

    const graphs = harness.bundle()?.graphs ?? [];
    expect(graphs).toHaveLength(1);
    const entry = graphs[0]!;
    expect(entry.kind).toBe(STANDARD_ADAPTATION_KIND);
    expect(entry.id).toBe("quori_latest_standard_adaptation");

    const spec = entry.spec as { nodes: unknown[]; edges: unknown[] };
    expect(spec.nodes).toHaveLength(PROFILE.keys.length);
    expect(spec.edges).toStrictEqual([]);
  });

  it("replaces rather than duplicates when re-enabled", () => {
    const existing = {
      id: "quori_latest_standard_adaptation",
      kind: STANDARD_ADAPTATION_KIND,
      spec: { nodes: [], edges: [] },
    };
    const harness = renderAgainst(bundleWith([existing]));
    act(() => {
      harness.view.result.current.toggleAdaptation(true, PROFILE);
    });

    const graphs = harness.bundle()?.graphs ?? [];
    expect(graphs).toHaveLength(1);
    expect((graphs[0]!.spec as { nodes: unknown[] }).nodes).toHaveLength(
      PROFILE.keys.length,
    );
  });

  it("removes the adaptation and leaves the face's other graphs alone", () => {
    const rig = { id: "quori_latest", kind: "rig", spec: { nodes: [] } };
    const adaptation = {
      id: "quori_latest_standard_adaptation",
      kind: STANDARD_ADAPTATION_KIND,
      spec: { nodes: [], edges: [] },
    };
    const harness = renderAgainst(bundleWith([rig, adaptation]));
    act(() => {
      harness.view.result.current.toggleAdaptation(false);
    });

    expect(harness.bundle()?.graphs).toStrictEqual([rig]);
  });

  it("reports whether the open face carries one", () => {
    expect(renderAgainst(bundleWith()).view.result.current.embedded).toBe(
      false,
    );
    const withEntry = renderAgainst(
      bundleWith([
        {
          id: "quori_latest_standard_adaptation",
          kind: STANDARD_ADAPTATION_KIND,
          spec: { nodes: [], edges: [] },
        },
      ]),
    );
    expect(withEntry.view.result.current.embedded).toBe(true);
  });

  // A bundle whose metadata carries no usable face id has no rig prefix and no
  // stable id, so embedding would write a graph the runtime cannot address.
  it("refuses to embed when the bundle declares no face id", () => {
    const harness = renderAgainst(bundleWith([], {}));
    expect(harness.view.result.current.graphId).toBeNull();
    act(() => {
      harness.view.result.current.toggleAdaptation(true, PROFILE);
    });
    expect(harness.bundle()?.graphs ?? []).toHaveLength(0);
  });

  // An adaptation maps *some* profile onto the face; without one there is
  // nothing to declare, so the toggle refuses rather than writing an empty graph.
  it("refuses to embed without a profile to map from", () => {
    const harness = renderAgainst(bundleWith());
    act(() => {
      harness.view.result.current.toggleAdaptation(true);
    });
    expect(harness.bundle()?.graphs ?? []).toHaveLength(0);
  });

  it("ignores a non-string face id rather than stringifying it", () => {
    const harness = renderAgainst(bundleWith([], { faceId: 42 }));
    expect(harness.view.result.current.graphId).toBeNull();
  });

  it("recognises an adaptation entry by kind", () => {
    expect(
      isAdaptationEntry({ id: "x", kind: STANDARD_ADAPTATION_KIND, spec: {} }),
    ).toBe(true);
    expect(isAdaptationEntry({ id: "x", kind: "rig", spec: {} })).toBe(false);
  });

  it("keeps the current mapping on invalid or crossed JSON and accepts a matching replacement", async () => {
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    try {
      const original = bundleWith([
        {
          id: "original",
          kind: STANDARD_ADAPTATION_KIND,
          spec: { nodes: [], edges: [] },
        },
      ]);
      const harness = renderAgainst(original);
      const spec = (face: string) => ({
        nodes: [
          {
            id: "out",
            type: "output",
            params: { path: `rig/${face}/poses/pose_a.weight` },
          },
        ],
        edges: [],
      });
      const replace = (json: unknown) =>
        harness.view.result.current.importAdaptationJson({
          name: "sidecar.json",
          text: async () => JSON.stringify(json),
        } as File);
      await replace(null);
      await replace(spec("hugo"));
      expect(harness.bundle()).toBe(original);
      expect(alert).toHaveBeenLastCalledWith(
        expect.stringContaining("rig/quori_latest/"),
      );
      await replace(spec("quori_latest"));
      expect(harness.bundle()?.graphs?.[0]?.spec).toEqual(spec("quori_latest"));
    } finally {
      alert.mockRestore();
    }
  });
});
