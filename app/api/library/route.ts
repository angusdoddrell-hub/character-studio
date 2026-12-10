import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { signMedia } from "@/lib/local-media.mjs";
import { libraryItems, filterLibrary } from "@/lib/library.mjs";

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const params = new URL(request.url).searchParams;
    const items = filterLibrary(libraryItems(database, user.id), {
      character: params.get("character") || "all", type: params.get("type") || "all",
      posted: params.get("posted") || "all", sort: params.get("sort") || "newest",
    });
    const limit = Math.min(100, Math.max(1, Number(params.get("limit")) || 48));
    const offset = Math.max(0, Number(params.get("offset")) || 0);
    const expires = Date.now() + 900000;
    return Response.json({
      total: items.length,
      characters: db.query("characters", { user_id: user.id }, { order: "created_at DESC" }).map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })),
      items: items.slice(offset, offset + limit).map((item: { asset_id: string }) => ({ ...item, url: `/api/media/${item.asset_id}?expires=${expires}&signature=${signMedia(item.asset_id, expires)}` })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
