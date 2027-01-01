import type { Runtime } from "@vizij/runtime";

type Controls = {
  weights: Record<string, number>;
  texts: Record<string, string>;
};
type Target = Pick<Runtime, "path" | "writeValues">;

// One channel for the page, independent of how often its face changes.
// A replacement starts from the latest complete frame. No unscoped shell
// key is a path on the web device.
export class Display {
  private current: Controls = { weights: {}, texts: {} };
  private target?: Target;
  private applied: Controls = { weights: {}, texts: {} };

  private sendExpression?: (name: string, fallback: () => void) => void;

  connect(onError: (error: string) => void): () => void {
    if (!("__TAURI_INTERNALS__" in window)) return () => {};
    let live = true;
    void import("@tauri-apps/api/core")
      .then(async ({ Channel, invoke }) => {
        if (!live) return;
        const page = new Channel<Controls>();
        page.onmessage = (controls) => {
          if (!live) return;
          try {
            this.update(controls);
          } catch (error) {
            onError(`Could not apply shell controls. ${error}`);
          }
        };
        await invoke("watch_face_controls", { page });
        if (!live) return;
        this.sendExpression = (name, fallback) => {
          const target = this.target;
          void invoke("express_face", { name }).catch((error) => {
            if (!live || target !== this.target) return;
            onError(`Using local expression controls. ${error}`);
            fallback();
          });
        };
      })
      .catch((error) => {
        if (live) onError(`Shell controls unavailable. ${error}`);
      });
    return () => {
      live = false;
      this.target = undefined;
      this.sendExpression = undefined;
    };
  }

  express(name: string, fallback: () => void) {
    if (this.sendExpression) this.sendExpression(name, fallback);
    else fallback();
  }

  show(target: Target) {
    this.target = target;
    this.applied = { weights: {}, texts: {} };
    this.update(this.current);
  }

  update(frame: Controls) {
    this.current = frame;
    const target = this.target;
    if (!target) return;
    const writes: Parameters<Target["writeValues"]>[0] = {};
    const before = this.applied;
    for (const path of new Set([
      ...Object.keys(before.weights),
      ...Object.keys(frame.weights),
    ])) {
      const value = frame.weights[path] ?? 0;
      if (
        value !== before.weights[path] &&
        Number.isFinite(value) &&
        path.startsWith("standard/vizij/")
      ) {
        writes[target.path(path)] = { f32: value };
      }
    }
    for (const path of new Set([
      ...Object.keys(before.texts),
      ...Object.keys(frame.texts),
    ])) {
      const value =
        frame.texts[path] ?? (path.endsWith("/viseme") ? "sil" : "");
      if (value !== before.texts[path] && path.startsWith("standard/vizij/")) {
        writes[target.path(path)] = { str: value };
      }
    }
    if (Object.keys(writes).length) target.writeValues(writes);
    this.applied = frame;
  }
}
