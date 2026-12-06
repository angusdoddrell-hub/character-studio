import test from "node:test";
import assert from "node:assert/strict";
import { seedVrWorkflow } from "../worker/seedvr-workflow.mjs";
test("enhancement graph uses local image, SeedVR 3B and a saved output", () => {
  const graph = seedVrWorkflow("studio/source.png", 1024, 0.06, 42);
  assert.equal(graph["1"].inputs.image, "studio/source.png");
  assert.match(graph["2"].inputs.model, /3b/i);
  assert.equal(graph["4"].inputs.input_noise_scale, 0.06);
  assert.deepEqual(graph["5"].inputs.images, ["4", 0]);
});
