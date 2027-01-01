import React from "react";
import { cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Runtime } from "@vizij/runtime";
import { useEditHolds } from "../useEditHolds";

function device() {
  return {
    holdKeys: vi.fn(),
    releaseKeys: vi.fn(),
  };
}

/** Renders the hook and hands out its `holdWhileEditing`. */
function renderHolds(runtime: ReturnType<typeof device> | null) {
  let hold: (key: string) => void = () => {};
  function Harness() {
    hold = useEditHolds(runtime as unknown as Runtime | null).holdWhileEditing;
    return null;
  }
  const view = render(<Harness />);
  return {
    hold: (key: string) => hold(key),
    rerender: () => view.rerender(<Harness />),
  };
}

describe("useEditHolds", () => {
  afterEach(cleanup);

  it("holds what an edit writes from the press, and releases it at the release", () => {
    const runtime = device();
    const { hold } = renderHolds(runtime);

    window.dispatchEvent(new Event("pointerdown"));
    hold("rig/face/poses/happy.weight");
    hold("rig/face/poses/happy.weight");
    expect(runtime.holdKeys.mock.calls).toEqual([
      [["rig/face/poses/happy.weight"]],
    ]);

    window.dispatchEvent(new Event("pointerup"));
    expect(runtime.releaseKeys).toHaveBeenCalledWith([
      "rig/face/poses/happy.weight",
    ]);
  });

  it("holds nothing a write outside an edit makes", () => {
    const runtime = device();
    const { hold } = renderHolds(runtime);

    hold("rig/face/gaze/x");

    expect(runtime.holdKeys).not.toHaveBeenCalled();
  });

  it("releases at a key's release, and when the page loses focus", () => {
    const runtime = device();
    const { hold } = renderHolds(runtime);

    window.dispatchEvent(new Event("keydown"));
    hold("rig/face/gaze/x");
    window.dispatchEvent(new Event("keyup"));
    window.dispatchEvent(new Event("pointerdown"));
    hold("rig/face/gaze/y");
    window.dispatchEvent(new Event("blur"));

    expect(runtime.releaseKeys.mock.calls).toEqual([
      [["rig/face/gaze/x"]],
      [["rig/face/gaze/y"]],
    ]);
  });

  it("keeps a pointer edit through a modifier release until pointercancel", () => {
    const runtime = device();
    const { hold } = renderHolds(runtime);
    window.dispatchEvent(new Event("pointerdown"));
    hold("rig/face/blink");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }));
    expect(runtime.releaseKeys).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("pointercancel"));
    expect(runtime.releaseKeys.mock.calls).toEqual([[["rig/face/blink"]]]);
  });

  it("releases an edit when its pointer ends even with a modifier down", () => {
    const runtime = device();
    const { hold } = renderHolds(runtime);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    window.dispatchEvent(new Event("pointerdown"));
    hold("rig/face/blink");
    window.dispatchEvent(new Event("pointerup"));
    expect(runtime.releaseKeys.mock.calls).toEqual([[["rig/face/blink"]]]);
  });

  it("keeps the stopped frame across pointer release and gives it back on cleanup", () => {
    const runtime = device();
    const { result } = renderHook(() =>
      useEditHolds(runtime as unknown as Runtime),
    );
    window.dispatchEvent(new Event("pointerdown"));
    result.current.holdWhileEditing("happy");
    result.current.holdWhileEditing("other");
    const finish = result.current.holdPreview(new Set(["happy", "sleepy"]));
    window.dispatchEvent(new Event("pointerup"));
    expect(runtime.releaseKeys.mock.calls).toEqual([[["other"]]]);
    finish?.();
    finish?.();
    expect(runtime.releaseKeys.mock.calls).toEqual([
      [["other"]],
      [["happy", "sleepy"]],
    ]);
  });

  it("respects a concurrent pointer edit when the preview ends first", () => {
    const runtime = device();
    const { result } = renderHook(() =>
      useEditHolds(runtime as unknown as Runtime),
    );
    const finish = result.current.holdPreview(new Set(["happy", "sleepy"]));
    window.dispatchEvent(new Event("pointerdown"));
    result.current.holdWhileEditing("happy");
    finish?.();
    expect(runtime.releaseKeys.mock.calls).toEqual([[["sleepy"]]]);
    window.dispatchEvent(new Event("pointercancel"));
    expect(runtime.releaseKeys.mock.calls).toEqual([[["sleepy"]], [["happy"]]]);
  });

  it("ignores obsolete cleanup and releases the current preview on blur or unmount", () => {
    const runtime = device();
    const { result, unmount } = renderHook(() =>
      useEditHolds(runtime as unknown as Runtime),
    );
    const first = result.current.holdPreview(new Set(["happy"]));
    result.current.holdPreview(new Set(["sleepy"]));
    first?.();
    expect(runtime.releaseKeys.mock.calls).toEqual([[["happy"]]]);
    window.dispatchEvent(new Event("blur"));
    expect(runtime.releaseKeys.mock.calls).toEqual([[["happy"]], [["sleepy"]]]);
    result.current.holdPreview(new Set(["third"]));
    unmount();
    expect(runtime.releaseKeys.mock.calls.at(-1)).toEqual([["third"]]);
  });

  it("never releases on a replaced device or transfers the previous preview", () => {
    const before = device();
    const after = device();
    const { result, rerender } = renderHook(
      (device) => useEditHolds(device as unknown as Runtime),
      { initialProps: before },
    );
    const finish = result.current.holdPreview(new Set(["happy"]));
    rerender(after);
    finish?.();
    expect(before.releaseKeys).not.toHaveBeenCalled();
    expect(after.releaseKeys).not.toHaveBeenCalled();
    expect(after.holdKeys).not.toHaveBeenCalled();
  });
});
