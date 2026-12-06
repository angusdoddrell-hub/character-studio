import test from "node:test";
import assert from "node:assert/strict";
import { mediaAssociations } from "../lib/media-associations.mjs";

test("library groups references, generations, frames, assignments and caption copies by character", () => {
  const groups = mediaAssociations({
    characters: [{ id: "c", asset_id: "original" }],
    references: [{ character_id: "c", asset_id: "reference" }],
    generations: [{ character_id: "c", asset_id: "video" }],
    jobs: [{ payload: { character_id: "c" }, result: { frame_id: "frame" } }],
    assigned: [{ character_id: "c", asset_id: "upload" }, { character_id: "other", asset_id: "foreign" }],
    captions: [{ id: "second-caption", payload: { asset_id: "first-caption" } }, { id: "first-caption", payload: { asset_id: "video" } }],
  });
  for (const id of ["original", "reference", "video", "frame", "upload", "first-caption", "second-caption"])
    assert.deepEqual([...groups.get(id)], ["c"]);
  assert.equal(groups.has("foreign"), false);
});
