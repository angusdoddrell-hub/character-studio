import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

const root = await mkdtemp(path.join(os.tmpdir(), "studio-queue-delete-"));
process.env.STUDIO_DB_PATH = path.join(root, "studio.db");
const { db, deleteQueuedJob, get, insert, claim } =
  await import("../lib/local-db.mjs");

after(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

test("deleting an owned queued job lets the next job be claimed", () => {
  const owner = randomUUID();
  const firstId = randomUUID();
  const nextId = randomUUID();
  insert("jobs", {
    id: firstId,
    user_id: owner,
    kind: "profile",
    payload: {},
    status: "queued",
    created_at: "2026-01-01 00:00:00",
  });
  insert("jobs", {
    id: nextId,
    user_id: owner,
    kind: "profile",
    payload: {},
    status: "queued",
    created_at: "2026-01-02 00:00:00",
  });

  assert.equal(deleteQueuedJob(owner, firstId), true);
  assert.equal(get("jobs", { id: firstId }), null);
  assert.equal(claim("worker", ["profile"]).id, nextId);
});

test("deleting a running or another user's job is refused", () => {
  const owner = randomUUID();
  const otherOwner = randomUUID();
  const runningId = randomUUID();
  const otherId = randomUUID();
  insert("jobs", {
    id: runningId,
    user_id: owner,
    kind: "profile",
    payload: {},
    status: "running",
  });
  insert("jobs", {
    id: otherId,
    user_id: otherOwner,
    kind: "profile",
    payload: {},
    status: "queued",
  });

  assert.equal(deleteQueuedJob(owner, runningId), false);
  assert.equal(deleteQueuedJob(owner, otherId), false);
  assert.ok(get("jobs", { id: runningId }));
  assert.ok(get("jobs", { id: otherId }));
});
