import { z } from "zod";
import { context, failure } from "@/lib/server";
import { db as database } from "@/lib/local-db.mjs";
import { emptyStudioLoras } from "@/lib/studio-loras.mjs";

const settingsSchema = z.object({
  loras: z.array(z.object({ asset_id: z.uuid(), stage: z.enum(["still", "video"]), weight: z.number().min(-2).max(2), bypassed: z.boolean().default(false) })).max(8),
  still_bypassed: z.boolean(), video_bypassed: z.boolean(),
});

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    return Response.json({ settings: db.get("studio_loras", { id: user.id })?.settings ?? emptyStudioLoras }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    const { db, user } = await context(request);
    const settings = settingsSchema.parse((await request.json()).settings);
    const seen = new Set<string>();
    for (const lora of settings.loras) {
      if (!db.get("assets", { id: lora.asset_id, user_id: user.id, kind: "lora" })) throw Error("LoRA unavailable.");
      const key = `${lora.stage}:${lora.asset_id}`;
      if (seen.has(key)) throw Error("The same LoRA cannot be added twice to one stage.");
      seen.add(key);
    }
    database.prepare("INSERT INTO studio_loras(id,user_id,settings) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings").run(user.id, user.id, JSON.stringify(settings));
    return Response.json({ settings });
  } catch (error) { return failure(error); }
}
