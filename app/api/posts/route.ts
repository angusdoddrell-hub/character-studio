import { z } from "zod";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { signMedia } from "@/lib/local-media.mjs";
import { postedItems, setPosted } from "@/lib/library.mjs";

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const characterId = z.uuid().parse(new URL(request.url).searchParams.get("character_id"));
    if (!db.get("characters", { id: characterId, user_id: user.id })) throw Error("Character unavailable.");
    const expires = Date.now() + 900000;
    return Response.json({ posts: postedItems(database, user.id, characterId).map((item: { asset_id: string }) => ({ ...item, url: `/api/media/${item.asset_id}?expires=${expires}&signature=${signMedia(item.asset_id, expires)}` })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const { user } = await context(request);
    const body = z.object({ character_id: z.uuid(), asset_id: z.uuid(), posted: z.boolean() }).parse(await request.json());
    setPosted(database, user.id, body.character_id, body.asset_id, body.posted);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
