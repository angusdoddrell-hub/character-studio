import test from "node:test";
import assert from "node:assert/strict";
import { selectSceneImage, characterReferenceIds } from "../lib/scene-selection.mjs";

test("scene selection uses only the selected owner's category", () => {
  const db = { get: () => null, query(table, where) { assert.equal(table, "scene_images"); assert.deepEqual(where, { user_id: "owner", category_id: "scene" }); return [{ asset_id: "a" }, { asset_id: "trashed" }]; } };
  db.get = (_table, where) => where.asset_id === "trashed" ? { asset_id: "trashed" } : null;
  assert.equal(selectSceneImage(db, "owner", "scene"), "a");
  assert.throws(() => selectSceneImage({ query: () => [] }, "owner", "empty"), /at least one image/);
});

test("character references include the original exactly once", () => {
  const db = { get: (table) => table === "characters" ? ({ asset_id: "a" }) : null, query: () => [{ asset_id: "a" }, { asset_id: "b" }] };
  assert.deepEqual(characterReferenceIds(db, "owner", "character"), ["a", "b"]);
  assert.throws(() => characterReferenceIds({ get: () => null }, "owner", "missing"), /unavailable/);
});
