import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mediaUsage, setMediaTrash } from "../lib/media-management.mjs";

test("trash preserves associations, rejects primary and active media, and restores only the owner's asset", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE assets(id TEXT,user_id TEXT,kind TEXT); CREATE TABLE media_trash(asset_id TEXT PRIMARY KEY,user_id TEXT,trashed_at TEXT DEFAULT CURRENT_TIMESTAMP); CREATE TABLE characters(id TEXT,user_id TEXT,name TEXT,asset_id TEXT); CREATE TABLE character_references(user_id TEXT,character_id TEXT,asset_id TEXT); CREATE TABLE scene_categories(id TEXT,user_id TEXT,name TEXT); CREATE TABLE scene_images(user_id TEXT,category_id TEXT,asset_id TEXT); CREATE TABLE media_characters(user_id TEXT,character_id TEXT,asset_id TEXT); CREATE TABLE generations(user_id TEXT,asset_id TEXT); CREATE TABLE jobs(user_id TEXT,status TEXT,payload TEXT,result TEXT);
    INSERT INTO assets VALUES('a','owner','image'),('b','owner','image'); INSERT INTO characters VALUES('c','owner','Mara','a'); INSERT INTO character_references VALUES('owner','c','b'); INSERT INTO scene_categories VALUES('s','owner','Beach'); INSERT INTO scene_images VALUES('owner','s','b'); INSERT INTO generations VALUES('owner','b');`);
  assert.throws(() => setMediaTrash(db, "owner", "a", true), /primary image/);
  assert.deepEqual(mediaUsage(db, "owner", "b").scenes, ["Beach"]);
  db.prepare("INSERT INTO jobs VALUES(?,?,?,?)").run("owner", "queued", JSON.stringify({ nested: ["b"] }), null);
  assert.throws(() => setMediaTrash(db, "owner", "b", true), /queued or running/);
  db.exec("DELETE FROM jobs");
  setMediaTrash(db, "owner", "b", true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM scene_images").get().n, 1);
  assert.throws(() => setMediaTrash(db, "other", "b", false), /unavailable/);
  setMediaTrash(db, "owner", "b", false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM media_trash").get().n, 0);
  assert.equal(mediaUsage(db, "owner", "b").generations, 1);
  db.close();
});
