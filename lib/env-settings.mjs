import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { db } from "./local-db.mjs";
import { randomBytes } from "node:crypto";
import { studioRoot } from "./studio-root.mjs";
// In Docker the app directory is read-only for the node user, so the container
// points this at the mounted data volume (e.g. /app/data/.env.local).
const settingsPath =
  process.env.STUDIO_ENV_PATH || path.join(studioRoot, ".env.local");
export const settings = {
  STUDIO_PASSWORD: { secret: true, restart: "website + coordinator" },
  DEEPSEEK_API_KEY: { secret: true, restart: "coordinator" },
  OPENAI_API_KEY: { secret: true, restart: "coordinator for automatic video captions" },
  DEEPSEEK_MODEL: { restart: "coordinator" },
  COMFY_URL: { restart: "coordinator" },
  COMFYUI_PASSWORD: { secret: true, restart: "coordinator" },
  MODEL_PRESET: { restart: "RunPod pod + coordinator" },
  WORKER_ROLE: { restart: "coordinator" },
  COMFY_REMOTE: { restart: "coordinator" },
  COMFY_ROOT: { restart: "coordinator" },
  STUDIO_DB_PATH: { restart: "website + coordinator" },
  STUDIO_MEDIA_ROOT: { restart: "website + coordinator" },
  STUDIO_WORK_ROOT: { restart: "coordinator" },
  MEDIA_SIGNING_SECRET: { secret: true, restart: "website + coordinator" },
  STUDIO_AUTH_SALT: { secret: true, restart: "website + coordinator" },
  MEDIA_BACKEND: { restart: "coordinator" },
  CIVITAI_API_KEY: { secret: true, restart: "coordinator" },
};
const defaults = {
  DEEPSEEK_MODEL: "deepseek-flash",
  STUDIO_DB_PATH: "./data/studio.db",
  STUDIO_MEDIA_ROOT: "./data/media",
  STUDIO_WORK_ROOT: "/tmp/studio",
  COMFY_REMOTE: "true",
  MODEL_PRESET: "animate",
  WORKER_ROLE: "all",
  COMFY_ROOT: "/workspace/ComfyUI",
  MEDIA_BACKEND: "local",
};
export async function initializeDefaults() {
  let lines = [];
  try {
    lines = (await readFile(settingsPath, "utf8")).split(/\r?\n/);
  } catch {}
  const current = Object.fromEntries(
    lines
      .map((line) => {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        return m ? [m[1], m[2]] : [];
      })
      .filter((x) => x.length),
  );
  // Mirror .env.local into this process when an outer environment has not
  // already supplied a value. Password hashing and login must use one salt.
  for (const [key, value] of Object.entries(current))
    if (
      process.env.STUDIO_ENV_PATH || // settings saved in the UI win in Docker
      process.env[key] === undefined ||
      process.env[key] === ""
    )
      process.env[key] = value;
  // process.env now holds both the file values and anything supplied by the
  // outer environment (e.g. docker --env-file), so treat either as present.
  const have = (key) => current[key] || process.env[key];
  const add = { ...defaults };
  for (const key of ["STUDIO_AUTH_SALT", "MEDIA_SIGNING_SECRET"])
    if (!have(key)) add[key] = randomBytes(32).toString("hex");
  const missing = Object.entries(add).filter(([key]) => !have(key));
  if (missing.length) {
    const updated = lines.filter(
      (line) => !missing.some(([k]) => line.startsWith(k + "=")),
    );
    await writeFile(
      settingsPath,
      [...updated, ...missing.map(([k, v]) => k + "=" + v)].join("\n") + "\n",
      { mode: 0o600 },
    );
    for (const [key, value] of missing) process.env[key] = value;
  }
}
export async function readSettings() {
  await initializeDefaults();
  let lines = [];
  try {
    lines = (await readFile(settingsPath, "utf8")).split(/\r?\n/);
  } catch {}
  const file = {};
  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) file[m[1]] = m[2];
  }
  return Object.fromEntries(
    Object.entries(settings).map(([key, opt]) => [
      key,
      opt.secret
        ? { configured: !!(file[key] || process.env[key]) }
        : { value: file[key] ?? process.env[key] ?? "" },
    ]),
  );
}
export async function saveSettings(values) {
  await initializeDefaults();
  if (!values || typeof values !== "object" || Array.isArray(values))
    throw Error("Invalid settings");
  if (
    Object.hasOwn(values, "STUDIO_AUTH_SALT") &&
    values.STUDIO_AUTH_SALT !== process.env.STUDIO_AUTH_SALT &&
    db.prepare("SELECT 1 FROM users LIMIT 1").get()
  )
    throw Error("The account security salt cannot be changed after setup.");
  const entries = Object.entries(values);
  for (const [key, value] of entries) {
    if (!settings[key] || typeof value !== "string" || value.length > 4096)
      throw Error("Invalid setting: " + key);
    if (settings[key].secret && value === "") continue;
    if (/[\r\n\0]/.test(value)) throw Error("Newlines are not allowed");
  }
  let lines = [];
  try {
    lines = (await readFile(settingsPath, "utf8")).split(/\r?\n/);
  } catch {}
  const kept = lines.filter((line) => {
    const m = line.match(/^([A-Z0-9_]+)=/);
    return (
      !m ||
      !entries.some(([k, v]) => k === m[1] && !(settings[k].secret && v === ""))
    );
  });
  for (const [key, value] of entries) {
    if (settings[key].secret && value === "") continue;
    kept.push(key + "=" + value);
  }
  const file = settingsPath,
    temp = file + ".tmp";
  await writeFile(temp, kept.join("\n") + "\n", { mode: 0o600 });
  await rename(temp, file);
  for (const [key, value] of entries) {
    if (value !== "" || !settings[key].secret) process.env[key] = value;
  }
  return readSettings();
}
