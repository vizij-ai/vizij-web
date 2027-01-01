import { useMemo, useState } from "react";
import type { VizijBundleExtension } from "@vizij/render";
import {
  useBindingAuthoring,
  useGraphRuntime,
} from "../../state/RigControllerProvider";
import { inspectControlRoutes } from "../../utils/controlRoutes";
import { Button, Modal } from "../ui";

export function ControlRoutes({ bundle }: { bundle: VizijBundleExtension }) {
  const [open, setOpen] = useState(false);
  const rig = useGraphRuntime((state) => state.graphSpec);
  const poses = useGraphRuntime((state) => state.poseGraphSpec);
  const locked = useBindingAuthoring((state) => state.lockedInspectorTargetIds);
  const graphError = useGraphRuntime((state) => state.graphError);
  const { warnings, prefix, hasAdaptation, mapped, unmapped, programWrites } =
    useMemo(
      () => inspectControlRoutes(bundle, rig, poses),
      [bundle, rig, poses],
    );
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        type="button"
        data-testid="control-routes"
        className={
          warnings.length || graphError ? "text-warning" : "text-text-secondary"
        }
        onClick={() => setOpen(true)}
      >
        {warnings.length || graphError ? "Check mapping" : "Control paths"}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Control paths">
        <div className="flex flex-col gap-3 text-sm break-words">
          {graphError && (
            <p className="text-warning">
              The preview graph reported an error. {graphError}
            </p>
          )}
          {locked.size > 0 && (
            <p className="text-warning">
              Inspector locks hold {locked.size} targets. Unlock them to preview
              the rig's values.
            </p>
          )}
          {warnings.map((warning) => (
            <p key={warning} className="text-warning">
              {warning}
            </p>
          ))}
          <p>
            Face prefix <code>{prefix || "unavailable"}</code>
          </p>
          <p>
            {hasAdaptation
              ? "This face includes a standard adaptation. It can overwrite direct writes to the controls it drives."
              : "No standard adaptation is embedded. Use direct rig inputs or a control bound directly in the rig."}{" "}
            Use Input Controls for direct edits. Release inspector overrides and
            pause competing programs when testing a mapping.
          </p>
          <p>
            This check follows graph connections. Preview the movement and
            release the control to verify the result.
          </p>
          {(
            [
              ["Connected to a rig output", mapped],
              ["No route to a rig output", unmapped],
              ["Controls programs may write while running", programWrites],
            ] as const
          ).map(([title, keys]) => {
            if (!keys.length) return null;
            return (
              <details key={title}>
                <summary className="cursor-pointer font-semibold text-text-primary">
                  {title} ({keys.length})
                </summary>
                <ul className="mt-2 space-y-1 text-xs font-mono">
                  {keys.map((key) => (
                    <li key={key}>{key}</li>
                  ))}
                </ul>
              </details>
            );
          })}
          {unmapped.length > 0 && (
            <p>
              Use File → Standard Adaptation to enable the mapping, then Bind
              Controls to Poses. Leave unused controls unbound.
            </p>
          )}
        </div>
      </Modal>
    </>
  );
}
