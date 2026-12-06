import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("cancellation is owner-scoped and immediately removes queued jobs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "studio-cancel-test-"));
  process.env.STUDIO_DB_PATH = join(dir, "studio.db");
  const local = await import("../lib/local-db.mjs");
  try {
    local.enqueue("owner", "h3", {}, "queued-id");
    local.enqueue("owner", "h3", {}, "running-id");
    local.update("jobs", "running-id", { status: "running" });
    assert.equal(local.requestJobCancellation("queued-id", "other"), false);
    assert.equal(local.get("jobs", { id: "queued-id" }).status, "queued");
    assert.equal(local.requestJobCancellation("queued-id", "owner"), true);
    assert.equal(local.get("jobs", { id: "queued-id" }).status, "cancelled");
    assert.equal(local.requestJobCancellation("running-id", "owner"), true);
    const running = local.get("jobs", { id: "running-id" });
    assert.equal(running.status, "running");
    assert.equal(running.cancel_requested, 1);
    assert.equal(local.requestJobCancellation("queued-id", "owner"), false);
  } finally {
    local.db.close();
    delete process.env.STUDIO_DB_PATH;
    await rm(dir, { recursive: true, force: true });
  }
});
