import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { deepseekPromptText } from "@/worker/qwen.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ sceneId: z.uuid().optional(), current: z.string().max(2000).default("") }).parse(await request.json());
    if (body.sceneId && !db.get("scene_categories", { id: body.sceneId, user_id: user.id })) throw Error("Scene unavailable.");
    const scene = body.sceneId ? db.get("scene_prompts", { id: body.sceneId, user_id: user.id })?.prompt || "" : "";
    const result = await deepseek(deepseekPromptText(user.id, "swap_variation"), null, Suggestion, {
      userId: user.id,
      purpose: "Swap variation writer",
      editorInput: { scene_direction: scene, current_direction: body.current },
      additionalInstruction: "Return only the short change in the suggestion field, at most 20 words.",
    });
    return Response.json({ suggestion: result.suggestion.replace(/^["'\s]+|["'.\s]+$/g, "").slice(0, 200) });
  } catch (error) { return failure(error); }
}
