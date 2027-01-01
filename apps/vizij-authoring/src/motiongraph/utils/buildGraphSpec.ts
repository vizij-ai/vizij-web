import type { EditorNode, EditorEdge } from "../store/useEditorStore";
import {
  OUTPUT_TARGET_TYPE,
  OUTPUT_TARGET_PORT_ID,
} from "../components/OutputTargetNode";
import {
  INPUT_SOURCE_TYPE,
  INPUT_SOURCE_PORT_ID,
} from "../components/InputSourceNode";

/* ── Spec types (the Vizij GraphSpec format) ──────── */

// Type aliases (not interfaces) so they satisfy structural index-signature
// targets like runtime-react's GraphSpecLike.
type SpecNode = {
  id: string;
  type: string;
  params?: Record<string, unknown>;
};

/** A field/index traversal read from the source value before delivery (VIZ-79). */
type SelectorSegment = { field: string } | { index: number };

type SpecEdge = {
  from: { node_id: string; output?: string };
  to: { node_id: string; input: string };
  selector?: SelectorSegment[];
};

export interface BuiltGraphSpec {
  spec: {
    nodes: SpecNode[];
    edges: SpecEdge[];
    layout?: Record<string, { x: number; y: number }>;
  };
  /** Namespaced output paths written by this graph. */
  outputPaths: string[];
  /** Namespaced input paths read by this graph (from Input nodes). */
  inputPaths: string[];
  /** True when at least one output target has an incoming edge. */
  hasConnectedOutputs: boolean;
}

/* ── Helpers ─────────────────────────────────────────────────────── */

/**
 * Coerce param values to their most likely JS type.
 * The inspector may store numeric values as strings (e.g. "1" from an
 * `<input type="text">`). WASM expects actual numbers, not strings.
 */
function coerceParams(
  params: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && value.trim() !== "") {
      const num = Number(value);
      if (!isNaN(num)) {
        result[key] = num;
        continue;
      }
    }
    result[key] = value;
  }
  return result;
}

/**
 * Translate the editor's target handle ID to the WASM port name.
 * OutputTargetNode uses `"input"` as its handle, but the WASM
 * `output` node expects the port to be called `"in"`.
 */
function translateTargetHandle(
  targetNodeType: string | undefined,
  handle: string | null | undefined,
): string {
  if (
    targetNodeType === OUTPUT_TARGET_TYPE &&
    handle === OUTPUT_TARGET_PORT_ID
  ) {
    return "in";
  }
  return handle ?? "in";
}

/**
 * Translate the editor's source handle ID to the WASM port name.
 * InputSourceNode uses `"output"` as its handle, but the WASM
 * `input` node expects the port to be called `"out"`.
 */
function translateSourceHandle(
  sourceNodeType: string | undefined,
  handle: string | null | undefined,
): string {
  if (sourceNodeType === INPUT_SOURCE_TYPE && handle === INPUT_SOURCE_PORT_ID) {
    return "out";
  }
  return handle ?? "out";
}

/** Resolve the WASM node type from an editor node. */
function resolveNodeType(node: EditorNode): string | null {
  const t =
    (node.data?.originalType as string) ?? (node.type as string) ?? null;
  return t || null;
}

/* ── Core builder ────────────────────────────────────────────────── */

function buildGraphSpecInternal(
  nodes: EditorNode[],
  edges: EditorEdge[],
): BuiltGraphSpec {
  // 1. Find output targets that have at least one incoming edge.
  const connectedTargetIds = new Set<string>();
  for (const edge of edges) {
    const targetNode = nodes.find((n) => n.id === edge.target);
    if (targetNode?.type === OUTPUT_TARGET_TYPE) {
      connectedTargetIds.add(edge.target);
    }
  }

  // 2. Walk backwards from connected output targets to find all reachable nodes.
  //    Only reachable nodes are included in the spec so that unconnected nodes
  //    (e.g. a freshly dropped Clamp) don't trigger evaluation errors.
  const reachableIds = new Set<string>(connectedTargetIds);
  {
    // Build a reverse adjacency list: target → sources
    const reverseAdj = new Map<string, string[]>();
    for (const edge of edges) {
      let sources = reverseAdj.get(edge.target);
      if (!sources) {
        sources = [];
        reverseAdj.set(edge.target, sources);
      }
      sources.push(edge.source);
    }
    // BFS backwards from connected output targets
    const queue = Array.from(connectedTargetIds);
    while (queue.length > 0) {
      const current = queue.pop()!;
      const sources = reverseAdj.get(current);
      if (!sources) continue;
      for (const src of sources) {
        if (!reachableIds.has(src)) {
          reachableIds.add(src);
          queue.push(src);
        }
      }
    }
  }

  // 3. Build spec nodes (only reachable ones).
  const specNodes: SpecNode[] = [];
  const specNodeIds = new Set<string>();

  for (const node of nodes) {
    if (!reachableIds.has(node.id)) continue;

    if (node.type === OUTPUT_TARGET_TYPE) {
      const outputPath = node.data?.outputPath as string | undefined;
      if (!outputPath) continue;

      // outputPath is the face's own key, the rig input it writes
      // (e.g. "rig/quori_latest/standard/vizij/mouth/morph/jaw_open").
      const path = outputPath;
      specNodes.push({
        id: node.id,
        type: "output",
        params: { path },
      });
      specNodeIds.add(node.id);
    } else if (node.type === INPUT_SOURCE_TYPE) {
      const inputPath = node.data?.inputPath as string | undefined;
      if (!inputPath) continue;

      // Keep imported parameters through a rebuild. Inspector preview
      // values are temporary and must never become stored defaults.
      const { importedParams, defaultValue, valueType, min, max } = node.data;
      const params: Record<string, unknown> = {
        ...importedParams,
        path: inputPath,
      };
      if (typeof min === "number") params.min = min;
      if (typeof max === "number") params.max = max;
      if (typeof defaultValue === "number" && Number.isFinite(defaultValue)) {
        if (valueType === "bool") params.value = { bool: defaultValue !== 0 };
        else if (valueType === "i32")
          params.value = { i32: Math.round(defaultValue) };
        else
          params.value =
            typeof importedParams?.value === "number"
              ? defaultValue
              : { f32: defaultValue };
      }
      specNodes.push({
        id: node.id,
        type: "input",
        params,
      });
      specNodeIds.add(node.id);
    } else {
      const type = resolveNodeType(node);
      if (!type) continue;

      const rawParams = node.data?.params as
        Record<string, unknown> | undefined;
      const params =
        rawParams && Object.keys(rawParams).length > 0
          ? coerceParams(rawParams)
          : undefined;
      specNodes.push({
        id: node.id,
        type,
        ...(params ? { params } : {}),
      });
      specNodeIds.add(node.id);
    }
  }

  // 4. Build spec edges (only between nodes that made it into the spec).
  const nodeTypeMap = new Map(nodes.map((n) => [n.id, n.type]));
  const specEdges: SpecEdge[] = [];

  for (const edge of edges) {
    if (!specNodeIds.has(edge.source) || !specNodeIds.has(edge.target))
      continue;

    const from: SpecEdge["from"] = { node_id: edge.source };
    const resolvedSourceHandle = translateSourceHandle(
      nodeTypeMap.get(edge.source),
      edge.sourceHandle,
    );
    if (resolvedSourceHandle && resolvedSourceHandle !== "out") {
      from.output = resolvedSourceHandle;
    }

    const specEdge: SpecEdge = {
      from,
      to: {
        node_id: edge.target,
        input: translateTargetHandle(
          nodeTypeMap.get(edge.target),
          edge.targetHandle,
        ),
      },
    };
    // Emit an edge selector the editor preserved on `edge.data` (VIZ-79).
    const selector = (edge.data as { selector?: SelectorSegment[] } | undefined)
      ?.selector;
    if (Array.isArray(selector) && selector.length > 0) {
      specEdge.selector = selector;
    }
    specEdges.push(specEdge);
  }

  // 5. Synthesize implicit Constant nodes for unconnected input ports
  //    that have user-set default values (inputDefaults).
  //    This mirrors what happens when the user manually places a Constant
  //    and wires it — the WASM evaluator sees the same structure.
  const connectedHandlesMap = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!edge.targetHandle) continue;
    let handles = connectedHandlesMap.get(edge.target);
    if (!handles) {
      handles = new Set();
      connectedHandlesMap.set(edge.target, handles);
    }
    handles.add(edge.targetHandle);
  }

  for (const node of nodes) {
    if (!specNodeIds.has(node.id)) continue;
    const rawDefaults = node.data?.inputDefaults as
      Record<string, unknown> | undefined;
    if (!rawDefaults) continue;

    const connectedHandles = connectedHandlesMap.get(node.id);
    for (const [portId, val] of Object.entries(rawDefaults)) {
      if (val == null) continue;
      if (connectedHandles?.has(portId)) continue; // port has a real wire

      // Coerce value to number if possible
      const coerced =
        typeof val === "string" && val.trim() !== ""
          ? isNaN(Number(val))
            ? val
            : Number(val)
          : val;

      const constId = `__const_${node.id}_${portId}`;
      specNodes.push({
        id: constId,
        type: "constant",
        params: { value: coerced },
      });
      specEdges.push({
        from: { node_id: constId },
        to: { node_id: node.id, input: portId },
      });
    }
  }

  // 6. Collect paths.
  const outputPaths = specNodes
    .filter((n) => n.type === "output" && typeof n.params?.path === "string")
    .map((n) => n.params!.path as string);

  const inputPaths = specNodes
    .filter((n) => n.type === "input" && typeof n.params?.path === "string")
    .map((n) => n.params!.path as string);

  // 7. Persist node positions so the authored layout survives roundtrips.
  const layout: Record<string, { x: number; y: number }> = {};
  for (const node of nodes) {
    if (!specNodeIds.has(node.id)) continue;
    layout[node.id] = { x: node.position.x, y: node.position.y };
  }

  return {
    spec: { nodes: specNodes, edges: specEdges, layout },
    outputPaths,
    inputPaths,
    hasConnectedOutputs: outputPaths.length > 0,
  };
}

/* ── Public API ──────────────────────────────────────────────────── */

/**
 * The editor's graph as a GraphSpec, with what it writes: the program the
 * face runs while the editor plays it. Its paths are the face's own keys.
 */
export function buildGraphSpec(
  nodes: EditorNode[],
  edges: EditorEdge[],
): BuiltGraphSpec {
  return buildGraphSpecInternal(nodes, edges);
}

/** The editor's graph as a GraphSpec, for embedding in a GLB's bundle. */
export function buildGraphSpecForExport(
  nodes: EditorNode[],
  edges: EditorEdge[],
): { nodes: SpecNode[]; edges: SpecEdge[] } {
  return buildGraphSpecInternal(nodes, edges).spec;
}

/**
 * The inputs of `spec`'s nodes that need a wire and have none, each as
 * `<node id>.<input>`: a graph the face's evaluation rejects ("Remap requires
 * 'in' input"), failing the face's whole behavior tick. `portsOf` gives a
 * node type's ports, as the node registry states them; a type it does not
 * know has nothing required.
 */
export function unwiredInputs(
  spec: BuiltGraphSpec["spec"],
  portsOf: (type: string) => {
    inputs: { id: string; optional?: boolean }[];
  },
): string[] {
  const wired = new Set(
    spec.edges.map((edge) => `${edge.to.node_id}.${edge.to.input}`),
  );
  return spec.nodes.flatMap((node) =>
    portsOf(node.type)
      .inputs.filter((port) => !port.optional)
      .map((port) => `${node.id}.${port.id}`)
      .filter((input) => !wired.has(input)),
  );
}
