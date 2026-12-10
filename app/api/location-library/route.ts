import { randomUUID } from "node:crypto";
import { z } from "zod";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("rename"), categoryId: z.uuid(), name: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("delete"), categoryId: z.uuid() }),
  z.object({ action: z.literal("save_prompt"), categoryId: z.uuid(), prompt: z.string().trim().max(4000) }),
  z.object({ action: z.literal("add_image"), categoryId: z.uuid(), assetId: z.uuid() }),
  z.object({ action: z.literal("remove_image"), imageId: z.uuid() }),
]);

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    return Response.json({
      categories: db.query("location_categories", { user_id: user.id }, { order: "created_at DESC" }).map((category: { id: string }) => ({ ...category, prompt: db.get("location_prompts", { id: category.id, user_id: user.id })?.prompt || "" })),
      images: db.query("location_images", { user_id: user.id }, { order: "created_at DESC" }).map((item) => ({ ...item, trashed: Boolean(db.get("media_trash", { user_id: user.id, asset_id: item.asset_id })) })),
    });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = requestSchema.parse(await request.json());
    if (body.action === "create") {
      return Response.json({ category: db.insert("location_categories", { id: randomUUID(), user_id: user.id, name: body.name }) }, { status: 201 });
    }
    if (body.action === "rename" || body.action === "delete") {
      if (!db.get("location_categories", { id: body.categoryId, user_id: user.id })) throw Error("Location unavailable");
      if (body.action === "rename") database.prepare("UPDATE location_categories SET name=? WHERE id=? AND user_id=?").run(body.name, body.categoryId, user.id);
      else {
        database.exec("BEGIN IMMEDIATE");
        try {
          for (const table of ["location_images", "location_prompts"]) database.prepare(`DELETE FROM ${table} WHERE ${table === "location_images" ? "category_id" : "id"}=? AND user_id=?`).run(body.categoryId, user.id);
          database.prepare("DELETE FROM scene_locations WHERE location_id=? AND user_id=?").run(body.categoryId, user.id);
          database.prepare("DELETE FROM location_categories WHERE id=? AND user_id=?").run(body.categoryId, user.id);
          database.exec("COMMIT");
        } catch (error) { database.exec("ROLLBACK"); throw error; }
      }
      return Response.json({ ok: true });
    }
    if (body.action === "save_prompt") {
      if (!db.get("location_categories", { id: body.categoryId, user_id: user.id })) throw Error("Location unavailable");
      db.insert("location_prompts", { id: body.categoryId, user_id: user.id, prompt: body.prompt }, true);
      return Response.json({ ok: true });
    }
    if (body.action === "add_image") {
      if (db.get("media_trash", { user_id: user.id, asset_id: body.assetId })) throw Error("Restore this image from trash first.");
      if (!db.get("location_categories", { id: body.categoryId, user_id: user.id }) || !db.get("assets", { id: body.assetId, user_id: user.id, kind: "image" })) throw Error("Location or image unavailable");
      const existing = db.get("location_images", { user_id: user.id, category_id: body.categoryId, asset_id: body.assetId });
      return Response.json({ image: existing || db.insert("location_images", { id: randomUUID(), user_id: user.id, category_id: body.categoryId, asset_id: body.assetId }) });
    }
    const image = db.get("location_images", { id: body.imageId, user_id: user.id });
    if (!image) throw Error("Location image unavailable");
    db.remove("location_images", image.id);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
