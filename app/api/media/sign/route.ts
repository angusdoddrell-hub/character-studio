import { context, failure } from "@/lib/server";
import { signMedia } from "@/lib/local-media.mjs";
import { z } from "zod";
export async function POST(request: Request) {
  try {
    const { db, user } = await context(request),
      { ids, download } = z
        .object({
          ids: z
            .array(
              z.union([
                z.uuid(),
                z
                  .string()
                  .startsWith("render-")
                  .refine(
                    (value) => z.uuid().safeParse(value.slice(7)).success,
                  ),
              ]),
            )
            .max(1000),
          download: z.boolean().default(false),
        })
        .parse(await request.json()),
      expires = Date.now() + (download ? 60000 : 900000),
      allowed = new Set(
        db.query("assets", { user_id: user.id }).map((a: any) => a.id),
      );
    return Response.json(
      ids
        .filter((id) => allowed.has(id))
        .map((id) => ({
          id,
          url: `/api/media/${id}?expires=${expires}&signature=${signMedia(id, expires)}${download ? "&download=1" : ""}`,
        })),
    );
  } catch (e) {
    return failure(e);
  }
}
