import test from "node:test";
import assert from "node:assert/strict";
import { cinemaReferences, prepareCinemaShots } from "../lib/cinema.mjs";

test("cinema snapshots owned scene LoRAs and keeps custom selections separate", () => {
  const db = {
    get(table, where) {
      assert.equal(where.user_id, "owner");
      if (table === "scene_categories") return where.id === "scene" ? { id: "scene", name: "Room" } : null;
      if (table === "scene_prompts") return { prompt: "A quiet room" };
      if (table === "scene_loras") return { settings: { still_bypassed: false, video_bypassed: true, loras: [{ asset_id: "a", stage: "still", weight: 0.6 }, { asset_id: "b", stage: "still", weight: 1, bypassed: true }, { asset_id: "c", stage: "video", weight: 0.5 }] } };
      if (table === "assets") return { id: where.id };
    },
    query(table, where) { assert.equal(table, "scene_images"); assert.equal(where.user_id, "owner"); return [{ asset_id: "scene-image" }]; },
  };
  const custom = [{ asset_id: "custom", stage: "video", weight: 0.8 }];
  const shots = prepareCinemaShots(db, "owner", [{ scene_id: "scene", direction: "Wave" }, { direction: "Turn" }], ["face"], 9, custom, 42);
  assert.deepEqual(shots[0].loras, [{ asset_id: "a", stage: "still", weight: 0.6 }]);
  assert.deepEqual(shots[0].references, ["face", "scene-image"]);
  assert.deepEqual(shots[1].loras, custom);
  assert.throws(() => prepareCinemaShots(db, "owner", [{ scene_id: "other" }], ["face"], 9, custom, 42), /unavailable/);
});

test("continuity keeps the scene and character references within H3's nine slots", () => {
  const result = cinemaReferences([...Array.from({ length: 8 }, (_, i) => `face-${i}`), "scene"], "scene", "previous");
  assert.equal(result.length, 9);
  assert.deepEqual(result.slice(-2), ["previous", "scene"]);
});
