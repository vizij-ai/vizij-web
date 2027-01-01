import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseGlb,
  writeGlb,
  findBundle,
} from "../../../scripts/glb-bundle.mjs";
import { legacyControls } from "../src/legacy.ts";

for (const name of ["Hugo", "Quori"]) {
  test(
    name +
      " preview requires the original rig's complete mapping, never replaces one",
    () => {
      const current = readFileSync(
        new URL(
          "../../vizij-authoring/public/assets/" +
            name +
            "_Current_Extended.glb",
          import.meta.url,
        ),
      );
      assert.equal(legacyControls(current), undefined);
      const { json, chunks } = parseGlb(current);
      const bundle = findBundle(json);
      bundle.graphs = bundle.graphs.filter(
        (g) => g.kind !== "standard-adaptation",
      );
      const input = writeGlb(json, chunks);
      const original = Buffer.from(input);
      const offer = legacyControls(input);
      assert.equal(offer.label, name);
      const preview = offer.preview();
      assert.deepEqual(preview, offer.preview());
      assert.deepEqual(original, input);
      assert.equal(legacyControls(preview), undefined);
      const next = parseGlb(Buffer.from(preview));
      assert.deepEqual(next.chunks, chunks);
      const mapped = findBundle(next.json);
      assert.equal(mapped.graphs.pop().kind, "standard-adaptation");
      assert.deepEqual(mapped, bundle);
      const rig = bundle.graphs.find((g) => g.kind === "rig");
      rig.spec.nodes = rig.spec.nodes.filter(
        (n) =>
          !n.params?.path?.includes("happy.weight") &&
          !n.params?.path?.includes("happy_d.weight"),
      );
      assert.equal(legacyControls(writeGlb(json, chunks)), undefined);
      let missing = 0;
      legacyControls(writeGlb(json, chunks), () => missing++);
      assert.equal(missing, 1);
      bundle.metadata.faceId = "elsewhere";
      assert.equal(legacyControls(writeGlb(json, chunks)), undefined);
    },
  );
}
test("broken files are left to the loader", () =>
  assert.equal(legacyControls(new Uint8Array(7)), undefined));
