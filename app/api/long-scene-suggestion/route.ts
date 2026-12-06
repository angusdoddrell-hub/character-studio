import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ brief: z.string().max(2000), count: z.number().int().min(2).max(6), seconds: z.number().int().min(2).max(10), sceneId: z.uuid().optional() }).parse(await request.json());
    if (body.sceneId && !db.get("scene_categories", { id: body.sceneId, user_id: user.id })) throw Error("Scene unavailable.");
    const scene = body.sceneId ? db.get("scene_prompts", { id: body.sceneId, user_id: user.id })?.prompt || "" : "";
    const result = await deepseek("Plan one continuous sequence as short, observable actions, one per segment. Preserve the user's direction and any explicit requests. Each segment begins from the previous segment's final frame; continue naturally rather than restarting the action. Keep the same character, outfit, scene and lighting unless explicitly changed. Use subtle variation; avoid invented locations, props, dialogue, quality terms or unnecessary camera movement. Do not claim to see reference images. Return exactly one numbered line per segment in the suggestion field: '1. action', '2. action', etc. No other text.", null, Suggestion, { userId: user.id, purpose: "Long scene directions", editorInput: { direction: body.brief, scene_direction: scene, segments: body.count, seconds_per_segment: body.seconds }, additionalInstruction: `Return exactly ${body.count} numbered lines, each at most 60 words, in the suggestion string.` });
    const lines = result.suggestion.split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean);
    const directions = lines.map((line: string, index: number) => line.replace(new RegExp(`^${index + 1}[.)]\\s*`), "").trim());
    if (lines.length !== body.count || lines.some((line: string, index: number) => !new RegExp(`^${index + 1}[.)]\\s+`).test(line)) || directions.some((line: string) => !line || line.length > 500)) throw Error("DeepSeek returned an unexpected plan. Try again or enter the segment directions yourself.");
    return Response.json({ directions });
  } catch (error) { return failure(error); }
}
