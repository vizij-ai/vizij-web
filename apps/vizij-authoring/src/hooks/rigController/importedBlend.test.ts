import { describe, expect, it } from "vitest";
import type { GraphSpec, NodeSpec } from "@vizij/node-graph";
import { importedBlendOffsets } from "./importedBlend";

const parent = "input_parent_blend_lid_normalized_add";
const source = "input_source_blend_lid_normalized_add";
function rig(old: boolean): GraphSpec {
  const edge = (id: string, target: string, port = "lhs") => ({
    from: { node_id: id },
    to: { node_id: target, input: port },
  });
  return {
    nodes: [
      {
        id: "left",
        type: "input",
        params: { value: old ? { f32: 0 } : { float: 0 } },
      },
      { id: "right", type: "input", params: { value: 0 } },
      {
        id: "direct",
        type: "input",
        params: { value: old ? { f32: Math.fround(0.15) } : { float: 0.15 } },
      },
      { id: "input_parent_blend_lid_add", type: "add" },
      {
        id: parent,
        type: "subtract",
        input_defaults: { rhs: old ? { value: { f32: 0 } } : 0.15 },
      },
      { id: "input_source_blend_lid_add", type: "add" },
      {
        id: source,
        type: "subtract",
        input_defaults: { rhs: old ? 0.15 : 0.3 },
      },
      { id: "unrelated", type: "input", params: { value: old ? 1 : 2 } },
    ],
    edges: [
      edge("left", "input_parent_blend_lid_add", "operand_1"),
      edge("right", "input_parent_blend_lid_add", "operand_2"),
      edge("input_parent_blend_lid_add", parent),
      edge(parent, "input_source_blend_lid_add", "operand_1"),
      edge("direct", "input_source_blend_lid_add", "operand_2"),
      edge("input_source_blend_lid_add", source),
    ],
  };
}
describe("imported normalized blends", () => {
  it("keeps the calibrated pair even when another control changes", () => {
    expect(importedBlendOffsets(rig(true), rig(false))).toEqual(
      new Map([
        [parent, 0],
        [source, 0.15],
      ]),
    );
  });
  it.each(["left", "direct"])(
    "uses the new calibration after a %s default changes",
    (id) => {
      const edited = rig(false);
      edited.nodes.find((n: NodeSpec) => n.id === id)!.params = { value: 0.4 };
      expect(importedBlendOffsets(rig(true), edited).size).toBe(0);
    },
  );
  it("does not override a custom formula or changed wiring", () => {
    const edited = rig(false);
    edited.edges![3]!.from.node_id = "left";
    expect(importedBlendOffsets(rig(true), edited).size).toBe(0);
  });
  it("skips an unchanged source when there is no parent blend", () => {
    const graph = rig(false);
    graph.nodes = graph.nodes.filter((n: NodeSpec) => n.id !== parent);
    graph.edges = graph.edges!.filter(
      ({ from, to }: NonNullable<GraphSpec["edges"]>[number]) =>
        from.node_id !== parent && to.node_id !== parent,
    );
    expect(importedBlendOffsets(graph, graph).size).toBe(0);
  });
  it("rejects malformed calibration", () => {
    const old = rig(true);
    old.nodes[4]!.input_defaults = { rhs: Infinity };
    expect(importedBlendOffsets(old, rig(false)).size).toBe(0);
  });
});
