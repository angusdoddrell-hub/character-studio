import test from "node:test";
import assert from "node:assert/strict";
import { parseWeights, planLookTest, lookTestRenders } from "../lib/look-test.mjs";

test("weights parse from a typed list and bad input is refused", () => {
  assert.deepEqual(parseWeights("0.4, 0.6 0.8;1.0"), [0.4, 0.6, 0.8, 1]);
  assert.deepEqual(parseWeights("0.5, 0.5"), [0.5]);
  for (const bad of ["", "abc", "0", "2.5", "-3", "0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9"]) assert.throws(() => parseWeights(bad), /weights/);
});

test("one baseline per scene, then one render per remaining weight, all on one seed", () => {
  const steps = planLookTest({ sceneIds: ["a", "b", "c"], weights: [0.4, 0.6, 0.8, 1], assetId: "candid", seed: 42 });
  assert.equal(steps.length, 12);
  assert.equal(lookTestRenders(steps), 15); // 3 comparisons (2 frames each) + 9 singles, not 24
  assert.deepEqual(steps.filter((s) => s.compare).map((s) => [s.scene, s.weight]), [["a", 0.4], ["b", 0.4], ["c", 0.4]]);
  assert.ok(steps.every((s) => s.seed === 42));
  assert.deepEqual(steps.filter((s) => s.scene === "b").map((s) => s.weight), [0.4, 0.6, 0.8, 1]);
});

test("other opening-frame LoRAs are kept and the varied LoRA is never duplicated", () => {
  const others = [{ stage: "still", asset_id: "slider", weight: 0.25 }, { stage: "still", asset_id: "candid", weight: 0.9 }];
  const [step] = planLookTest({ sceneIds: ["a"], weights: [0.6], assetId: "candid", others, seed: 1 });
  assert.deepEqual(step.loras, [{ stage: "still", asset_id: "slider", weight: 0.25 }, { stage: "still", asset_id: "candid", weight: 0.6 }]);
});

test("the plan refuses missing scenes, too many scenes and a missing seed", () => {
  assert.throws(() => planLookTest({ sceneIds: [], weights: [0.5], assetId: "x", seed: 1 }), /scenes/);
  assert.throws(() => planLookTest({ sceneIds: Array(7).fill("s"), weights: [0.5], assetId: "x", seed: 1 }), /scenes/);
  assert.throws(() => planLookTest({ sceneIds: ["a"], weights: [0.5], assetId: "x" }), /seed/);
});
