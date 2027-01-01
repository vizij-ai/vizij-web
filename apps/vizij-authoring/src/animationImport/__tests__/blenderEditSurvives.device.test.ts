// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readGltfAnimationDocument } from "../gltfAnimationDocument";

/**
 * Does an edit made in Blender survive back into Vizij?
 *
 * The round trip was never run against a real Blender edit. This reads the
 * GLB Blender actually wrote and checks the edited value is in it, decoded
 * the way the importer decodes it — the interesting part being that Blender's
 * exporter merges every morph target of a mesh into one `weights` channel, so
 * a per-morph edit has to be recovered from an interleaved array rather than
 * read off its own curve.
 *
 * The fixture is produced by hand, not by this suite, so the test skips when
 * it is absent rather than failing:
 *
 *   1. save a GLB from Vizij (quori:latest)
 *   2. import it in Blender, change one morph keyframe to 0.85, export to
 *      /tmp/vizij-roundtrip/blender-edited.glb or set VIZIJ_BLENDER_EDITED_GLB
 *
 * Recorded values come from the run on 2026-09-08: the `ltsneer` morph on
 * `Mouth`, keyframe at Blender frame 29.6, moved from 0.0 to 0.85.
 */

const EDITED =
  process.env.VIZIJ_BLENDER_EDITED_GLB ??
  "/tmp/vizij-roundtrip/blender-edited.glb";
const EXPECTED_VALUE = 0.85;

function loadGlb(path: string): ArrayBuffer {
  const bytes = readFileSync(path);
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

describe.skipIf(!existsSync(EDITED))(
  "a Blender edit, read back through the importer's decoder",
  () => {
    it("carries the edited value out of the merged weights channel", () => {
      const document = readGltfAnimationDocument(loadGlb(EDITED));
      expect(document.readErrors).toEqual([]);

      const edited = document.animations.find(
        (animation) => animation.name === "Nonesense",
      );
      expect(edited, "the edited animation is present by name").toBeTruthy();

      // Inspect the edited morph only. Another channel can come closer
      // to 0.85, even if the intended edit disappeared completely.
      const mouth = edited!.curves.find(
        (curve) => curve.nodeName === "Mouth" && curve.path === "weights",
      );
      expect(mouth).toBeDefined();
      const index = mouth!.morphFeatureKeys!.indexOf("ltsneer");
      expect(index).toBeGreaterThanOrEqual(0);
      const values = mouth!.times.map((_, frame) => {
        // CUBICSPLINE stores an in-tangent, value and out-tangent per key.
        const offset =
          mouth!.interpolation === "CUBICSPLINE" ? 3 * frame + 1 : frame;
        return mouth!.values[offset * mouth!.stride + index]!;
      });
      // Blender can sample the fractional peak on nearby whole frames.
      const closest = Math.max(...values);
      expect(
        closest,
        `no sampled value near ${EXPECTED_VALUE} survived the round trip; ` +
          `peak was ${closest}`,
      ).toBeGreaterThan(0.8);
      expect(closest).toBeLessThanOrEqual(EXPECTED_VALUE + 1e-6);
    });

    it("has lost the Vizij bundle, which is why this path is import-new", () => {
      // Blender's exporter drops unknown glTF extensions, so the file it
      // writes carries no `VIZIJ_bundle` and no `bakedAnimations` records.
      // Provenance therefore cannot match anything and every animation reads
      // as new — which is the right outcome here, but it means
      // `keep-both-edited` is unreachable through a real Blender re-export.
      const raw = readFileSync(EDITED);
      const jsonLength = raw.readUInt32LE(12);
      const json = raw.subarray(20, 20 + jsonLength).toString("utf8");
      expect(json).not.toContain("VIZIJ_bundle");
      expect(json).not.toContain("bakedAnimations");
    });
  },
);
