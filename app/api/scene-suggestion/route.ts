import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { deepseekPromptText } from "@/worker/qwen.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const { characterId, sceneId, draft, seconds, scope } = z.object({ characterId: z.uuid(), sceneId: z.uuid().optional(), draft: z.string().max(2000).default(""), seconds: z.number().int().min(2).max(10).default(5), scope: z.enum(["shot", "cinema"]).default("shot") }).parse(await request.json());
    const character = db.get("characters", { id: characterId, user_id: user.id });
    if (!character) throw Error("Character unavailable.");
    const appearance = {
      physical_description: character.physical_description,
      hair_color: character.hair_color, eye_color: character.eye_color,
      distinctive_features: character.distinctive_features, clothing: character.clothing,
      details_to_preserve: character.preserve_details,
    };
    if (sceneId && !db.get("scene_categories", { id: sceneId, user_id: user.id })) throw Error("Scene unavailable.");
    const scene = sceneId ? db.get("scene_prompts", { id: sceneId, user_id: user.id })?.prompt || "" : "";
    const instruction = deepseekPromptText(user.id, scope === "cinema" ? "cinema_overall" : "shot");
    const result = await deepseek(instruction, null, Suggestion, {
      userId: user.id, purpose: "Character appearance suggestion", editorInput: { draft, duration_seconds: seconds, scene_direction: scene, character: appearance },
      additionalInstruction: "Return only the editable shot direction in the suggestion field. Do not include explanations.",
    });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
