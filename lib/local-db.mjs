import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
const file = path.resolve(
  /* turbopackIgnore: true */ process.env.STUDIO_DB_PATH || "data/studio.db",
);
mkdirSync(path.dirname(file), { recursive: true });
export const db = new DatabaseSync(file);
// Multiple web/build workers can open the same database at once.
db.exec("PRAGMA busy_timeout=10000;");
// Switching a brand-new database to WAL can fail at once with "database is locked" while other
// workers are creating it at the same moment (every statement here is idempotent), so retry briefly.
function execWhenFree(sql) {
  for (let attempt = 0; ; attempt++) {
    try { return db.exec(sql); }
    catch (error) {
      if (error.errcode !== 5 || attempt >= 100) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}
execWhenFree(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ai_prompts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,job_id TEXT,provider TEXT NOT NULL,model TEXT NOT NULL,purpose TEXT NOT NULL,system_prompt TEXT,user_prompt TEXT NOT NULL,edited_system_prompt TEXT,edited_user_prompt TEXT,edited_at TEXT,attachments TEXT DEFAULT '[]',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS qwen_system_prompts(user_id TEXT NOT NULL,purpose TEXT NOT NULL,system_prompt TEXT NOT NULL,PRIMARY KEY(user_id,purpose));
CREATE INDEX IF NOT EXISTS ai_prompts_owner_created ON ai_prompts(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS render_templates(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,settings TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS render_templates_owner_created ON render_templates(user_id,created_at DESC);
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,kind TEXT NOT NULL,name TEXT NOT NULL,path TEXT NOT NULL UNIQUE,size INTEGER NOT NULL,storage TEXT DEFAULT 'local',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS characters(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,asset_id TEXT NOT NULL,name TEXT NOT NULL,bio TEXT NOT NULL,appearance TEXT NOT NULL,visual_prompt TEXT NOT NULL,tags TEXT DEFAULT '[]',model TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,status TEXT DEFAULT 'queued',stage TEXT DEFAULT 'Waiting for worker',error TEXT,prompt_id TEXT,result TEXT,lease_until INTEGER,worker_id TEXT,attempts INTEGER DEFAULT 0,parent_job_id TEXT UNIQUE,created_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(status,created_at);
CREATE TABLE IF NOT EXISTS generations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL,job_id TEXT UNIQUE,asset_id TEXT NOT NULL,caption TEXT NOT NULL,prompt TEXT NOT NULL,settings TEXT NOT NULL,workflow_version TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS workflow_settings(user_id TEXT NOT NULL, workflow_key TEXT NOT NULL, revision INTEGER NOT NULL, stack TEXT NOT NULL, PRIMARY KEY(user_id,workflow_key));
CREATE TABLE IF NOT EXISTS worker_status(id TEXT PRIMARY KEY,role TEXT,engines TEXT,last_seen TEXT);
CREATE TABLE IF NOT EXISTS character_references(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,character_id,asset_id));
CREATE TABLE IF NOT EXISTS reference_labels(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL,asset_id TEXT NOT NULL,view TEXT NOT NULL DEFAULT 'unlabeled',preferred INTEGER NOT NULL DEFAULT 0,UNIQUE(user_id,character_id,asset_id));
CREATE TABLE IF NOT EXISTS image_derivatives(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,original_asset_id TEXT NOT NULL,asset_id TEXT NOT NULL,method TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS scene_categories(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,mature INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS scene_prompts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,prompt TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS location_categories(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS location_prompts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,prompt TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS location_images(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,category_id TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,category_id,asset_id));
CREATE TABLE IF NOT EXISTS scene_locations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,location_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scene_loras(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,settings TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS lora_metadata(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,source_url TEXT NOT NULL DEFAULT '',trigger_words TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS scene_images(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,category_id TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,category_id,asset_id));
CREATE TABLE IF NOT EXISTS media_characters(asset_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS scene_cards(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,asset_id TEXT NOT NULL,card TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS studio_loras(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,settings TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS character_posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,character_id TEXT NOT NULL,asset_id TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,character_id,asset_id));
CREATE TABLE IF NOT EXISTS media_trash(asset_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,trashed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
`);
// Populate verified imports only when the user has not saved metadata.
if (!db.prepare("PRAGMA table_info(lora_metadata)").all().some((column) => column.name === "lora_type")) db.exec("ALTER TABLE lora_metadata ADD COLUMN lora_type TEXT NOT NULL DEFAULT ''");
if (!db.prepare("PRAGMA table_info(lora_metadata)").all().some((column) => column.name === "default_weight")) {
  try { db.exec("ALTER TABLE lora_metadata ADD COLUMN default_weight REAL"); }
  catch (error) { if (!String(error).includes("duplicate column")) throw error; }
}
db.exec(`INSERT OR IGNORE INTO lora_metadata (id,user_id,source_url,trigger_words,default_weight)
  SELECT a.id,a.user_id,json_extract(j.payload,'$.url'),
    CASE WHEN json_extract(j.payload,'$.url') LIKE '%huggingface.co/fal/MiniMax-H3-Realism-People-LoRA/%' THEN 'r34l1sm' ELSE '' END,
    CASE WHEN json_extract(j.payload,'$.url') LIKE '%minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors%' THEN 1.0 ELSE 0.8 END
  FROM assets a JOIN jobs j ON j.id=a.id AND j.user_id=a.user_id AND j.kind='import'
  WHERE a.kind='lora' AND (json_extract(j.payload,'$.url') LIKE '%huggingface.co/fal/MiniMax-H3-Realism-People-LoRA/%h3-realism-people-t2v-i2v-r2v.safetensors%'
    OR json_extract(j.payload,'$.url') LIKE '%/HMNSFW-Extreme-Realism.safetensors%'
    OR json_extract(j.payload,'$.url') LIKE '%huggingface.co/Comfy-Org/MiniMax-H3/%/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors%')`);
const characterColumns = new Set(
  db
    .prepare("PRAGMA table_info(characters)")
    .all()
    .map((column) => column.name),
);
if (!db.prepare("PRAGMA table_info(jobs)").all().some((column) => column.name === "cancel_requested"))
  db.exec("ALTER TABLE jobs ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0");

export function requestJobCancellation(id, userId) {
  const updated = db.prepare(`UPDATE jobs SET cancel_requested=1,
    status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,
    stage=CASE WHEN status='queued' THEN 'Cancelled' ELSE 'Cancelling…' END,
    updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND user_id=? AND kind='h3' AND status IN ('queued','running')`).run(id, userId);
  return updated.changes > 0;
}
for (const column of [
  "username",
  "physical_description",
  "hair_color",
  "eye_color",
  "clothing",
  "distinctive_features",
  "preserve_details",
])
  if (!characterColumns.has(column))
    db.exec(
      `ALTER TABLE characters ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`,
    );
const promptColumns = new Set(
  db
    .prepare("PRAGMA table_info(ai_prompts)")
    .all()
    .map((column) => column.name),
);
for (const column of [
  "edited_system_prompt",
  "edited_user_prompt",
  "edited_at",
])
  if (!promptColumns.has(column))
    db.exec(`ALTER TABLE ai_prompts ADD COLUMN ${column} TEXT`);
const sceneColumns = new Set(
  db
    .prepare("PRAGMA table_info(scene_categories)")
    .all()
    .map((column) => column.name),
);
if (!sceneColumns.has("mature"))
  db.exec(
    "ALTER TABLE scene_categories ADD COLUMN mature INTEGER NOT NULL DEFAULT 0",
  );
const json = (r, fields) =>
  r &&
  Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k,
      fields.includes(k) && typeof v === "string" ? parse(v) : v,
    ]),
  );
const parse = (v) => {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
function rows(sql, params = []) {
  return db
    .prepare(sql)
    .all(...params)
    .map((r) =>
      json(r, [
        "tags",
        "payload",
        "result",
        "settings",
        "engines",
        "attachments",
        "settings",
      ]),
    );
}
export function query(table, where = {}, options = {}) {
  const allowed = [
    "users",
    "assets",
    "characters",
    "jobs",
    "generations",
    "worker_status",
    "ai_prompts",
    "render_templates",
    "character_references",
    "reference_labels",
    "image_derivatives",
    "scene_categories",
    "scene_prompts",
    "scene_loras",
    "lora_metadata",
    "scene_images",
    "media_characters",
    "media_trash",
    "character_posts",
    "studio_loras",
    "scene_cards",
    "location_categories",
    "location_prompts",
    "location_images",
    "scene_locations",
  ];
  if (!allowed.includes(table)) throw Error("Invalid table");
  const keys = Object.keys(where);
  return rows(
    `SELECT * FROM ${table}${keys.length ? " WHERE " + keys.map((k) => k + "=?").join(" AND ") : ""}${options.order ? " ORDER BY " + options.order : ""}${options.limit ? " LIMIT " + Number(options.limit) : ""}`,
    keys.map((k) => where[k]),
  );
}
export function get(table, where) {
  return query(table, where)[0] || null;
}
export function insert(table, row, conflict = false) {
  const keys = Object.keys(row),
    vals = keys.map((k) =>
      row[k] !== null && typeof row[k] === "object"
        ? JSON.stringify(row[k])
        : row[k],
    );
  const sql = `INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")}) ${
    conflict
      ? "ON CONFLICT(id) DO UPDATE SET " +
        keys
          .filter((k) => k !== "id")
          .map((k) => k + "=excluded." + k)
          .join(",")
      : ""
  }`;
  db.prepare(sql).run(...vals);
  return get(table, { id: row.id }) || row;
}
export function update(table, id, values) {
  const keys = Object.keys(values);
  db.prepare(
    `UPDATE ${table} SET ${keys.map((k) => k + "=?").join(",")} WHERE id=?`,
  ).run(
    ...keys.map((k) =>
      values[k] !== null && typeof values[k] === "object"
        ? JSON.stringify(values[k])
        : values[k],
    ),
    id,
  );
  return get(table, { id });
}
export function remove(table, id) {
  db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
}
export function deleteCharacter(owner, id) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const character = get("characters", { id, user_id: owner });
    const active = character && db.prepare(
      "SELECT id FROM jobs WHERE user_id=? AND status IN ('queued','running') AND (id=? OR json_extract(payload,'$.character_id')=?) LIMIT 1",
    ).get(owner, id, id);
    if (character && !active) {
      db.prepare("DELETE FROM character_references WHERE character_id=? AND user_id=?").run(id, owner);
      db.prepare("DELETE FROM reference_labels WHERE character_id=? AND user_id=?").run(id, owner);
      db.prepare("DELETE FROM media_characters WHERE character_id=? AND user_id=?").run(id, owner);
      db.prepare("DELETE FROM characters WHERE id=? AND user_id=?").run(id, owner);
    }
    db.exec("COMMIT");
    if (!character) return "missing";
    return active ? "busy" : "deleted";
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
export function enqueue(owner, kind, payload, id) {
  db.exec("BEGIN IMMEDIATE");
  try {
  if (db.prepare("SELECT 1 FROM media_trash t, json_tree(?) p WHERE t.user_id=? AND p.value=t.asset_id LIMIT 1").get(JSON.stringify(payload), owner)) throw Error("A selected image or video is in trash. Restore it before starting a job.");
  if (
    query("jobs", { user_id: owner, status: "queued" }).length +
      query("jobs", { user_id: owner, status: "running" }).length >=
    12
  )
    throw Error("Queue full: wait for existing jobs");
  if (
    kind === "profile" &&
    !get("assets", { id: payload.asset_id, user_id: owner, kind: "image" })
  )
    throw Error("Image not found");
  if (kind === "profile" && payload.character_id &&
    !get("characters", { id: payload.character_id, asset_id: payload.asset_id, user_id: owner }))
    throw Error("Character unavailable.");
  if (
    kind === "render" &&
    (!get("characters", { id: payload.character_id, user_id: owner }) ||
      (payload.extension_kind === "imagine"
        ? !get("generations", {
            id: payload.extend_from,
            user_id: owner,
            character_id: payload.character_id,
          })
        : !get("assets", {
            id: payload.motion_id,
            user_id: owner,
            kind: "video",
          })))
  )
    throw Error("Character or motion not found");
  const job = insert("jobs", {
    id,
    user_id: owner,
    kind,
    payload,
    status: "queued",
  });
  db.exec("COMMIT");
  return job;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
export function enqueueComparison(owner, payload, group, cleanId, selectedId) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const count = db.prepare("SELECT count(*) AS n FROM jobs WHERE user_id=? AND status IN ('queued','running')").get(owner).n;
    if (count + 2 > 12) throw Error("Queue needs two free slots for the comparison.");
    if (db.prepare("SELECT 1 FROM media_trash t, json_tree(?) p WHERE t.user_id=? AND p.value=t.asset_id LIMIT 1").get(JSON.stringify(payload), owner)) throw Error("A selected image or video is in trash. Restore it before starting a job.");
    // Snapshot identical trigger text for both prompts; only the model weights differ.
    const clean = { ...payload, loras: payload.loras.filter((lora) => lora.stage !== "still"), comparison_prompt_loras: payload.loras, comparison: { group, variant: "clean" } };
    const selected = { ...payload, comparison_prompt_loras: payload.loras, comparison: { group, variant: "selected" } };
    const jobs = [insert("jobs", { id: cleanId, user_id: owner, kind: "h3", payload: clean, status: "queued" }), insert("jobs", { id: selectedId, user_id: owner, kind: "h3", payload: selected, status: "queued" })];
    db.exec("COMMIT");
    return jobs;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
export function retryRender(owner, id) {
  db.exec("BEGIN IMMEDIATE");
  try {
  const existing = get("jobs", { id, user_id: owner });
  if (existing && db.prepare("SELECT 1 FROM media_trash t, json_tree(?) p WHERE t.user_id=? AND p.value=t.asset_id LIMIT 1").get(JSON.stringify(existing.payload), owner)) throw Error("Restore the job's media from trash before retrying.");
  if (
    db
      .prepare(
        "SELECT count(*) AS n FROM jobs WHERE user_id=? AND status IN ('queued','running')",
      )
      .get(owner).n >= 12
  )
    throw Error("Queue full: wait for existing jobs");
  const changed = db
    .prepare(
      "UPDATE jobs SET status='queued',stage='Waiting for worker',error=NULL,attempts=0 WHERE id=? AND user_id=? AND kind='h3' AND status='failed' AND prompt_id IS NULL AND COALESCE(json_extract(result,'$.submission_started'),0)=0",
    )
    .run(id, owner);
  if (!changed.changes) throw Error("This job cannot be safely retried automatically. Create a new generation after checking the pod queue.");
  const job = get("jobs", { id, user_id: owner });
  db.exec("COMMIT");
  return job;
  } catch (error) { db.exec("ROLLBACK"); throw error; }
}
export function deleteQueuedJob(owner, id) {
  return (
    db
      .prepare("DELETE FROM jobs WHERE id=? AND user_id=? AND status='queued'")
      .run(id, owner).changes > 0
  );
}
export function claim(worker, kinds) {
  db.prepare(
    "UPDATE jobs SET status='failed',error='Worker lease expired repeatedly' WHERE status='running' AND lease_until<? AND attempts>=3",
  ).run(Date.now());
  if (!kinds.length) return null;
  const claimed = db.prepare(
    "UPDATE jobs SET status='running',worker_id=?,lease_until=?,attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=(" +
      "SELECT id FROM jobs WHERE (status='queued' OR (status='running' AND lease_until<? AND attempts<3)) AND kind IN (" +
      kinds.map(() => "?").join(",") + ") ORDER BY created_at, rowid LIMIT 1) RETURNING id",
  ).get(worker, Date.now() + 120000, Date.now(), ...kinds);
  return claimed ? get("jobs", { id: claimed.id }) : null;
}
export function followup(parent) {
  const p = get("jobs", { id: parent });
  if (!p?.payload.render_after) throw Error("No follow-up render");
  const id = "render-" + parent;
  if (get("jobs", { parent_job_id: parent }))
    return get("jobs", { parent_job_id: parent }).id;
  insert("jobs", {
    id,
    user_id: p.user_id,
    kind: "render",
    payload: {
      ...p.payload.render_after,
      character_id: p.payload.character_id || p.id,
    },
    parent_job_id: parent,
  });
  return id;
}
