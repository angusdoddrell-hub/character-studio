import { db, get } from "./local-db.mjs";
import {
  builtinAdapters,
  compatibleBuiltin,
  defaultStack,
  workflows,
} from "./workflow-catalog.mjs";
export function workflowSettings(owner, key) {
  const row = db
    .prepare(
      "SELECT revision,stack FROM workflow_settings WHERE user_id=? AND workflow_key=?",
    )
    .get(owner, key);
  return row
    ? { revision: row.revision, stack: JSON.parse(row.stack) }
    : { revision: 0, stack: defaultStack(key) };
}
export function saveWorkflowSettings(owner, key, revision, stack) {
  if (!workflows.some((w) => w.id === key)) throw Error("Unknown workflow");
  const seen = new Set();
  for (const item of stack) {
    if (seen.has(item.id))
      throw Error("A LoRA can appear only once in a workflow.");
    if (!Number.isFinite(item.weight) || Math.abs(item.weight) > 2)
      throw Error("Weights must be between -2 and 2.");
    if (
      builtinAdapters.some((a) => a.id === item.id)
        ? !compatibleBuiltin(key, item.id)
        : !get("assets", { id: item.id, user_id: owner, kind: "lora" })
    )
      throw Error("LoRA unavailable for this workflow.");
    seen.add(item.id);
  }
  const encoded = JSON.stringify(stack);
  const result =
    revision === 0
      ? db
          .prepare(
            "INSERT INTO workflow_settings(user_id,workflow_key,revision,stack) VALUES(?,?,1,?) ON CONFLICT DO NOTHING",
          )
          .run(owner, key, encoded)
      : db
          .prepare(
            "UPDATE workflow_settings SET stack=?,revision=revision+1 WHERE user_id=? AND workflow_key=? AND revision=?",
          )
          .run(encoded, owner, key, revision);
  if (!result.changes) return null;
  return { revision: revision + 1, stack };
}
