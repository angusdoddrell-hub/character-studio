import { context, failure } from "@/lib/server";
import { signMedia } from "@/lib/local-media.mjs";
import { db as database } from "@/lib/local-db.mjs";
import { mediaAssociations } from "@/lib/media-associations.mjs";
import { z } from "zod";
import { mediaUsage, setMediaTrash } from "@/lib/media-management.mjs";

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const params = new URL(request.url).searchParams;
    const kind = params.get("kind");
    if (kind !== "image" && kind !== "video") throw Error("Choose image or video media.");
    const characters = db.query("characters", { user_id: user.id });
    const assets = db.query("assets", { user_id: user.id, kind }, { order: "created_at DESC" });
    const trashed = new Set(db.query("media_trash", { user_id: user.id }).map((item: { asset_id: string }) => item.asset_id));
    const usageId = params.get("usage");
    if (usageId) {
      if (!db.get("assets", { id: usageId, user_id: user.id, kind })) throw Error("Media unavailable.");
      return Response.json({ usage: mediaUsage(database, user.id, usageId) });
    }
    const assigned = db.query("media_characters", { user_id: user.id });
    const associations = mediaAssociations({ characters, assigned,
      references: db.query("character_references", { user_id: user.id }),
      generations: db.query("generations", { user_id: user.id }),
      jobs: db.query("jobs", { user_id: user.id, kind: "h3" }),
      captions: db.query("jobs", { user_id: user.id, kind: "video_caption", status: "complete" }) });
    const expires = Date.now() + 900000;
    const search = (params.get("search") || "").trim().toLocaleLowerCase();
    const filter = params.get("character") || "all";
    const assetId = params.get("asset_id");
    let filtered = assets.filter((a: { id: string; name: string }) => (!assetId || a.id === assetId) && (params.get("trash") === "1" ? trashed.has(a.id) : !trashed.has(a.id)) && (!search || a.name.toLocaleLowerCase().includes(search)) && (filter === "all" || (filter === "unassigned" ? !associations.get(a.id)?.size : associations.get(a.id)?.has(filter))));
    if (params.get("sort") === "name") filtered = filtered.sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
    else if (params.get("sort") === "oldest") filtered = filtered.reverse();
    const total = filtered.length;
    if (params.has("limit")) { const limit = Math.min(100, Math.max(1, Number(params.get("limit")) || 36)); const offset = Math.max(0, Number(params.get("offset")) || 0); filtered = filtered.slice(offset, offset + limit); }
    return Response.json({ total, characters: characters.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })),
      assets: filtered.map((a: { id: string; name: string }) => ({ id: a.id, name: a.name,
        characterIds: [...(associations.get(a.id) || [])], assignedCharacterId: assigned.find((m: { asset_id: string }) => m.asset_id === a.id)?.character_id || "", url: `/api/media/${a.id}?expires=${expires}&signature=${signMedia(a.id, expires)}` })) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.discriminatedUnion("action", [z.object({ action: z.literal("rename"), assetId: z.uuid(), name: z.string().trim().min(1).max(200) }), z.object({ action: z.enum(["trash", "restore"]), assetId: z.uuid() })]).parse(await request.json());
    if (!db.get("assets", { id: body.assetId, user_id: user.id }) || !["image", "video"].includes(db.get("assets", { id: body.assetId, user_id: user.id }).kind)) throw Error("Media unavailable.");
    if (body.action === "rename") database.prepare("UPDATE assets SET name=? WHERE id=? AND user_id=?").run(body.name, body.assetId, user.id);
    else setMediaTrash(database, user.id, body.assetId, body.action === "trash");
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const { assetId, characterId } = z.object({ assetId: z.string().min(1).max(100), characterId: z.uuid().nullable() }).parse(await request.json());
    const asset = db.get("assets", { id: assetId, user_id: user.id });
    if (!asset || !["image", "video"].includes(asset.kind)) throw Error("Media unavailable.");
    if (characterId && !db.get("characters", { id: characterId, user_id: user.id })) throw Error("Character unavailable.");
    if (characterId) database.prepare("INSERT INTO media_characters(asset_id,user_id,character_id) VALUES(?,?,?) ON CONFLICT(asset_id) DO UPDATE SET character_id=excluded.character_id WHERE user_id=excluded.user_id").run(assetId, user.id, characterId);
    else database.prepare("DELETE FROM media_characters WHERE asset_id=? AND user_id=?").run(assetId, user.id);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
