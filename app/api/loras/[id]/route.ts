import { existsSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { mediaPath, mediaRoot } from "@/lib/local-media.mjs";
import { z } from "zod";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { db, user } = await context(request);
    const { id } = await params;
    if (!db.get("assets", { id, user_id: user.id, kind: "lora" })) return Response.json({ error: "LoRA not found." }, { status: 404 });
    const body = z.object({ name: z.string().trim().min(1).max(200).optional(), source_url: z.union([z.literal(""), z.url().max(8192).refine((v) => { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; }, "Use an HTTPS link without embedded credentials.")]), trigger_words: z.string().trim().max(2000), default_weight: z.number().min(-2).max(2).nullable().optional(), lora_type: z.enum(["image", "video"]).optional() }).parse(await request.json());
    if (body.name) database.prepare("UPDATE assets SET name=? WHERE id=? AND user_id=?").run(body.name, id, user.id);
    db.insert("lora_metadata", { id, user_id: user.id, source_url: body.source_url, trigger_words: body.trigger_words, lora_type: body.lora_type ?? (db.get("lora_metadata", { id, user_id: user.id })?.lora_type || ""), default_weight: body.default_weight === undefined ? (db.get("lora_metadata", { id, user_id: user.id })?.default_weight ?? null) : body.default_weight }, true);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user } = await context(request);
    const { id } = await params;
    if (!/^[a-f0-9-]{36}$/.test(id)) return Response.json({ error: "Invalid LoRA ID." }, { status: 400 });
    let source = "", target = "", moved = false;
    database.exec("BEGIN IMMEDIATE");
    try {
      const asset = database.prepare("SELECT * FROM assets WHERE id=? AND user_id=? AND kind='lora'").get(id, user.id);
      if (!asset) { database.exec("ROLLBACK"); return Response.json({ error: "LoRA not found." }, { status: 404 }); }
      const active = database.prepare(`SELECT id FROM jobs WHERE user_id=? AND status IN ('queued','running') AND
        (json_extract(payload,'$.lora_id')=? OR EXISTS (SELECT 1 FROM json_each(payload,'$.loras') WHERE json_extract(value,'$.asset_id')=?) OR EXISTS (SELECT 1 FROM json_each(payload,'$.cinema.shots') shot, json_each(shot.value,'$.loras') lora WHERE json_extract(lora.value,'$.asset_id')=?)) LIMIT 1`).get(user.id, id, id, id);
      if (active) { database.exec("ROLLBACK"); return Response.json({ error: "This LoRA is used by a queued or running job. Wait for it to finish before removing it." }, { status: 409 }); }
      source = mediaPath(asset.path);
      const trash = join(mediaRoot(), ".trash");
      mkdirSync(trash, { recursive: true });
      target = join(trash, `${id}.safetensors`);
      if (existsSync(target)) throw Error("A recovery copy already exists; removal was not performed.");
      if (existsSync(/*turbopackIgnore: true*/ source)) { renameSync(source, target); moved = true; }
      database.prepare("DELETE FROM assets WHERE id=? AND user_id=? AND kind='lora'").run(id, user.id);
      database.prepare("DELETE FROM lora_metadata WHERE id=? AND user_id=?").run(id, user.id);
      database.exec("COMMIT");
      return Response.json({ ok: true });
    } catch (error) {
      try { database.exec("ROLLBACK"); } catch {}
      if (moved) renameSync(target, source);
      throw error;
    }
  } catch (error) { return failure(error); }
}
