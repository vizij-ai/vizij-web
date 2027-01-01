import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { VizijBundleExtension } from "@vizij/render";
import { afterEach, describe, expect, it } from "vitest";
import { NeutralPoseNotice } from "./NeutralPoseNotice";

afterEach(cleanup);

function input(id: string, value: unknown) {
  return { id, type: "input", params: { path: "rig/demo/scale/y", value } };
}

function face(
  mode: string | null = "face-default",
  nodes: unknown[] = [input("input_direct_scale", { f32: 0.25 })],
  saved = -0.25,
): VizijBundleExtension {
  return {
    version: 1,
    graphs: [{ id: "rig", kind: "rig", spec: { nodes } }],
    poses: {
      config: {
        version: 1,
        poses: [],
        neutralInputs: { scale: saved },
        ...(mode && { neutralMode: mode }),
      },
    },
  };
}

function view(
  bundle: VizijBundleExtension | null,
  revision = 1,
  hidden = false,
) {
  return <NeutralPoseNotice key={revision} bundle={bundle} hidden={hidden} />;
}

describe("NeutralPoseNotice", () => {
  it("explains the mismatch without rewriting the imported face", () => {
    const bundle = face();
    const original = JSON.stringify(bundle);
    render(view(bundle));
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("Keep the original for older players");
    expect(notice.textContent).toContain("save edits as a separate copy");
    expect(notice.textContent).toContain(
      "scale · Saved -0.25 · Rig default 0.25",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(JSON.stringify(bundle)).toBe(original);
  });

  it("follows successful imports, ignoring edits, loading and transient errors", () => {
    const { rerender } = render(view(null, 0));
    rerender(view(face(), 1, true));
    expect(screen.queryByRole("status")).toBeNull();
    rerender(view(face(), 1));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    rerender(view(face(), 1, true));
    rerender(view(face(), 1));
    expect(screen.queryByRole("status")).toBeNull();
    rerender(view(face(), 2));
    expect(screen.getByRole("status")).toBeTruthy();
    rerender(view(null, 2));
    expect(screen.queryByRole("status")).toBeNull();
    rerender(view(face("explicit"), 3));
    rerender(view(face(), 3));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    face("explicit"),
    face(null),
    face("custom"),
    face(
      "face-default",
      [input("input_direct_scale", { float: 0.2 })],
      0.20000000298,
    ),
    face("face-default", [input("input_other", 1)]),
    face("face-default", [null, {}, input("input_direct_scale", { str: "1" })]),
    face("face-default", [input("input_direct_scale", Infinity)]),
  ])("stays quiet without a confirmed conflict %#", (bundle) => {
    render(view(bundle));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([true, false])(
    "uses the direct input over a matching pose alias, reversed %s",
    (reverse) => {
      const nodes = [
        input("input_pose_control_scale", { float: 0.25 }),
        input("input_direct_scale", { float: -0.25 }),
      ];
      render(view(face("face-default", reverse ? nodes.reverse() : nodes)));
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

  it("reads legacy float inputs", () => {
    render(
      view(
        face("face-default", [input("input_direct_scale", { float: 0.25 })]),
      ),
    );
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("identifies only the discrepant highlight in the shipped Quori and stays quiet on Hugo", () => {
    function shipped(name: string) {
      const file = readFileSync(
        resolve(__dirname, `../../public/assets/${name}_Current_Extended.glb`),
      );
      const doc = JSON.parse(
        file.subarray(20, 20 + file.readUInt32LE(12)).toString(),
      );
      const nodes: { extensions?: { VIZIJ_bundle?: VizijBundleExtension } }[] =
        doc.nodes;
      return nodes.find((n) => n.extensions?.VIZIJ_bundle)!.extensions!
        .VIZIJ_bundle!;
    }
    const { rerender } = render(view(shipped("Quori")));
    expect(screen.getByRole("status").querySelectorAll("li")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toContain(
      "propsrig_l_eyehighlight_scale_y",
    );
    rerender(view(shipped("Hugo"), 2));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
