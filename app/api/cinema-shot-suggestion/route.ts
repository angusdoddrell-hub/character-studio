import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ sceneId: z.uuid(), overall: z.string().max(2000), direction: z.string().max(800), seconds: z.number().int().min(2).max(10), clothing: z.string().max(500) }).parse(await request.json());
    const scene = db.get("scene_categories", { id: body.sceneId, user_id: user.id });
    if (!scene) throw Error("Scene unavailable.");
    const scenePrompt = db.get("scene_prompts", { id: scene.id, user_id: user.id })?.prompt || "";
    const result = await deepseek("Write a concise, editable direction for one shot of a continuous video. Follow the overall direction, saved scene text and existing shot direction. Describe visible action in order and a natural expression, keeping it feasible within the duration. The saved scene prompt is automatically applied separately, so do not repeat it. Keep the outfit unless an explicit override is supplied. Use simple concrete language; avoid filler, invented dialogue, new locations and camera moves. You have only written descriptions; do not claim to see images.", null, Suggestion, { userId: user.id, purpose: "Cinema shot suggestion", editorInput: { overall_direction: body.overall, saved_scene_direction: scenePrompt, shot_direction: body.direction, seconds: body.seconds, outfit_override: body.clothing }, additionalInstruction: "Return only the shot direction in the suggestion field, no labels or explanation, at most 90 words." });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
