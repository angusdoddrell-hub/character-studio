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

// Modes: "image" writes a prompt from the location picture, "refine" tightens the draft, "alternate" writes a differently-worded take.
export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = input.parse(await request.json());
    const place = db.get("location_categories", { id: body.categoryId, user_id: user.id });
    if (!place) throw Error("Location unavailable.");
    if (body.mode === "image" && !body.image) throw Error("Add an image to this location first, or use Improve my draft.");
    const task = {
      image: "Write a new location description from the attached location image.",
      refine: "Improve the draft location description: keep its meaning and every detail it states, fix vagueness, and follow the rules.",
      alternate: "Write a differently worded alternative to the draft location description that keeps the same setting and pose, so two prompts for this location can be compared.",
    }[body.mode];
    const result = await deepseek(deepseekPromptText(user.id, "location_prompt"), body.mode === "image" ? body.image! : null, Suggestion, {
      userId: user.id,
      purpose: "Location description writer",
      editorInput: { task, location_name: place.name, draft: body.draft, extra_guidance: body.hint },
      additionalInstruction: "Return only the location description in the suggestion field, with no labels or explanation.",
    });
    return Response.json(result);
  } catch (error) { return failure(error); }
}
