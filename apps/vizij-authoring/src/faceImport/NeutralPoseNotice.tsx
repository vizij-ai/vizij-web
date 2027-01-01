import { useState } from "react";
import type { VizijBundleExtension } from "@vizij/render";

function scalar(value: unknown) {
  if (value && typeof value === "object") {
    if ("f32" in value) value = value.f32;
    else if ("float" in value) value = value.float;
    else if ("f64" in value) value = value.f64;
  }
  if (typeof value === "number" && Number.isFinite(Math.fround(value))) {
    return Math.fround(value);
  }
}

/** Compare the embedded snapshot with numeric rig defaults at store precision. */
function differingInputs(bundle: VizijBundleExtension | null) {
  const config = bundle?.poses?.config;
  if (
    config?.neutralMode !== "face-default" ||
    !config.neutralInputs ||
    !Array.isArray(bundle?.graphs)
  ) {
    return [];
  }
  const nodes = bundle.graphs.find((g) => g?.kind === "rig")?.spec?.nodes;
  if (!Array.isArray(nodes)) return [];

  // Match the runtime's neutral input names. A direct input takes precedence
  // over a pose control with the same short name, in either node order.
  const defaults = new Map<string, number | undefined>();
  for (const node of nodes) {
    const path = node?.params?.path;
    if (
      typeof node?.type !== "string" ||
      node.type.toLowerCase() !== "input" ||
      typeof path !== "string" ||
      !path.trim()
    ) {
      continue;
    }
    const name =
      typeof node.id === "string" && node.id
        ? node.id.replace(/^input_/, "")
        : path.trim();
    const value = scalar(node.params.value);
    if (!defaults.has(name)) defaults.set(name, value);
    if (name.startsWith("direct_"))
      defaults.set(name.slice("direct_".length), value);
    if (name.startsWith("pose_control_")) {
      const alias = name.slice("pose_control_".length);
      if (!defaults.has(alias)) defaults.set(alias, value);
    }
  }
  return Object.entries(config.neutralInputs).flatMap(([name, saved]) => {
    const rig = defaults.get(name);
    const snapshot = typeof saved === "number" ? scalar(saved) : undefined;
    return name &&
      rig !== undefined &&
      snapshot !== undefined &&
      rig !== snapshot
      ? [{ name, snapshot, rig }]
      : [];
  });
}

/** Key by the published asset revision so edits never trigger an import warning. */
export function NeutralPoseNotice({
  bundle,
  hidden,
}: {
  bundle: VizijBundleExtension | null;
  hidden: boolean;
}) {
  const [conflicts, setConflicts] = useState(() => differingInputs(bundle));
  if (!bundle || hidden || !conflicts.length) return null;
  return (
    <div
      role="status"
      data-diagnostic="face-default-mismatch"
      className="pointer-events-auto absolute top-12 left-3 right-3 z-20 max-h-[50%] overflow-auto rounded-md border border-amber-500 bg-bg-secondary p-3 text-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <strong>Older players may show a different resting pose.</strong>
        <button
          type="button"
          className="underline"
          onClick={() => setConflicts([])}
        >
          Dismiss
        </button>
      </div>
      <p>
        The saved pose differs from the rig defaults. Keep the original for
        older players and save edits as a separate copy.
      </p>
      <details className="text-xs">
        <summary>Compare resting values</summary>
        <ul>
          {conflicts.map(({ name, snapshot, rig }) => (
            <li key={name} className="break-all">
              <code>{name}</code> · Saved {snapshot} · Rig default {rig}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
