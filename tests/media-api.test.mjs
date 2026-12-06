import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

test("media and scene APIs preserve ownership and recover associations", { timeout: 45000, skip: !process.env.STUDIO_TEST_DIST_DIR && "requires a production build (set STUDIO_TEST_DIST_DIR)" }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), "studio-media-api-"));
  process.env.STUDIO_DB_PATH = path.join(root, "studio.db");
  const db = await import("../lib/local-db.mjs");
  const owner = randomUUID(), stranger = randomUUID(), image = randomUUID(), scene = randomUUID(), link = randomUUID(), token = randomUUID(), otherToken = randomUUID();
  db.insert("assets", { id: image, user_id: owner, kind: "image", name: "Sunset", path: `${owner}/${image}.png`, size: 10 });
  db.insert("scene_categories", { id: scene, user_id: owner, name: "Beach" });
  db.insert("scene_images", { id: link, user_id: owner, category_id: scene, asset_id: image });
  db.db.prepare("INSERT INTO users(id,email,password) VALUES(?,?,?)").run(owner, "owner@example.test", "unused");
  db.db.prepare("INSERT INTO users(id,email,password) VALUES(?,?,?)").run(stranger, "other@example.test", "unused");
  db.db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").run(createHash("sha256").update(token).digest("hex"), owner, Date.now() + 60000);
  db.db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").run(createHash("sha256").update(otherToken).digest("hex"), stranger, Date.now() + 60000);
  const socket = createServer(); await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve)); const port = socket.address().port; await new Promise((resolve) => socket.close(resolve));
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: process.cwd(), env: { ...process.env, STUDIO_PASSWORD: "test-password", STUDIO_NEXT_DIST_DIR: process.env.STUDIO_TEST_DIST_DIR, STUDIO_DB_PATH: process.env.STUDIO_DB_PATH }, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`; const headers = { Cookie: `studio_session=${token}`, "Content-Type": "application/json" };
  const call = async (url, action) => { const res = await fetch(base + url, action ? { method: "PATCH", headers, body: JSON.stringify(action) } : { headers }); const body = await res.json(); assert.equal(res.status, 200, body.error); return body; };
  try {
    let ready = false; for (let i = 0; i < 80; i++) { try { if ((await fetch(base)).ok) { ready = true; break; } } catch {} await sleep(250); } assert.ok(ready, "test server did not start");
    assert.equal((await fetch(base + "/api/media-library?kind=image")).status, 401);
    const forbidden = await fetch(base + "/api/media-library", { method: "PATCH", headers: { Cookie: `studio_session=${otherToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "trash", assetId: image }) });
    assert.equal(forbidden.status, 400);
    assert.equal((await call("/api/media-library?kind=image&search=suns&limit=1")).assets[0].id, image);
    assert.equal((await call(`/api/media-library?kind=image&asset_id=${image}&limit=1`)).assets[0].id, image);
    assert.deepEqual((await call(`/api/media-library?kind=image&usage=${image}`)).usage.scenes, ["Beach"]);
    await call("/api/media-library", { action: "rename", assetId: image, name: "Golden hour" });
    await call("/api/media-library", { action: "trash", assetId: image });
    assert.equal((await call("/api/media-library?kind=image")).assets.length, 0);
    assert.equal((await call(`/api/media-library?kind=image&asset_id=${image}`)).assets.length, 0);
    assert.equal((await call("/api/media-library?kind=image&trash=1")).assets[0].name, "Golden hour");
    assert.equal((await call("/api/scene-library")).images[0].trashed, true);
    assert.throws(() => db.enqueue(owner, "image_edit", { asset_id: image, prompt: "test" }, randomUUID()), /in trash/);
    await call("/api/media-library", { action: "restore", assetId: image });
    assert.equal((await call("/api/scene-library")).images[0].trashed, false);
    assert.equal((await call("/api/media-library?kind=image")).assets.length, 1);
    const character = randomUUID(), original = randomUUID();
    db.insert("assets", { id: original, user_id: owner, kind: "image", name: "Original", path: `${owner}/${original}.png`, size: 10 });
    db.insert("characters", { id: character, user_id: owner, asset_id: original, name: "Test", bio: "", appearance: "", visual_prompt: "" });
    db.insert("character_references", { id: randomUUID(), user_id: owner, character_id: character, asset_id: image });
    const primary = await fetch(base + "/api/character-references", { method: "POST", headers, body: JSON.stringify({ action: "set_primary", characterId: character, assetId: image }) });
    assert.equal(primary.status, 200); assert.equal(db.get("characters", { id: character }).asset_id, image);
    assert.ok(db.get("character_references", { user_id: owner, character_id: character, asset_id: original }));
    const blocked = await fetch(base + "/api/media-library", { method: "PATCH", headers, body: JSON.stringify({ action: "trash", assetId: image }) }); assert.equal(blocked.status, 400);
    for (const action of [{ action: "rename", categoryId: scene, name: "Sunset beach" }, { action: "delete", categoryId: scene }]) { const response = await fetch(base + "/api/scene-library", { method: "POST", headers, body: JSON.stringify(action) }); assert.equal(response.status, 200); }
    assert.equal((await call("/api/scene-library")).categories.length, 0);
    assert.equal((await call("/api/media-library?kind=image")).assets.length, 2);
  } finally { server.kill(); db.db.close(); delete process.env.STUDIO_DB_PATH; await sleep(200); await rm(root, { recursive: true, force: true }); }
});
