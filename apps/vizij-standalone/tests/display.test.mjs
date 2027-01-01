import { test } from "node:test";
import assert from "node:assert/strict";
import { Display } from "../src/display.ts";

const happy = "standard/vizij/expression/happy";
const phone = "standard/vizij/viseme";
const frame = { weights: { [happy]: 0.5 }, texts: { [phone]: "aa" } };
function face(name) {
  const writes = [];
  return {
    writes,
    path: (p) => name + "/" + p,
    writeValues: (v) => writes.push(v),
  };
}
test("a late mount and its replacement each get the current controls once", () => {
  const display = new Display();
  const a = face("a");
  const b = face("b");
  display.update(frame);
  display.show(a);
  display.update(frame);
  display.show(b);
  display.update({ weights: {}, texts: {} });
  assert.deepEqual(a.writes, [
    { ["a/" + happy]: { f32: 0.5 }, ["a/" + phone]: { str: "aa" } },
  ]);
  assert.deepEqual(b.writes, [
    { ["b/" + happy]: { f32: 0.5 }, ["b/" + phone]: { str: "aa" } },
    { ["b/" + happy]: { f32: 0 }, ["b/" + phone]: { str: "sil" } },
  ]);
});
test("only finite mapped controls reach the face, even on a mixed frame", () => {
  const display = new Display();
  const a = face("slot");
  display.show(a);
  display.update({
    weights: { [happy]: NaN, "rig/test": 1 },
    texts: { secret: "test" },
  });
  assert.deepEqual(a.writes, []);
});
test("plain browser buttons are usable with no shell", () => {
  const display = new Display();
  let applied = 0;
  globalThis.window = {};
  try {
    const close = display.connect(assert.fail);
    display.express("happy", () => applied++);
    close();
    assert.equal(applied, 1);
  } finally {
    delete globalThis.window;
  }
});
