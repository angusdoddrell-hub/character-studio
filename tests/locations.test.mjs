import test from "node:test";
import assert from "node:assert/strict";
import { prepareCinemaShots } from "../lib/cinema.mjs";
import { planInput, normalizeShot } from "../lib/film-plan.mjs";
import { swapPrompt, generatePrompt, buildH3ImageSwapWorkflow, buildH3ImageGenerateWorkflow } from "../worker/h3-image-swap.mjs";

function fakeDb(tables) {
  const match = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  return {
    get: (table, where) => (tables[table] || []).find((row) => match(row, where)) || null,
    query: (table, where) => (tables[table] || []).filter((row) => match(row, where)),
  };
}
const owner = "u";
const world = (extra = {}) => fakeDb({
  scene_categories: [{ id: "s1", user_id: owner, name: "Walking" }],
  scene_images: [{ id: "i1", user_id: owner, category_id: "s1", asset_id: "img", created_at: "1" }],
  scene_prompts: [], scene_loras: [],
  location_categories: [{ id: "L1", user_id: owner, name: "Her flat" }, { id: "L2", user_id: owner, name: "Cafe" }],
  location_images: [{ id: "p1", user_id: owner, category_id: "L1", asset_id: "flatA", created_at: "1" }, { id: "p2", user_id: owner, category_id: "L1", asset_id: "flatB", created_at: "2" }, { id: "p3", user_id: owner, category_id: "L2", asset_id: "cafe", created_at: "1" }],
  location_prompts: [{ id: "L1", user_id: owner, prompt: "A small bright flat." }],
  scene_locations: [], media_trash: [],
  assets: ["img", "flatA", "flatB", "cafe"].map((id) => ({ id, user_id: owner, kind: "image" })),
  ...extra,
});
const run = (db, shots, seed = 0) => prepareCinemaShots(db, owner, shots, ["ref"], 2, [], seed);

test("a shot's chosen location supplies a background photo and its description", () => {
  const [result] = run(world(), [{ scene_id: "", location_id: "L1", location: "by the window", direction: "x", seconds: 5, clothing: "" }]);
  assert.equal(result.background_asset_id, "flatA");
  assert.equal(result.location_description, "A small bright flat.");
});

test("photos of one location rotate by shot so the angles vary", () => {
  const shots = [0, 1].map(() => ({ scene_id: "", location_id: "L1", direction: "x", seconds: 5, clothing: "" }));
  assert.deepEqual(run(world(), shots).map((shot) => shot.background_asset_id), ["flatA", "flatB"]);
});

test("a scene's default location applies unless the shot says none or picks another", () => {
  const db = world({ scene_locations: [{ id: "s1", user_id: owner, location_id: "L2" }] });
  const base = { scene_id: "s1", direction: "x", seconds: 5, clothing: "" };
  assert.equal(run(db, [{ ...base }])[0].background_asset_id, "cafe");
  assert.equal(run(db, [{ ...base, location_id: "none" }])[0].background_asset_id, undefined);
  assert.equal(run(db, [{ ...base, location_id: "L1" }])[0].background_asset_id, "flatA");
});

test("a deleted location is skipped with a notice instead of failing", () => {
  const [result] = run(world(), [{ scene_id: "", location_id: "gone", location: "x", direction: "x", seconds: 5, clothing: "" }]);
  assert.equal(result.background_asset_id, undefined);
  assert.match(result.lora_notices[0], /no longer exists/);
});

test("the planner is shown saved locations and a film-wide one", () => {
  const input = planInput({ idea: "x", character: { name: "L" }, scenes: [], locations: [{ id: "L1", name: "Flat", prompt: "bright" }], filmLocation: { id: "L1", name: "Flat", prompt: "bright" } });
  assert.deepEqual(input.saved_locations, [{ id: "L1", name: "Flat", description: "bright" }]);
  assert.equal(input.film_location.id, "L1");
});

test("a planned shot keeps a known location id and drops unknown ones", () => {
  const raw = { source: "custom", location_id: "L1", location: "the sofa", camera: "front-camera selfie", outfit: "x", action: "waves", seconds: 10 };
  assert.equal(normalizeShot(raw, new Set(), new Set(["L1"])).locationId, "L1");
  assert.equal(normalizeShot({ ...raw, location_id: "zzz" }, new Set(), new Set(["L1"])).locationId, "");
  assert.equal(normalizeShot({ ...raw, location: "" }, new Set(), new Set(["L1"])).location, "");
});

test("the background is a third picture in the swap and second in a new photo", () => {
  const models = { unet: "u", clip: "c", vae: "v", lora: "l" };
  const swap = buildH3ImageSwapWorkflow({ models, scene: "scene.png", reference: "ref.png", background: "place.png", prompt: "p", seed: 1, output: "o" });
  assert.deepEqual(swap[9].inputs["images.image_2"], ["14", 0]);
  assert.equal(swap[14].inputs.image, "place.png");
  assert.equal(buildH3ImageSwapWorkflow({ models, scene: "scene.png", reference: "ref.png", prompt: "p", seed: 1, output: "o" })[9].inputs["images.image_2"], undefined);
  const made = buildH3ImageGenerateWorkflow({ models, reference: "ref.png", background: "place.png", prompt: "p", width: 576, height: 1024, seed: 1, output: "o" });
  assert.deepEqual(made[9].inputs["images.image_1"], ["14", 0]);
});

test("prompts name the background picture", () => {
  assert.match(swapPrompt({ direction: "", background: true }), /place shown in <Picture 3>/);
  assert.doesNotMatch(swapPrompt({ direction: "", background: true }), /Preserve the background/);
  assert.match(generatePrompt({ direction: "waves", background: true, setting: "by the window." }), /Setting: the place shown in <Picture 2>, by the window\./);
});
