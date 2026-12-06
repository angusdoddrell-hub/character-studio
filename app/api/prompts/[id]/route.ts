import { z } from "zod";
import { context, failure } from "@/lib/server";

const editSchema = z.object({
  edited_system_prompt: z.string().max(30000).nullable(),
  edited_user_prompt: z.string().min(1).max(50000).nullable(),
});

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, user } = await context(request);
    const id = (await params).id;
    const prompt = db.get("ai_prompts", { id, user_id: user.id });
    if (!prompt)
      return Response.json({ error: "Prompt not found" }, { status: 404 });
    const edit = editSchema.parse(await request.json());
    db.update("ai_prompts", id, {
      ...edit,
      edited_at: new Date().toISOString(),
    });
    return Response.json({
      prompt: db.get("ai_prompts", { id, user_id: user.id }),
    });
  } catch (error) {
    return failure(error);
  }
}
