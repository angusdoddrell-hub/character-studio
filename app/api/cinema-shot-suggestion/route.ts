import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { deepseekPromptText } from "@/worker/qwen.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ sceneId: z.uuid(), overall: z.string().max(2000), direction: z.string().max(800), seconds: z.number().int().min(2).max(10), clothing: z.string().max(500) }).parse(await request.json());
    const scene = db.get("scene_categories", { id: body.sceneId, user_id: user.id });
    if (!scene) throw Error("Scene unavailable.");
    const scenePrompt = db.get("scene_prompts", { id: scene.id, user_id: user.id })?.prompt || "";
    const result = await deepseek(deepseekPromptText(user.id, "cinema_shot"), null, Suggestion, { userId: user.id, purpose: "Cinema shot suggestion", editorInput: { overall_direction: body.overall, saved_scene_direction: scenePrompt, shot_direction: body.direction, seconds: body.seconds, outfit_override: body.clothing }, additionalInstruction: "Return only the shot direction in the suggestion field, no labels or explanation, at most 90 words." });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
