import test from "node:test";
import assert from "node:assert/strict";
import { activeLoras } from "../lib/h3-loras.mjs";

test("bypassing one stage leaves its selections intact and sends the other stage", () => {
  const rows = [{ stage: "still", asset_id: "a", weight: "0.5" }, { stage: "video", asset_id: "b", weight: "0.8" }];
  assert.deepEqual(activeLoras(rows, { still: true, video: false }), [{ stage: "video", asset_id: "b", weight: 0.8 }]);
  assert.equal(rows[0].weight, "0.5");
  assert.equal(activeLoras(rows, { still: false, video: false }).length, 2);
});

test("individual bypass preserves its settings and only excludes that LoRA", () => {
  const rows = [{ stage: "still", asset_id: "a", weight: "0.5", bypassed: true }, { stage: "still", asset_id: "b", weight: "0.8" }, { stage: "video", asset_id: "c", weight: "1" }];
  assert.deepEqual(activeLoras(rows, { still: false, video: false }), [{ stage: "still", asset_id: "b", weight: 0.8 }, { stage: "video", asset_id: "c", weight: 1 }]);
  assert.equal(rows[0].weight, "0.5");
  assert.equal(activeLoras([{ ...rows[0], bypassed: false }], { still: false, video: false })[0].weight, 0.5);
});
