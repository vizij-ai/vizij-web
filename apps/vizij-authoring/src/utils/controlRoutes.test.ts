import { readFileSync } from "node:fs";
import type { VizijBundleExtension } from "@vizij/render";
import { describe, expect, it } from "vitest";
import { inspectControlRoutes, foreignRig } from "./controlRoutes";

function load(name: string): VizijBundleExtension {
  const bytes = readFileSync(`public/assets/${name}.glb`);
  const json = JSON.parse(
    bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)),
  );
  for (const node of json.nodes) {
    const bundle = node.extensions?.VIZIJ_bundle;
    if (bundle) return bundle;
  }
  throw new Error("Expected a bundled face");
}

describe("standard control routes", () => {
  it.each([
    "Quori_Current",
    "Hugo_Current",
    "Quori_Current_Extended",
    "Hugo_Current_Extended",
    "quori_temp",
  ])("traces blink through the shipped %s graph", (name) => {
    const face = load(name);
    const report = inspectControlRoutes(face);
    expect(report.warnings).toEqual([]);
    expect(report.mapped).toContain("standard/vizij/blink");
    expect(report.unmapped).toContain("standard/vizij/conversation/speaking");
  });

  it.each([
    ["Quori", "Hugo"],
    ["Hugo", "Quori"],
  ])(
    "detects %s using %s's mapping and recovers without altering the face",
    (target, source) => {
      const face = load(target + "_Current_Extended");
      const other = load(source + "_Current_Extended");
      const sidecar = other.graphs!.find(
        (g) => g.kind === "standard-adaptation",
      )!;
      const copied = {
        ...face,
        graphs: face.graphs!.map((g) =>
          g.kind === sidecar.kind ? sidecar : g,
        ),
      };
      expect(
        foreignRig(sidecar.spec, face.metadata!.faceId as string),
      ).toContain(String(other.metadata!.faceId));
      const report = inspectControlRoutes(copied);
      expect(report.warnings.join(" ")).toContain(
        String(other.metadata!.faceId),
      );
      expect(report.unmapped).toContain("standard/vizij/blink");
      expect(inspectControlRoutes(face).warnings).toEqual([]);
    },
  );

  it("allows direct control and reports a missing standard route separately", () => {
    const raw = inspectControlRoutes(load("Toasty_Current"));
    expect(raw.warnings).toEqual([]);
    expect(raw.unmapped).toEqual([]);
    const face = load("Quori_Current");
    face.graphs = face.graphs!.filter((g) => g.kind !== "standard-adaptation");
    expect(inspectControlRoutes(face).warnings.join(" ")).toContain(
      "adaptation",
    );
  });

  it("identifies potential program writers without labeling them active", () => {
    const report = inspectControlRoutes(load("Quori_Current_Extended"));
    expect(
      report.programWrites.some((s) =>
        s.includes("authoring.motiongraph.program.1"),
      ),
    ).toBe(true);
    expect(report.warnings).toEqual([]);
  });
  it("distinguishes disconnected edges, missing drivers and duplicate writers", () => {
    const face = load("Hugo_Current");
    const mapping = face.graphs!.find((g) => g.kind === "standard-adaptation")!;
    expect(
      inspectControlRoutes({ ...face, graphs: [mapping] }).warnings.join(" "),
    ).toContain("rig");
    expect(
      inspectControlRoutes({
        ...face,
        graphs: [...face.graphs!, mapping],
      }).warnings.join(" "),
    ).toContain("write");
    mapping.spec.edges = [];
    const report = inspectControlRoutes(face);
    expect(report.unmapped).toContain("standard/vizij/blink");
    expect(report.warnings.join(" ")).toContain("Connect");
  });
});
