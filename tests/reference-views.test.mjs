import test from "node:test";
import assert from "node:assert/strict";
import { chooseReferenceViews } from "../lib/reference-views.mjs";

test("view presets select preferred images and fall back to the original for missing views", () => {
  const ids = ["original", "front", "front2", "back", "side"];
  const labels = [{ asset_id: "front", view: "front" }, { asset_id: "front2", view: "front", preferred: 1 }, { asset_id: "back", view: "back" }, { asset_id: "side", view: "side" }];
  assert.deepEqual(chooseReferenceViews(ids, labels, "front_back"), { ids: ["front2", "back"], missing: [] });
  assert.deepEqual(chooseReferenceViews(ids, labels, "four_views"), { ids: ["front2", "back", "side", "original"], missing: ["portrait"] });
  assert.deepEqual(chooseReferenceViews(ids, labels, "all").ids, ids);
  assert.deepEqual(chooseReferenceViews(ids, labels, "all", ["side", "front"]).ids, ["side", "front"]);
  assert.throws(() => chooseReferenceViews(ids, labels, "all", ["someone-elses-image"]), /unavailable/);
});
