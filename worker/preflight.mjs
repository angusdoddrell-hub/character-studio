import { pathToFileURL } from "node:url";
import { mkdir, access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { db } from "../lib/local-db.mjs";
export async function preflight(env = process.env) {
  const checks = [],
    add = (name, ok, detail) => checks.push({ name, ok, detail });
  add(
    "Studio password",
    !!env.STUDIO_PASSWORD && env.STUDIO_PASSWORD.length >= 8,
    "Set a private STUDIO_PASSWORD (8+ characters).",
  );
  add(
    "DeepSeek",
    !!env.DEEPSEEK_API_KEY,
    "Set DEEPSEEK_API_KEY in .env.local.",
  );
  try {
    const dir = path.resolve(env.STUDIO_MEDIA_ROOT || "data/media");
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
    db.prepare("SELECT 1").get();
    add(
      "Local database and media",
      true,
      "SQLite and local media storage are ready.",
    );
  } catch {
    add(
      "Local database and media",
      false,
      "Ensure the server can write data/studio.db and data/media.",
    );
  }
  return checks;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const checks = await preflight();
  for (const c of checks)
    console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}: ${c.detail}`);
  if (checks.some((c) => !c.ok)) process.exitCode = 1;
}
