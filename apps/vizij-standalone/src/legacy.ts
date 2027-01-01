// Offer a reversible control preview for pre-adaptation faces. Only use a
// shipped graph when the receiving rig declares every target. Never replace
// an embedded adaptation or save the synthesized GLB.
import hugo from "../../vizij-authoring/public/assets/Hugo_Current_Extended.standard-adaptation.json" with { type: "json" };
import quori from "../../vizij-authoring/public/assets/Quori_Current_Extended.standard-adaptation.json" with { type: "json" };

type Node = { type: string; params?: { path?: string } };
type Graph = { kind: string; id: string; spec?: { nodes?: Node[] } };
type Bundle = {
  version: number;
  metadata?: { faceId?: string };
  graphs: Graph[];
};
type SceneNode = { extensions?: { VIZIJ_bundle?: Bundle } };
type Offer = { label: string; preview: () => Uint8Array };

function paths(nodes: Node[], type: string) {
  return nodes.flatMap((n) =>
    n.type === type && n.params?.path ? [n.params.path] : [],
  );
}

export function legacyControls(
  bytes: Uint8Array,
  onMissing?: () => void,
): Offer | undefined {
  try {
    const header = new DataView(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength,
    );
    const word = (at: number) => header.getUint32(at, true);
    if (
      word(0) !== 0x46546c67 ||
      word(4) !== 2 ||
      word(8) !== bytes.length ||
      word(16) !== 0x4e4f534a
    )
      return;
    const end = 20 + word(12);
    if (end > bytes.length || end % 4) return;
    const json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(20, end)),
    );
    const bundles: Bundle[] = json.nodes.flatMap(
      (n: SceneNode) => n.extensions?.VIZIJ_bundle ?? [],
    );
    if (bundles.length !== 1) return;
    const { graphs, metadata, version } = bundles[0];
    const face = metadata?.faceId;
    if (
      version !== 1 ||
      !face ||
      graphs.some((g) => g.kind === "standard-adaptation")
    )
      return;
    const rigs = graphs.filter((g) => g.kind === "rig");
    if (rigs.length !== 1) return;
    const inputs = new Set(paths(rigs[0].spec?.nodes ?? [], "input"));
    // A face can implement the standard directly, without an adaptation.
    if (
      [...inputs].some((p) =>
        p.startsWith("rig/" + face + "/standard/vizij/expression/"),
      )
    )
      return;
    const id = face + "_standard_adaptation";
    if (graphs.some((g) => g.id === id)) return;
    for (const [label, spec] of [
      ["Hugo", hugo],
      ["Quori", quori],
    ] as const) {
      const outputs = paths(spec.nodes, "output");
      if (
        !outputs.length ||
        !outputs.every(
          (p) => p.startsWith("rig/" + face + "/") && inputs.has(p),
        )
      )
        continue;
      return {
        label,
        preview() {
          const graph = { kind: "standard-adaptation", id, spec };
          bundles[0].graphs = [...graphs, graph];
          const data = new TextEncoder().encode(JSON.stringify(json));
          const size = Math.ceil(data.length / 4) * 4;
          const result = new Uint8Array(20 + size + bytes.length - end);
          result.set(bytes.subarray(0, 20));
          const view = new DataView(result.buffer);
          view.setUint32(8, result.length, true);
          view.setUint32(12, size, true);
          result.set(data, 20);
          result.fill(32, 20 + data.length, 20 + size);
          result.set(bytes.subarray(end), 20 + size);
          return result;
        },
      };
    }
    onMissing?.();
  } catch {
    // The actual loader owns invalid file diagnostics.
    return;
  }
}
