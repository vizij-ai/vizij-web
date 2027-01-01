import React from "react";
import type { ToneMappingMode } from "@vizij/render";
import { DiscrepancyWizard } from "../discrepancy/DiscrepancyWizard";
import { PoseGraphRemapWizard } from "../poseRig/PoseGraphRemapWizard";
import { useGraphRuntime } from "../../state/RigControllerProvider";
import { useBindingAuthoring } from "../../state/RigControllerProvider";
import type { AnimationClipIR } from "../../types/animationClipIr";
import type { FaceVersions } from "../../utils/faceVersions";
import { ExportDialog } from "./ExportDialog";

interface AuthoredMotionGraphExportEntry {
  id: string;
  label: string;
  spec: { nodes: unknown[]; edges: unknown[] };
}

interface AppWizardsProps {
  showExportDialog: boolean;
  onCloseExportDialog: () => void;
  rootId: string | null;
  sourceName: string | null;
  loadedBundle: any;
  toneMapping?: ToneMappingMode;
  faceVersions: FaceVersions;
  onFaceVersionsChange: (versions: FaceVersions) => void;
  authoredAnimationClips: AnimationClipIR[];
  authoredProceduralPrograms: AuthoredMotionGraphExportEntry[];
  startupProgram?: string | null;
  onStartupChange?: (id: string | null | undefined) => void;
  activeMotionGraphId?: string | null;
  canExport: boolean;
  exportDisabledReason?: string | null;
  handleImportPoseGraphFile: (file: File) => Promise<void>;
  poseGraphRemap: any;
  handlePoseGraphRemapApply: (remappedGraph: any) => void;
  handlePoseGraphRemapCancel: () => void;
  onExportGlbComplete?: () => void;
  registerGlbExportHandler?: (handler: (() => Promise<void>) | null) => void;
}

export function AppWizards({
  showExportDialog,
  onCloseExportDialog,
  rootId,
  sourceName,
  loadedBundle,
  toneMapping,
  faceVersions,
  onFaceVersionsChange,
  authoredAnimationClips,
  authoredProceduralPrograms,
  startupProgram,
  onStartupChange,
  activeMotionGraphId,
  canExport,
  exportDisabledReason,
  handleImportPoseGraphFile,
  poseGraphRemap,
  handlePoseGraphRemapApply,
  handlePoseGraphRemapCancel,
  onExportGlbComplete,
  registerGlbExportHandler,
}: AppWizardsProps) {
  const discrepancyReview = useGraphRuntime((state) => state.discrepancyReview);
  const resolveDiscrepancyReview = useGraphRuntime(
    (state) => state.resolveDiscrepancyReview,
  );
  const standardInputs = useBindingAuthoring((state) => state.standardInputs);

  return (
    <>
      {discrepancyReview ? (
        <DiscrepancyWizard
          key={discrepancyReview.id}
          state={discrepancyReview}
          onResolve={resolveDiscrepancyReview}
        />
      ) : null}

      {poseGraphRemap ? (
        <PoseGraphRemapWizard
          autoRows={poseGraphRemap.autoRows}
          rows={poseGraphRemap.reviewRows}
          standardInputs={standardInputs}
          onApply={handlePoseGraphRemapApply}
          onCancel={handlePoseGraphRemapCancel}
        />
      ) : null}

      <ExportDialog
        open={showExportDialog}
        onClose={onCloseExportDialog}
        rootId={rootId}
        sourceName={sourceName}
        loadedBundle={loadedBundle}
        toneMapping={toneMapping}
        faceVersions={faceVersions}
        onFaceVersionsChange={onFaceVersionsChange}
        authoredAnimationClips={authoredAnimationClips}
        authoredProceduralPrograms={authoredProceduralPrograms}
        startupProgram={startupProgram}
        onStartupChange={onStartupChange}
        activeMotionGraphId={activeMotionGraphId}
        canExport={canExport}
        exportDisabledReason={exportDisabledReason}
        onImportPoseGraph={handleImportPoseGraphFile}
        onExportGlbComplete={onExportGlbComplete}
        registerGlbExportHandler={registerGlbExportHandler}
      />
    </>
  );
}
