import { useCallback, useEffect, useRef } from "react";
import type { Runtime } from "@vizij/runtime";

/**
 * Holds the keys an edit writes, while the edit is made, against the face's
 * own behavior (`Runtime.holdKeys`): a rig input or a pose weight that the
 * standard adaptation, a program or an animation also writes shows the
 * author's value while it is being edited.
 *
 * An edit is made while a pointer is down or a non-modifier key is held anywhere on the
 * page: from the press to the release of a slider, a drag in a field, a key
 * held on a focused control. Its end — the last press released or cancelled,
 * or the page losing focus — releases every key it held, and the behavior
 * writes them again at the next step. A write made outside an edit, such as
 * a reset or the inputs restaged on a reloaded face, holds nothing.
 *
 * A stopped preview outlives the gesture. Runtime holds form one set, so
 * each owner only gives back keys the other owner no longer needs.
 */
export function useEditHolds(runtime: Runtime | null) {
  const editingRef = useRef(false);
  const heldRef = useRef<{ runtime: Runtime; keys: Set<string> } | null>(null);

  const previewRef = useRef<{ runtime: Runtime; keys: Set<string> } | null>(
    null,
  );
  const current = useRef(runtime);
  current.current = runtime;
  const releasePreview = useCallback(() => {
    const preview = previewRef.current;
    previewRef.current = null;
    if (!preview || preview.runtime !== current.current) return;
    const edit = heldRef.current;
    const keys = [...preview.keys].filter(
      (key) => edit?.runtime !== preview.runtime || !edit.keys.has(key),
    );
    if (keys.length) preview.runtime.releaseKeys(keys);
  }, []);
  const holdPreview = useCallback(
    (keys: Set<string>) => {
      releasePreview();
      if (!runtime || current.current !== runtime || !keys.size) return;
      runtime.holdKeys([...keys]);
      const preview = { runtime, keys };
      previewRef.current = preview;
      return () => {
        if (previewRef.current === preview) releasePreview();
      };
    },
    [runtime, releasePreview],
  );

  useEffect(() => {
    const active = new Set<string>();
    const release = () => {
      active.clear();
      editingRef.current = false;
      const held = heldRef.current;
      heldRef.current = null;
      if (held && held.runtime === current.current) {
        const preview = previewRef.current;
        const keys = [...held.keys].filter(
          (key) => preview?.runtime !== held.runtime || !preview.keys.has(key),
        );
        if (keys.length) held.runtime.releaseKeys(keys);
      }
    };
    // A modifier can change the drag's precision. Releasing it must not
    // hand the slider back to a running program while the pointer is down.
    const press = (event: PointerEvent | KeyboardEvent) => {
      if (event.type.startsWith("pointer"))
        return "pointer:" + (event as PointerEvent).pointerId;
      const { key, code } = event as KeyboardEvent;
      return ["Alt", "Control", "Meta", "Shift"].includes(key)
        ? null
        : "key:" + (code || key);
    };
    const begin = (event: PointerEvent | KeyboardEvent) => {
      const id = press(event);
      if (id === null) return;
      active.add(id);
      editingRef.current = true;
    };
    const end = (event: PointerEvent | KeyboardEvent) => {
      const id = press(event);
      if (id !== null && active.delete(id) && active.size === 0) release();
    };
    window.addEventListener("pointerdown", begin, true);
    window.addEventListener("keydown", begin, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("keyup", end, true);
    window.addEventListener("blur", release);
    window.addEventListener("blur", releasePreview);
    return () => {
      window.removeEventListener("pointerdown", begin, true);
      window.removeEventListener("keydown", begin, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("keyup", end, true);
      window.removeEventListener("blur", release);
      window.removeEventListener("blur", releasePreview);
      release();
      releasePreview();
    };
  }, [releasePreview]);

  const holdWhileEditing = useCallback(
    (key: string) => {
      if (!editingRef.current || !runtime) {
        return;
      }
      // A reloaded face starts with no holds: what the previous one held
      // went with it.
      if (heldRef.current?.runtime !== runtime) {
        heldRef.current = { runtime, keys: new Set() };
      }
      const held = heldRef.current;
      if (held.keys.has(key)) {
        return;
      }
      held.keys.add(key);
      runtime.holdKeys([key]);
    },
    [runtime],
  );
  return { holdWhileEditing, holdPreview, releasePreview };
}
