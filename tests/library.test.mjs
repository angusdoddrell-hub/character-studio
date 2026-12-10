import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { libraryItems, filterLibrary, setPosted, postedItems } from "../lib/library.mjs";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE assets(id TEXT PRIMARY KEY,user_id TEXT,kind TEXT,name TEXT,path TEXT,size INT);
    CREATE TABLE characters(id TEXT PRIMARY KEY,user_id TEXT,name TEXT);
    CREATE TABLE generations(id TEXT PRIMARY KEY,user_id TEXT,character_id TEXT,asset_id TEXT,caption TEXT,created_at TEXT);
    CREATE TABLE jobs(id TEXT PRIMARY KEY,user_id TEXT,kind TEXT,status TEXT,payload TEXT,result TEXT,created_at TEXT);
    CREATE TABLE media_trash(asset_id TEXT PRIMARY KEY,user_id TEXT);
    CREATE TABLE character_posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,character_id,asset_id));
    INSERT INTO characters VALUES('c1','u','Lila'),('c2','u','Mia'),('c3','other','Nope');
    INSERT INTO assets VALUES('v1','u','video','v','p1',1),('i1','u','image','i','p2',1),('i2','u','image','i2','p3',1),('v2','u','video','v2','p4',1),('f9','u','image','f','p5',1);
    INSERT INTO generations VALUES('g1','u','c1','v1','A video','2026-01-02'),('g2','u','c2','v2','Mia video','2026-01-04');
    INSERT INTO jobs VALUES('j1','u','h3','complete','{"character_id":"c1","still_only":true,"brief":"smile"}','{"frame_id":"i1"}','2026-01-01'),
      ('j2','u','h3','complete','{"character_id":"c1","still_only":false,"brief":"x"}','{"frame_id":"f9"}','2026-01-03'),
      ('j3','u','h3','failed','{"character_id":"c1","still_only":true}','{"frame_id":"i2"}','2026-01-05');
  `);
  return db;
}

test("library lists completed videos and still-only frames, newest first", () => {
  const items = libraryItems(setup(), "u");
  assert.deepEqual(items.map((i) => i.asset_id), ["v2", "v1", "i1"]);
  assert.equal(items.find((i) => i.asset_id === "i1").caption, "smile");
  assert.ok(items.every((i) => i.posted === false));
});

test("filters by character, type and sort", () => {
  const items = libraryItems(setup(), "u");
  assert.deepEqual(filterLibrary(items, { character: "c1" }).map((i) => i.asset_id), ["v1", "i1"]);
  assert.deepEqual(filterLibrary(items, { type: "video", sort: "oldest" }).map((i) => i.asset_id), ["v1", "v2"]);
});

test("posting and unposting only works for the generation's own character", () => {
  const db = setup();
  setPosted(db, "u", "c1", "i1", true);
  setPosted(db, "u", "c1", "i1", true);
  assert.deepEqual(postedItems(db, "u", "c1").map((i) => i.asset_id), ["i1"]);
  assert.equal(libraryItems(db, "u").find((i) => i.asset_id === "i1").posted, true);
  assert.throws(() => setPosted(db, "u", "c2", "i1", true), /not available/);
  assert.throws(() => setPosted(db, "other", "c1", "i1", true), /not available/);
  setPosted(db, "u", "c1", "i1", false);
  assert.equal(postedItems(db, "u", "c1").length, 0);
});

test("trashed media leaves the library", () => {
  const db = setup();
  db.exec("INSERT INTO media_trash VALUES('v1','u')");
  assert.deepEqual(libraryItems(db, "u").map((i) => i.asset_id), ["v2", "i1"]);
});
