import { expect, it } from "vitest";
import { buildGraphSpecForExport } from "./buildGraphSpec";
import { specToEditorState } from "./specToEditorState";

it("keeps imported input defaults and ranges when editing a program", () => {
  const params = {
    path: "idle/twitch",
    value: { f32: 0.2 },
    min: 0,
    max: 0.4,
    extra: "keep",
  };
  const { nodes, edges } = specToEditorState({
    nodes: [
      { id: "a", type: "input", params },
      { id: "b", type: "output", params: { path: "face/mouth" } },
    ],
    edges: [
      {
        from: { node_id: "a", output: "out" },
        to: { node_id: "b", input: "in" },
      },
    ],
  });
  const input = nodes[0]!;
  const read = () =>
    buildGraphSpecForExport(nodes, edges).nodes.find((n) => n.id === "a")
      ?.params;
  expect(input.data.defaultValue).toBe(0.2);
  input.data.appliedValue = 0.4;
  expect(read()).toEqual(params);
  input.data.defaultValue = 0.3;
  expect(read()).toEqual({ ...params, value: { f32: 0.3 } });
  expect(params.value.f32).toBe(0.2);
});
