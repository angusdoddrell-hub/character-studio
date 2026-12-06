import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";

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
    const instruction = scope === "cinema" ? `Turn the draft into a concise overall direction for a sequence of shots. Preserve the user's intent and explicit requests. Describe only useful shared action, mood and character continuity; the individual scene prompts and action details will be provided separately. Let the reference images establish appearance and clothing unless the user requests a change. You receive saved character details, not images; never claim to see an image. Do not invent locations, outfits, dialogue, props or a sequence of specific actions. Use natural direct language, not production instructions or filler. Return the editable overall direction in the suggestion field, preferably 30–80 words.` : `Turn the draft into a practical direction for one continuous shot. Preserve its intent and explicit changes. You receive saved character details and scene text, not images: never claim to see an image. The generation model separately receives character and scene references. Let those references establish identity, setting, starting pose and framing wherever the draft leaves them open.

Return up to three short lines using exactly these labels:
Opening frame: Describe only useful visible starting details, such as framing, placement, facing and hand or object positions needed for the action. Mention clothing or lighting only when specified in the supplied text or necessary for the request.
Action: Describe what moves, in what order and where it settles. Make it feasible for the supplied duration; for two seconds use one clear movement and a finishing pose. Keep the camera steady unless movement is requested. Preserve requested dialogue or sound; otherwise leave audio unspecified.
Keep consistent: Include up to four specific, visible distinguishing details supported by the supplied character information and relevant to the framing, such as glasses shape, hair part and length, accessories, or a key garment. Omit this line if nothing specific is known.

Every detail should affect what is drawn, how it moves or what stays consistent. Avoid biographies, generic quality adjectives and filler. Do not invent locations, outfits, props, facial features, camera movements or extra actions. If the draft is empty, keep the direction open and avoid inventing an action. Aim for 50–110 words, or fewer for a simple shot.`;
    const result = await deepseek(instruction, null, Suggestion, {
      userId: user.id, purpose: "Character appearance suggestion", editorInput: { draft, duration_seconds: seconds, scene_direction: scene, character: appearance },
      additionalInstruction: "Return only the editable shot direction in the suggestion field. Do not include explanations.",
    });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
