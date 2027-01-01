import type { GraphSpec, NodeSpec } from "@vizij/node-graph";
import {
  buildRigGraphSpec,
  type BuildGraphOptions,
} from "@vizij/node-graph-authoring";
import { canonicalizeGraphComparable } from "../../utils/graphDiff";

// A serialized spec may wrap a scalar twice. Only compare finite scalar values.
function scalar(value: unknown): number | undefined {
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const entries = Object.entries(value);
  if (entries.length !== 1) return;
  const [key, raw] = entries[0]!;
  if (key === "value" || key === "f32" || key === "float") return scalar(raw);
}

function indexGraph(spec: GraphSpec) {
  const nodes = new Map<string, NodeSpec>(
    spec.nodes.map((n: NodeSpec) => [n.id, n]),
  );
  const incoming = new Map<string, string[]>();
  for (const { from, to } of spec.edges ?? []) {
    const list = incoming.get(to.node_id) ?? [];
    list.push(JSON.stringify([from.node_id, from.output, to.input]));
    incoming.set(to.node_id, list);
  }
  return { nodes, incoming };
}
const blend = /^input_(source|parent)_blend_(.+)_normalized_add$/;
function shape(n: NodeSpec, ignoreOffset: boolean) {
  const defaults = { ...n.input_defaults };
  if (ignoreOffset) delete defaults.rhs;
  return JSON.stringify(
    canonicalizeGraphComparable([n.type, n.params, defaults]),
    (_, v) => {
      const number = scalar(v);
      return number === undefined ? v : Math.fround(number);
    },
  );
}

// Preserve offsets as a pair. Recomputing only one stage can shift neutral
// twice. Check the entire upstream wiring so edits outside this control remain
// independent, while changed defaults, transforms and custom formulas win.
export function importedBlendOffsets(original: GraphSpec, current: GraphSpec) {
  const offsets = new Map<string, number>();
  const before = indexGraph(original),
    after = indexGraph(current);
  if (
    before.nodes.size !== original.nodes.length ||
    after.nodes.size !== current.nodes.length
  )
    return offsets;
  for (const id of after.nodes.keys()) {
    const match = blend.exec(id);
    if (match?.[1] !== "source") continue;
    const pair = [id, "input_parent_blend_" + match[2] + "_normalized_add"];
    if (
      !pair.some((key) => {
        const old = scalar(before.nodes.get(key)?.input_defaults?.rhs);
        const next = scalar(after.nodes.get(key)?.input_defaults?.rhs);
        return (
          old !== undefined &&
          next !== undefined &&
          Math.fround(old) !== Math.fround(next)
        );
      })
    )
      continue;
    const pending = [id],
      seen = new Set<string>(),
      candidate = new Map<string, number>();
    let valid = true;
    while (pending.length) {
      const key = pending.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      const old = before.nodes.get(key),
        next = after.nodes.get(key);
      const stage = pair.includes(key);
      if (!old || !next || shape(old, stage) !== shape(next, stage)) {
        valid = false;
        break;
      }
      const edges = after.incoming.get(key) ?? [];
      if (
        JSON.stringify(edges.slice().sort()) !==
        JSON.stringify((before.incoming.get(key) ?? []).slice().sort())
      ) {
        valid = false;
        break;
      }
      if (stage) {
        const rhs = scalar(old.input_defaults?.rhs);
        const sum = key.replace(/_normalized_add$/, "_add");
        if (
          next.type !== "subtract" ||
          rhs === undefined ||
          scalar(next.input_defaults?.rhs) === undefined ||
          edges.length !== 1 ||
          edges[0] !== JSON.stringify([sum, null, "lhs"]) ||
          after.nodes.get(sum)?.type !== "add"
        ) {
          valid = false;
          break;
        }
        candidate.set(key, rhs);
      }
      for (const edge of edges) pending.push(JSON.parse(edge)[0]);
    }
    if (valid && (!after.nodes.has(pair[1]!) || seen.has(pair[1]!))) {
      for (const [key, rhs] of candidate) offsets.set(key, rhs);
    }
  }
  return offsets;
}

export function buildAuthoringRig(
  options: BuildGraphOptions,
  imported?: GraphSpec | null,
) {
  const result = buildRigGraphSpec(options);
  if (!imported || !result.ir) return result;
  const offsets = importedBlendOffsets(imported, result.spec);
  if (!offsets.size) return result;
  // The compiler closure reads this new IR. Never mutate the imported graph.
  for (const node of result.ir.graph.nodes) {
    const rhs = offsets.get(node.id);
    if (rhs !== undefined) node.inputDefaults = { ...node.inputDefaults, rhs };
  }
  result.spec = result.ir.compile({ preferLegacySpec: false }).spec;
  return result;
}
