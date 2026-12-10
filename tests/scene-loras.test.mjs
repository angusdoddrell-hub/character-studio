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

import { mergeStudioLoras, activeStudioLoras } from "../lib/studio-loras.mjs";

test("studio LoRAs are defaults that scene and shot LoRAs override", () => {
  const studio = { loras: [{ asset_id: "R", stage: "video", weight: 0.6, bypassed: false }, { asset_id: "L1", stage: "video", weight: 0.3, bypassed: false }, { asset_id: "O", stage: "still", weight: 1, bypassed: true }], still_bypassed: false, video_bypassed: false };
  const merged = mergeStudioLoras(studio, [{ asset_id: "L1", stage: "video", weight: 0.9 }]);
  assert.deepEqual(merged, [{ asset_id: "R", stage: "video", weight: 0.6 }, { asset_id: "L1", stage: "video", weight: 0.9 }]);
  assert.deepEqual(activeStudioLoras({ ...studio, video_bypassed: true }), []);
  assert.deepEqual(mergeStudioLoras(null, [{ asset_id: "X", stage: "still", weight: 1 }]), [{ asset_id: "X", stage: "still", weight: 1 }]);
  assert.deepEqual(mergeStudioLoras(studio, [], (id) => id !== "R").map((l) => l.asset_id), ["L1"]);
});

test("cinema shots get studio LoRAs on top of their scene and custom shots too", () => {
  const studio = { loras: [{ asset_id: "L1", stage: "video", weight: 0.4, bypassed: false }], still_bypassed: false, video_bypassed: false };
  const db = world(null);
  const custom = prepareCinemaShots(db, owner, [{ scene_id: "", location: "street", direction: "", seconds: 5, clothing: "" }], ["ref"], 2, [], 1, studio)[0];
  assert.deepEqual(custom.loras, [{ asset_id: "L1", stage: "video", weight: 0.4 }]);
  assert.equal(custom.scene_id, "");
  const scene = prepareCinemaShots(db, owner, shot, ["ref"], 2, [], 1, studio)[0];
  assert.deepEqual(scene.loras, [{ asset_id: "L1", stage: "video", weight: 0.4 }]);
});

import { loraType, loraFitsStage } from "../lib/h3-image-lora.mjs";
test("a LoRA's chosen type wins; older ones fall back to their name", () => {
  assert.equal(loraType({ name: "Realism People", lora_type: "image" }), "image");
  assert.equal(loraType({ name: "[H3 Image] Candid", lora_type: "video" }), "video");
  assert.equal(loraType({ name: "[H3 Image] Candid", lora_type: "" }), "image");
  assert.equal(loraType({ name: "Some video LoRA" }), "video");
  assert.equal(loraFitsStage({ name: "x", lora_type: "image" }, "still"), true);
  assert.equal(loraFitsStage({ name: "x", lora_type: "image" }, "video"), false);
});
