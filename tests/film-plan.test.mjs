import test from "node:test";
import assert from "node:assert/strict";
import { normalizePlan, normalizeShot, normalizeSingle, planInput } from "../lib/film-plan.mjs";

const ids = new Set(["scene-1", "scene-2"]);
const good = { source: "scene", scene_id: "scene-1", camera: "front-camera selfie", outfit: "grey tee", action: "wakes up and squints at her phone", sound: "birdsong", seconds: 10, why: "Opens the day" };

test("a scene shot keeps its scene and drops the location", () => {
  const shot = normalizeShot({ ...good, location: "ignored" }, ids);
  assert.equal(shot.sceneId, "scene-1");
  assert.equal(shot.location, "");
  assert.equal(shot.clothing, "grey tee");
  assert.equal(shot.direction, "wakes up and squints at her phone");
});

test("only custom shots get a camera direction", () => {
  const custom = normalizeShot({ ...good, source: "custom", location: "a kitchen" }, ids);
  assert.match(custom.direction, /^Camera: front-camera selfie\. wakes up/);
});

test("custom shots join place, time and weather; unknown scene ids become custom", () => {
  const shot = normalizeShot({ source: "scene", scene_id: "made-up", location: "a rainy street", time_of_day: "dusk", weather: "drizzle", action: "walks fast", seconds: 7 }, ids);
  assert.equal(shot.sceneId, "");
  assert.equal(shot.location, "a rainy street. dusk, drizzle");
  assert.equal(shot.seconds, 7);
});

test("seconds are clamped and defaulted; missing pieces are rejected", () => {
  assert.equal(normalizeShot({ ...good, seconds: 99 }, ids).seconds, 15);
  assert.equal(normalizeShot({ ...good, seconds: 1 }, ids).seconds, 2);
  assert.equal(normalizeShot({ ...good, seconds: "x" }, ids).seconds, 10);
  assert.throws(() => normalizeShot({ ...good, action: "" }, ids), /no action/);
  assert.throws(() => normalizeShot({ source: "custom", action: "walks" }, ids), /no location/);
});

test("a plan needs at least two shots and is capped at twelve", () => {
  assert.throws(() => normalizePlan({ shots: [good] }, ids), /at least two/);
  assert.throws(() => normalizePlan({}, ids), /no shots list/);
  const many = normalizePlan({ title: "T", synopsis: "S", shots: Array.from({ length: 20 }, () => good) }, ids);
  assert.equal(many.shots.length, 12);
  assert.equal(many.title, "T");
});

test("a single rewritten shot is read from a shot key or bare", () => {
  assert.equal(normalizeSingle({ shot: good }, ids).sceneId, "scene-1");
  assert.equal(normalizeSingle(good, ids).sceneId, "scene-1");
});

test("the planner input lists scenes, limits and the requested change", () => {
  const input = planInput({ idea: "a day", character: { name: "Lila", bio: "b", appearance: "a", clothing: "c" }, scenes: [{ id: "s", name: "Walking", prompt: "Subject  walking" }], targetSeconds: 60, current: [], note: "more rain", index: 2 });
  assert.equal(input.saved_scenes[0].note, "Subject walking");
  assert.equal(input.limits.target_total_seconds, 60);
  assert.equal(input.change_requested, "more rain");
  assert.equal(input.rewrite_only_shot_number, 3);
});

import { matchCamera } from "../lib/film-plan.mjs";
test("long camera descriptions map to known set-ups", () => {
  assert.equal(matchCamera("a friend held or handheld following from front"), "held by a friend nearby");
  assert.equal(matchCamera("phone propped on a table edge, front-facing"), "phone propped on a surface");
  assert.equal(matchCamera("Mirror selfie in the bathroom"), "mirror selfie");
  assert.equal(matchCamera("first-person POV"), "first-person POV");
  assert.equal(matchCamera("drone"), "");
  assert.equal(normalizeShot({ source: "custom", location: "A street.", time_of_day: "dusk", action: "walks", camera: "front selfie" }, ids).location, "A street. dusk");
});
