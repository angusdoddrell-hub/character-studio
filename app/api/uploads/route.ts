import { z } from "zod";
import { context, failure } from "@/lib/server";
import { beginUpload } from "@/lib/local-media.mjs";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    const { user } = await context(request);
    const metadata = z
      .object({
        name: z.string().min(1).max(120),
        size: z.number().int().positive(),
        kind: z.enum(["image", "video", "lora"]),
      })
      .parse(await request.json());
    const upload = await beginUpload(user.id, metadata);
    return Response.json({ id: upload.id });
  } catch (e) {
    return failure(e);
  }
}
