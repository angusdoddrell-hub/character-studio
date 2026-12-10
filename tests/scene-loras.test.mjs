import test from "node:test";
import assert from "node:assert/strict";
import { prepareCinemaShots } from "../lib/cinema.mjs";
import { isH3ImageLora } from "../lib/h3-image-lora.mjs";

// Minimal in-memory stand-in for the db helper used by prepareCinemaShots.
function fakeDb(tables) {
  const match = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  return {
    get: (table, where) => (tables[table] || []).find((row) => match(row, where)) || null,
    query: (table, where) => (tables[table] || []).filter((row) => match(row, where)),
  };
}
const owner = "u";
function world(settings, assets = [{ id: "L1", user_id: owner, kind: "lora" }, { id: "img", user_id: owner, kind: "image" }]) {
  return fakeDb({
    scene_categories: [{ id: "s1", user_id: owner, name: "Walking" }],
    scene_images: [{ id: "i1", user_id: owner, category_id: "s1", asset_id: "img", created_at: "1" }],
    scene_prompts: [{ id: "s1", user_id: owner, prompt: "Subject walking" }],
    scene_loras: settings ? [{ id: "s1", user_id: owner, settings }] : [],
    assets, media_trash: [],
  });
}
const shot = [{ scene_id: "s1", direction: "", seconds: 5, clothing: "" }];
const run = (db) => prepareCinemaShots(db, owner, shot, ["ref"], 2, [], 1)[0];

test("saved scene LoRAs are applied and bypassed ones are ignored", () => {
  const settings = { loras: [{ asset_id: "L1", stage: "video", weight: 0.8, bypassed: false }, { asset_id: "L1", stage: "still", weight: 1, bypassed: true }], still_bypassed: false, video_bypassed: false };
  const result = run(world(settings));
  assert.deepEqual(result.loras, [{ asset_id: "L1", stage: "video", weight: 0.8 }]);
  assert.equal(result.lora_notices, undefined);
});

test("a LoRA deleted after saving is skipped with a notice instead of failing the film", () => {
  const settings = { loras: [{ asset_id: "gone", stage: "video", weight: 0.8, bypassed: false }, { asset_id: "L1", stage: "video", weight: 0.5, bypassed: false }], still_bypassed: false, video_bypassed: false };
  const result = run(world(settings));
  assert.deepEqual(result.loras, [{ asset_id: "L1", stage: "video", weight: 0.5 }]);
  assert.match(result.lora_notices[0], /Walking is unavailable/);
});

test("bad weights and duplicates are skipped; stage bypass drops the stage", () => {
  const settings = { loras: [{ asset_id: "L1", stage: "video", weight: 9, bypassed: false }, { asset_id: "L1", stage: "still", weight: 0.7, bypassed: false }, { asset_id: "L1", stage: "still", weight: 0.4, bypassed: false }], still_bypassed: false, video_bypassed: false };
  const result = run(world(settings));
  assert.deepEqual(result.loras, [{ asset_id: "L1", stage: "still", weight: 0.7 }]);
  assert.equal(result.lora_notices.length, 2);
  const off = run(world({ ...settings, still_bypassed: true }));
  assert.deepEqual(off.loras, []);
});

test("scenes without saved LoRAs work", () => {
  assert.deepEqual(run(world(null)).loras, []);
});

test("only [H3 Image] LoRAs count for the swap, never the swap adapter itself", () => {
  assert.equal(isH3ImageLora("[H3 Image] Candid"), true);
  assert.equal(isH3ImageLora("[H3 Image] Character swap"), false);
  assert.equal(isH3ImageLora("Some Ref2VA LoRA"), false);
});
