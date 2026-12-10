import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deepseek, Suggestion } from "@/worker/deepseek.mjs";
import { deepseekPromptText } from "@/worker/qwen.mjs";

const input = z.object({
  categoryId: z.uuid(),
  mode: z.enum(["image", "refine", "alternate"]),
  draft: z.string().max(4000).default(""),
  hint: z.string().max(500).default(""),
  image: z.string().max(500000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/).optional(),
});

// Modes: "image" writes a prompt from the scene picture, "refine" tightens the draft, "alternate" writes a differently-worded take.
export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = input.parse(await request.json());
    const scene = db.get("scene_categories", { id: body.categoryId, user_id: user.id });
    if (!scene) throw Error("Scene unavailable.");
    if (body.mode === "image" && !body.image) throw Error("Add an image to this scene first, or use Improve my draft.");
    const task = {
      image: "Write a new scene prompt from the attached scene image.",
      refine: "Improve the draft scene prompt: keep its meaning and every detail it states, fix vagueness, and follow the rules.",
      alternate: "Write a differently worded alternative to the draft scene prompt that keeps the same setting and pose, so two prompts for this scene can be compared.",
    }[body.mode];
    const result = await deepseek(deepseekPromptText(user.id, "scene_prompt"), body.mode === "image" ? body.image! : null, Suggestion, {
      userId: user.id,
      purpose: "Scene prompt writer",
      editorInput: { task, scene_name: scene.name, draft: body.draft, extra_guidance: body.hint },
      additionalInstruction: "Return only the scene prompt in the suggestion field, with no labels or explanation.",
    });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
