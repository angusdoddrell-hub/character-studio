import test from "node:test";
import assert from "node:assert/strict";
import { assembleH3Directions, retainScenePrompt, splitShotDirection, addExpressionDirection, applySoundscape, addLoraTriggers, keepShotContinuous } from "../worker/h3-prompt.mjs";

test("camera continuity guidance preserves requested movements and H3 audio fields", () => {
  const prompt = "integrated_multimodal_description: Slowly pan left.\noverall_soundscape: room tone\nnon_diegetic_music: N/A";
  const result = keepShotContinuous(prompt);
  assert.match(result, /Allow camera movement explicitly requested/);
  assert.match(result, /Slowly pan left/);
  assert.match(result, /overall_soundscape: room tone\nnon_diegetic_music: N\/A/);
});

test("LoRA triggers are inserted only for the active stage and keep H3 audio fields intact", () => {
  const loras = [{ stage: "still", weight: 0.5, trigger_words: "first style, shared" }, { stage: "still", weight: 1, trigger_words: "Shared, second style" }, { stage: "video", weight: 0.8, trigger_words: "motion" }, { stage: "still", weight: 0, trigger_words: "disabled" }];
  const still = addLoraTriggers("Reference image.", loras, "still");
  assert.match(still, /first style, shared, second style/);
  assert.doesNotMatch(still, /motion|disabled/);
  const video = addLoraTriggers("integrated_multimodal_description: Moves.\noverall_soundscape: room tone\nnon_diegetic_music: N/A", loras, "video");
  assert.match(video, /^integrated_multimodal_description: motion\. Moves\./);
  assert.match(video, /overall_soundscape: room tone\nnon_diegetic_music: N\/A/);
});

test("soundscape improves only the generic default and preserves dialogue and music fields", () => {
  const result = applySoundscape("integrated_multimodal_description: Action.\ndialogue: none\noverall_soundscape: room tone\nnon_diegetic_music: N/A");
  assert.match(result, /subtle, natural sounds/);
  assert.match(result, /dialogue: none/);
  assert.match(result, /non_diegetic_music: N\/A/);
  assert.equal(applySoundscape("overall_soundscape: Rain taps softly.\nnon_diegetic_music: N/A"), "overall_soundscape: Rain taps softly.\nnon_diegetic_music: N/A");
  assert.equal(applySoundscape("overall_soundscape: room tone", "", "The shot is in complete silence."), "overall_soundscape: room tone");
});

test("a custom sound direction replaces the field without changing other audio", () => {
  const result = applySoundscape("dialogue: hello\noverall_soundscape: room tone\nnon_diegetic_music: N/A", "Rain falls.\nFootsteps approach.");
  assert.match(result, /overall_soundscape: Rain falls\. Footsteps approach\./);
  assert.match(result, /dialogue: hello/);
  assert.equal((result.match(/overall_soundscape:/g) || []).length, 1);
});

test("video expression guidance keeps existing direction and respects explicit expressions", () => {
  const text = addExpressionDirection("She looks worried.");
  assert.ok(text.startsWith("She looks worried."));
  assert.match(text, /expressive facial reactions/);
  assert.match(text, /explicitly requested expression/);
});

test("structured directions route the opening and movement to their respective passes", () => {
  const result = splitShotDirection("Opening frame: She faces the door.\nAction: She turns and waves.\nKeep consistent: Red glasses.");
  assert.equal(result.still, "Opening frame: She faces the door.\nKeep consistent: Red glasses.");
  assert.equal(result.video, "Action: She turns and waves.\nKeep consistent: Red glasses.");
});

test("free-form and edited directions are never discarded", () => {
  for (const brief of ["Turn and wave.", "Opening frame: Standing.\nAction: Wave.\nExtra instruction: Smile.", "Opening frame: Standing."]) {
    assert.deepEqual(splitShotDirection(brief), { still: brief, video: brief });
  }
});

test("H3 directions include only the written scene and shot", () => {
  assert.equal(assembleH3Directions("A quiet room", "Turns and waves."), "Scene: A quiet room\n\nShot direction: Turns and waves.");
});

test("H3 directions can rely on reference images and an empty optional shot", () => {
  assert.equal(assembleH3Directions("A garden", ""), "Scene: A garden");
  assert.equal(assembleH3Directions("", ""), "Follow the reference images.");
});

test("scene text survives either formatter dropping or retaining it", () => {
  const scene = "A quiet room\nwith warm light.";
  for (const formatted of ["Opening frame.", "Video movement."]) {
    assert.ok(retainScenePrompt(formatted, scene).includes(scene));
  }
  assert.equal(retainScenePrompt("Scene: A quiet room with warm light.", scene), "Scene: A quiet room with warm light.");
  assert.equal(retainScenePrompt("No scene selected.", ""), "No scene selected.");
});
