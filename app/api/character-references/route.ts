import { randomUUID } from "node:crypto";
import { z } from "zod";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";

const schema = z.object({ action: z.enum(["add", "remove", "label", "set_primary"]), characterId: z.uuid(), assetId: z.uuid(), view: z.enum(["unlabeled", "portrait", "front", "side", "back", "three_quarter"]).optional(), preferred: z.boolean().optional() });

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const trash = new Set(db.query("media_trash", { user_id: user.id }).map((item) => item.asset_id));
    return Response.json({ references: db.query("character_references", { user_id: user.id }, { order: "created_at DESC" }).filter((item) => !trash.has(item.asset_id)), labels: db.query("reference_labels", { user_id: user.id }).filter((item) => !trash.has(item.asset_id)) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = schema.parse(await request.json());
    if (!db.get("characters", { id: body.characterId, user_id: user.id }) || !db.get("assets", { id: body.assetId, user_id: user.id, kind: "image" })) throw Error("Character or image unavailable");
    const existing = db.get("character_references", { user_id: user.id, character_id: body.characterId, asset_id: body.assetId });
    if (body.action !== "remove" && db.get("media_trash", { user_id: user.id, asset_id: body.assetId })) throw Error("Restore this image from trash first.");
    if (body.action === "set_primary") {
      database.exec("BEGIN IMMEDIATE");
      try {
        const character = db.get("characters", { id: body.characterId, user_id: user.id });
        if (!character || !db.get("assets", { id: body.assetId, user_id: user.id, kind: "image" }) || db.get("media_trash", { user_id: user.id, asset_id: body.assetId })) throw Error("Character or image unavailable.");
        if (!db.get("character_references", { user_id: user.id, character_id: body.characterId, asset_id: body.assetId }) && character.asset_id !== body.assetId) throw Error("Add this image as a reference first.");
        if (character.asset_id !== body.assetId) {
          database.prepare("INSERT OR IGNORE INTO character_references(id,user_id,character_id,asset_id) VALUES(?,?,?,?)").run(randomUUID(), user.id, body.characterId, character.asset_id);
          database.prepare("UPDATE characters SET asset_id=? WHERE id=? AND user_id=?").run(body.assetId, body.characterId, user.id);
        }
        database.exec("COMMIT");
      } catch (error) { database.exec("ROLLBACK"); throw error; }
      return Response.json({ ok: true });
    }
    if (body.action === "label") {
      const character = db.get("characters", { id: body.characterId, user_id: user.id });
      if (!existing && character.asset_id !== body.assetId) throw Error("Add this image as a character reference first.");
      if (!body.view) throw Error("Choose a reference view.");
      const label = db.get("reference_labels", { user_id: user.id, character_id: body.characterId, asset_id: body.assetId });
      if (body.preferred && body.view !== "unlabeled") for (const other of db.query("reference_labels", { user_id: user.id, character_id: body.characterId, view: body.view })) if (other.id !== label?.id && other.preferred) db.update("reference_labels", other.id, { preferred: 0 });
      db.insert("reference_labels", { id: label?.id || randomUUID(), user_id: user.id, character_id: body.characterId, asset_id: body.assetId, view: body.view, preferred: body.preferred ? 1 : 0 }, true);
      return Response.json({ ok: true });
    }
    if (body.action === "remove") {
      if (existing) db.remove("character_references", existing.id);
      const label = db.get("reference_labels", { user_id: user.id, character_id: body.characterId, asset_id: body.assetId });
      if (label) db.remove("reference_labels", label.id);
      return Response.json({ ok: true });
    }
    return Response.json({ reference: existing || db.insert("character_references", { id: randomUUID(), user_id: user.id, character_id: body.characterId, asset_id: body.assetId }) });
  } catch (error) { return failure(error); }
}
