import type { VizijBundleExtension } from "@vizij/render";
import type { GraphSpec } from "@vizij/node-graph";

type Spec = { nodes?: unknown; edges?: unknown };
type PathNode = { id: string; type: string; params: { path: string } };

function nodes(spec: Spec) {
  return (Array.isArray(spec?.nodes) ? spec.nodes : []).filter(
    (node): node is PathNode =>
      typeof node?.id === "string" &&
      typeof node?.type === "string" &&
      typeof node?.params?.path === "string",
  );
}

/** Only flag an unambiguous mismatch. Shared or unprefixed keys can be intentional. */
export function foreignRig(spec: Spec, faceId: string) {
  const paths = nodes(spec)
    .filter((n) => n.type === "output")
    .map((n) => n.params.path);
  if (
    paths.length &&
    paths.every(
      (path) => path.startsWith("rig/") && !path.startsWith(`rig/${faceId}/`),
    )
  )
    return paths[0];
  return null;
}

/** Follow connections backward from rig outputs, then through pose weights and
 * adaptation outputs read by those graphs. A structural route does not prove
 * that a node's contribution wins a blend or reaches a displayed frame. */
function upstream(spec: Spec, targets?: Set<string>) {
  const sources = new Map<string, string[]>();
  for (const edge of Array.isArray(spec?.edges) ? spec.edges : []) {
    const from = edge?.from?.node_id;
    const to = edge?.to?.node_id;
    if (typeof from !== "string" || typeof to !== "string") continue;
    const list = sources.get(to) ?? [];
    list.push(from);
    sources.set(to, list);
  }
  const endpoints = nodes(spec);
  const reached = new Set<string>();
  for (const n of endpoints) {
    if (n.type === "output" && (!targets || targets.has(n.params.path)))
      reached.add(n.id);
  }
  // Set iteration visits newly reached nodes once, even in cyclic graphs.
  for (const id of reached)
    for (const source of sources.get(id) ?? []) reached.add(source);
  return endpoints
    .filter((n) => n.type === "input" && reached.has(n.id))
    .map((n) => n.params.path);
}

export function inspectControlRoutes(
  bundle: VizijBundleExtension,
  rig?: GraphSpec | null,
  poses?: GraphSpec | null,
) {
  const graphs = bundle.graphs ?? [];
  const faceId = bundle.metadata?.faceId;
  const prefix = faceId ? `rig/${faceId}/` : "";
  const warnings = new Set<string>();
  const rigs = rig
    ? [rig]
    : graphs
        .filter((g) => g.kind === "rig" || g.kind === "low-level")
        .map((g) => g.spec);
  const drivers = poses
    ? [poses]
    : graphs
        .filter((g) => g.kind === "pose-driver" || g.kind === "pose")
        .map((g) => g.spec);
  const adaptations = graphs.filter((g) => g.kind === "standard-adaptation");
  const targets = new Set(rigs.flatMap((spec) => upstream(spec)));
  for (const driver of drivers)
    for (const path of upstream(driver, targets)) targets.add(path);
  const connected = new Set(targets);
  const written = new Set<string>();
  const controls = new Set<string>();
  const dangling = new Set<string>();
  const address = (path: string) =>
    path.startsWith("rig/") ? path : prefix + path;
  for (const profile of bundle.profiles ?? []) {
    if (profile.id !== "vizij-face") continue;
    for (const key of profile.keys ?? []) {
      if (key.kind !== "output" && typeof key.path === "string")
        controls.add(address(key.path));
    }
  }
  if (!rigs.length)
    warnings.add(
      "No rig graph. Load the matching rig or bind the artwork before testing controls.",
    );
  for (const { spec } of adaptations) {
    const wrong = faceId && foreignRig(spec, faceId);
    if (wrong) {
      warnings.add(
        `This adaptation writes to ${wrong}. Choose an adaptation for ${prefix} under File → Standard Adaptation → Replace Adaptation from JSON.`,
      );
      continue;
    }
    const inputs = upstream(spec, targets);
    if (!inputs.length)
      warnings.add(
        "No adaptation input reaches the rig. Connect inputs to this face’s poses or restore its pose driver.",
      );
    for (const path of inputs) connected.add(path);
    for (const node of nodes(spec)) {
      const path = node.params.path;
      if (node.type === "input") controls.add(path);
      if (node.type === "output" && written.has(path))
        warnings.add(
          `Multiple adaptation outputs write to ${path}. Keep one writer or blend before writing.`,
        );
      if (node.type === "output") {
        written.add(path);
        if (path.startsWith("rig/") && !targets.has(path)) dangling.add(path);
      }
    }
  }
  if (dangling.size && !warnings.size)
    warnings.add(
      `The rig has no path from ${Array.from(dangling)[0]} to an output. Check the pose ID and rig binding.`,
    );
  const mapped: string[] = [];
  const unmapped: string[] = [];
  for (const path of controls) {
    const label =
      prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path;
    (connected.has(path) ? mapped : unmapped).push(label);
  }
  if (!adaptations.length && controls.size && !mapped.length)
    warnings.add(
      "No declared face controls reach the rig. Add a standard adaptation or bind the controls directly.",
    );
  // List potential writers separately. A program can intentionally animate
  // a control and its mere presence does not imply it is running.
  const programWrites = graphs
    .filter((g) => g.kind === "motiongraph")
    .flatMap((g) =>
      nodes(g.spec)
        .filter(
          (n) =>
            n.type === "output" &&
            (connected.has(n.params.path) || written.has(n.params.path)),
        )
        .map((n) => g.id + " → " + n.params.path),
    );
  return {
    programWrites,
    warnings: Array.from(warnings),
    mapped: mapped.sort(),
    unmapped: unmapped.sort(),
    prefix,
    hasAdaptation: adaptations.length > 0,
  };
}
