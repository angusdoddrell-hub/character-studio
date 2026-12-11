import { randomUUID } from "node:crypto";
import { z } from "zod";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { sampleScenes } from "@/lib/sample-scenes";

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("rename"), categoryId: z.uuid(), name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("delete"), categoryId: z.uuid() }),
  z.object({ action: z.literal("save_prompt"), categoryId: z.uuid(), prompt: z.string().trim().max(4000) }),
  z.object({ action: z.literal("save_loras"), categoryId: z.uuid(), settings: z.object({ loras: z.array(z.object({ asset_id: z.uuid(), stage: z.enum(["still", "video"]), weight: z.number().min(-2).max(2), bypassed: z.boolean().default(false) })).max(8), still_bypassed: z.boolean(), video_bypassed: z.boolean() }) }),
  z.object({ action: z.literal("add_image"), categoryId: z.uuid(), assetId: z.uuid() }),
  z.object({ action: z.literal("remove_image"), imageId: z.uuid() }),
  z.object({ action: z.literal("set_mature"), categoryId: z.uuid(), mature: z.boolean() }),
  z.object({ action: z.literal("seed_samples") }),
  z.object({ action: z.literal("set_location"), categoryId: z.uuid(), locationId: z.string().max(64) }),
]);

// The header "Mature" toggle sets this cookie. It only controls what is listed;
// it is a display preference, not an access control.
function showMature(request: Request) {
  return /(?:^|;\s*)studio_mature=1(?:;|$)/.test(request.headers.get("cookie") || "");
}

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    return Response.json({
      categories: db.query("scene_categories", { user_id: user.id }, { order: "created_at DESC" }).filter((category: { mature?: number }) => showMature(request) || !category.mature).map((category: { id: string; mature?: number }) => ({ ...category, mature: Boolean(category.mature), prompt: db.get("scene_prompts", { id: category.id, user_id: user.id })?.prompt || "", lora_settings: db.get("scene_loras", { id: category.id, user_id: user.id })?.settings ?? null, location_id: db.get("scene_locations", { id: category.id, user_id: user.id })?.location_id || "" })),
      images: db.query("scene_images", { user_id: user.id }, { order: "created_at DESC" }).map((item) => ({ ...item, trashed: Boolean(db.get("media_trash", { user_id: user.id, asset_id: item.asset_id })) })),
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = requestSchema.parse(await request.json());
    if (body.action === "create") {
      return Response.json({ category: db.insert("scene_categories", { id: randomUUID(), user_id: user.id, name: body.name }) }, { status: 201 });
    }
    if (body.action === "rename" || body.action === "delete") {
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id })) throw Error("Scene category unavailable");
      if (body.action === "rename") database.prepare("UPDATE scene_categories SET name=? WHERE id=? AND user_id=?").run(body.name, body.categoryId, user.id);
      else {
        database.exec("BEGIN IMMEDIATE");
        try {
          for (const table of ["scene_images", "scene_prompts", "scene_loras", "scene_locations"]) database.prepare(`DELETE FROM ${table} WHERE ${table === "scene_images" ? "category_id" : "id"}=? AND user_id=?`).run(body.categoryId, user.id);
          database.prepare("DELETE FROM scene_categories WHERE id=? AND user_id=?").run(body.categoryId, user.id);
          database.exec("COMMIT");
        } catch (error) { database.exec("ROLLBACK"); throw error; }
      }
      return Response.json({ ok: true });
    }
    if (body.action === "save_prompt") {
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id })) throw Error("Scene category unavailable");
      db.insert("scene_prompts", { id: body.categoryId, user_id: user.id, prompt: body.prompt }, true);
      return Response.json({ ok: true });
    }
    if (body.action === "save_loras") {
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id })) throw Error("Scene category unavailable");
      const seen = new Set<string>();
      for (const lora of body.settings.loras) {
        if (!db.get("assets", { id: lora.asset_id, user_id: user.id, kind: "lora" })) throw Error("LoRA unavailable");
        const key = `${lora.stage}:${lora.asset_id}`;
        if (seen.has(key)) throw Error("The same LoRA cannot be added twice to one stage.");
        seen.add(key);
      }
      db.insert("scene_loras", { id: body.categoryId, user_id: user.id, settings: body.settings }, true);
      return Response.json({ ok: true });
    }
    if (body.action === "set_mature") {
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id })) throw Error("Scene category unavailable");
      database.prepare("UPDATE scene_categories SET mature=? WHERE id=? AND user_id=?").run(body.mature ? 1 : 0, body.categoryId, user.id);
      return Response.json({ ok: true });
    }
    if (body.action === "seed_samples") {
      const have = new Set(db.query("scene_categories", { user_id: user.id }).map((category: { name: string }) => category.name));
      let added = 0;
      for (const sample of sampleScenes) {
        if (have.has(sample.name)) continue;
        const id = randomUUID();
        db.insert("scene_categories", { id, user_id: user.id, name: sample.name, mature: sample.mature ? 1 : 0 });
        db.insert("scene_prompts", { id, user_id: user.id, prompt: sample.prompt }, true);
        added++;
      }
      return Response.json({ added });
    }
    if (body.action === "set_location") {
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id })) throw Error("Scene category unavailable");
      if (!body.locationId) database.prepare("DELETE FROM scene_locations WHERE id=? AND user_id=?").run(body.categoryId, user.id);
      else {
        if (!db.get("location_categories", { id: body.locationId, user_id: user.id })) throw Error("Location unavailable");
        db.insert("scene_locations", { id: body.categoryId, user_id: user.id, location_id: body.locationId }, true);
      }
      return Response.json({ ok: true });
    }
    if (body.action === "add_image") {
      if (db.get("media_trash", { user_id: user.id, asset_id: body.assetId })) throw Error("Restore this image from trash first.");
      if (!db.get("scene_categories", { id: body.categoryId, user_id: user.id }) || !db.get("assets", { id: body.assetId, user_id: user.id, kind: "image" })) throw Error("Scene or image unavailable");
      const existing = db.get("scene_images", { user_id: user.id, category_id: body.categoryId, asset_id: body.assetId });
      return Response.json({ image: existing || db.insert("scene_images", { id: randomUUID(), user_id: user.id, category_id: body.categoryId, asset_id: body.assetId }) });
    }
    const image = db.get("scene_images", { id: body.imageId, user_id: user.id });
    if (!image) throw Error("Scene image unavailable");
    db.remove("scene_images", image.id);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
