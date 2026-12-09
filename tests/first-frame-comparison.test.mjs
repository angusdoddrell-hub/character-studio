import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { addIdentityDetails } from "../worker/h3-prompt.mjs";

test("comparison queues matching stills atomically with only the still LoRAs changed", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "studio-compare-"));
  process.env.STUDIO_DB_PATH = path.join(dir, "test.db");
  const db = await import("../lib/local-db.mjs");
  try {
    const owner = randomUUID(), ref = randomUUID(), group = randomUUID();
    const payload = { seed: 42, references: [ref], scene_asset_id: randomUUID(), still_only: true, still_quality: "full", loras: [{ stage: "still", asset_id: randomUUID(), weight: 0.5 }, { stage: "video", asset_id: randomUUID(), weight: 0.8 }] };
    const [clean, selected] = db.enqueueComparison(owner, payload, group, randomUUID(), randomUUID());
    assert.equal(clean.payload.seed, selected.payload.seed);
    assert.deepEqual(clean.payload.references, selected.payload.references);
    assert.equal(clean.payload.scene_asset_id, selected.payload.scene_asset_id);
    assert.deepEqual(clean.payload.loras, payload.loras.filter((item) => item.stage === "video"));
    assert.deepEqual(selected.payload.loras, payload.loras);
    assert.deepEqual(clean.payload.comparison_prompt_loras, selected.payload.comparison_prompt_loras);
    assert.equal(clean.payload.comparison.variant, "clean");
    assert.equal(selected.payload.comparison.variant, "selected");
    for (let i = 0; i < 9; i++) db.insert("jobs", { id: randomUUID(), user_id: owner, kind: "h3", payload: {}, status: "queued" });
    assert.throws(() => db.enqueueComparison(owner, payload, randomUUID(), randomUUID(), randomUUID()), /two free slots/);
    assert.equal(db.query("jobs", { user_id: owner, status: "queued" }).length, 11);
  } finally { db.db.close(); delete process.env.STUDIO_DB_PATH; await rm(dir, { recursive: true, force: true }); }
});

test("optional identity details are retained without inventing text", () => {
  assert.equal(addIdentityDetails("A scene.", ""), "A scene.");
  assert.match(addIdentityDetails("A scene.", "round glasses"), /Preserve these character details: round glasses/);
});
