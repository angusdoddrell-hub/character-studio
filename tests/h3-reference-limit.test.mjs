import test from "node:test";
import assert from "node:assert/strict";
import { limitCharacterReferences, selectSceneImage } from "../lib/scene-selection.mjs";
import { applyRenderEvent } from "../worker/h3-progress.mjs";

test("reference limits keep the original, reserve a scene slot and support legacy jobs", () => {
  const refs = Array.from({ length: 10 }, (_, index) => `image-${index}`);
  assert.deepEqual(limitCharacterReferences(refs, "scene", 2), ["image-0", "image-1", "scene"]);
  assert.equal(limitCharacterReferences(refs, "scene").length, 9);
  assert.equal(limitCharacterReferences(refs, undefined).length, 9);
  const db = { get: () => null, query: () => [{ asset_id: "a" }, { asset_id: "b" }, { asset_id: "c" }] };
  assert.equal(selectSceneImage(db, "owner", "scene", 17), selectSceneImage(db, "owner", "scene", 17));
});

test("node timings retain elapsed measurements when nodes change", () => {
  const nodes = { "1": "LoadImage", "2": "KSampler" };
  let progress = { done: [], node: null };
  progress = applyRenderEvent(progress, nodes, "executing", { node: "1" }, 1000);
  progress = applyRenderEvent(progress, nodes, "executing", { node: "2" }, 3500);
  assert.deepEqual(progress.nodeTimings, [{ node: "1", type: "LoadImage", started_at: 1000, ended_at: 3500 }]);
  assert.equal(progress.nodeStartedAt, 3500);
});
