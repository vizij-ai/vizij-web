import { beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "./useEditorStore";

describe("useEditorStore prune safeguards", () => {
  beforeEach(() => {
    useEditorStore.getState().clear();
  });

  it("retains enabled inputs when allowed paths are temporarily empty", () => {
    const store = useEditorStore.getState();
    store.setEnabledInputs(["/face/jaw/open"]);

    store.pruneEnabledInputs(new Set());

    expect(Array.from(useEditorStore.getState().enabledInputs)).toEqual([
      "/face/jaw/open",
    ]);
  });

  it("keeps custom program inputs outside the rig catalog until explicitly removed", () => {
    const store = useEditorStore.getState();
    store.addCustomInputPath("idle/twitch");
    store.setEnabledInputs(["idle/twitch", "obsolete", "blink"]);
    store.pruneEnabledInputs(new Set(["blink"]));
    expect([...useEditorStore.getState().enabledInputs]).toEqual([
      "idle/twitch",
      "blink",
    ]);
    store.removeCustomInputPath("idle/twitch");
    expect([...useEditorStore.getState().enabledInputs]).toEqual(["blink"]);
  });

  it("retains enabled outputs when allowed paths are temporarily empty", () => {
    const store = useEditorStore.getState();
    store.setEnabledOutputs(["/face/jaw/open"]);

    store.pruneEnabledOutputs(new Set());

    expect(Array.from(useEditorStore.getState().enabledOutputs)).toEqual([
      "/face/jaw/open",
    ]);
  });
});
