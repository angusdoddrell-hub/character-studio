import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("scene prompts are stored per owner and updates replace only that scene prompt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-scene-test-"));
  process.env.STUDIO_DB_PATH = join(dir, "studio.db");
  const local = await import("../lib/local-db.mjs");
  try {
    local.insert("scene_categories", { id: "scene-one", user_id: "owner", name: "Room" });
    local.insert("scene_prompts", { id: "scene-one", user_id: "owner", prompt: "First" }, true);
    local.insert("scene_prompts", { id: "scene-one", user_id: "owner", prompt: "Second" }, true);
    assert.equal(local.get("scene_prompts", { id: "scene-one", user_id: "owner" }).prompt, "Second");
    assert.equal(local.get("scene_prompts", { id: "scene-one", user_id: "other" }), null);
    assert.equal(local.get("scene_categories", { id: "scene-one", user_id: "owner" }).name, "Room");
    const settings = { loras: [{ asset_id: "lora-one", stage: "still", weight: 0.5 }], still_bypassed: true, video_bypassed: false };
    local.insert("scene_loras", { id: "scene-one", user_id: "owner", settings }, true);
    assert.deepEqual(local.get("scene_loras", { id: "scene-one", user_id: "owner" }).settings, settings);
    assert.equal(local.get("scene_loras", { id: "scene-one", user_id: "other" }), null);
    local.insert("scene_loras", { id: "scene-one", user_id: "owner", settings: { ...settings, loras: [] } }, true);
    assert.deepEqual(local.get("scene_loras", { id: "scene-one", user_id: "owner" }).settings.loras, []);
    local.insert("lora_metadata", { id: "lora-one", user_id: "owner", source_url: "https://example.com/model", trigger_words: "keyword, phrase" }, true);
    assert.equal(local.get("lora_metadata", { id: "lora-one", user_id: "owner" }).trigger_words, "keyword, phrase");
    assert.equal(local.get("lora_metadata", { id: "lora-one", user_id: "other" }), null);
  } finally {
    local.db.close();
    delete process.env.STUDIO_DB_PATH;
    await rm(dir, { recursive: true, force: true });
  }
});
