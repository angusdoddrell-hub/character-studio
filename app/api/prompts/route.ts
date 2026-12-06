import { context, failure } from "@/lib/server";

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    const prompts = db.query(
      "ai_prompts",
      { user_id: user.id },
      { order: "created_at DESC" },
    );
    return Response.json({ prompts });
  } catch (error) {
    return failure(error);
  }
}
