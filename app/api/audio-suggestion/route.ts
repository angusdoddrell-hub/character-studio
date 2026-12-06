import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = z.object({ brief: z.string().max(2000), audio: z.string().max(800), sceneId: z.uuid().optional() }).parse(await request.json());
    if (body.sceneId && !db.get("scene_categories", { id: body.sceneId, user_id: user.id })) throw Error("Scene unavailable.");
    const scene = body.sceneId ? db.get("scene_prompts", { id: body.sceneId, user_id: user.id })?.prompt || "" : "";
    const result = await deepseek("Write a concise, natural soundscape for the supplied shot and its existing sound direction. Use one to three short sentences about ambience, plausible movement sounds and non-verbal reactions grounded in the supplied text. Synchronize sounds to the described action and keep volume, acoustic space and perspective realistic. Preserve explicit sound requests and requested silence. Do not invent dialogue, a music score, props, events or a setting; when details are unknown keep them general. Do not describe visuals or claim to see an image.", null, Suggestion, { userId: user.id, purpose: "Audio direction suggestion", editorInput: { shot: body.brief, scene_direction: scene, existing_audio_direction: body.audio }, additionalInstruction: "Return only the editable soundscape in the suggestion field, at most 100 words." });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
