import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { deepseekPromptText } from "@/worker/qwen.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ brief: z.string().max(2000), audio: z.string().max(800), sceneId: z.uuid().optional() }).parse(await request.json());
    if (body.sceneId && !db.get("scene_categories", { id: body.sceneId, user_id: user.id })) throw Error("Scene unavailable.");
    const scene = body.sceneId ? db.get("scene_prompts", { id: body.sceneId, user_id: user.id })?.prompt || "" : "";
    const result = await deepseek(deepseekPromptText(user.id, "audio"), null, Suggestion, { userId: user.id, purpose: "Audio direction suggestion", editorInput: { shot: body.brief, scene_direction: scene, existing_audio_direction: body.audio }, additionalInstruction: "Return only the editable soundscape in the suggestion field, at most 100 words." });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
