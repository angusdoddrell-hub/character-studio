import { z } from "zod";
import { context, failure } from "@/lib/server";
import { deleteCharacter } from "@/lib/local-db.mjs";
const changes = z
  .object({
    name: z.string().trim().min(1).max(100),
    username: z
      .string()
      .trim()
      .max(30)
      .regex(/^[a-zA-Z0-9_]*$/),
    bio: z.string().trim().max(2000),
    physical_description: z.string().trim().max(1200),
    hair_color: z.string().trim().max(120),
    eye_color: z.string().trim().max(120),
    preserve_details: z.string().trim().max(500),
    clothing: z.string().trim().max(800),
    distinctive_features: z.string().trim().max(500),
    visual_prompt: z.string().trim().max(3000),
  })
  .partial();

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await context(request);
    const result = deleteCharacter(user.id, (await params).id);
    if (result === "missing") return Response.json({ error: "Character not found." }, { status: 404 });
    if (result === "busy") return Response.json({ error: "This character has an active job. Wait for it to finish or remove the queued job first." }, { status: 409 });
    return Response.json({ deleted: true });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, user } = await context(request),
      id = (await params).id,
      c = db.get("characters", { id, user_id: user.id });
    if (!c) throw Error("Character not found");
    const values = changes.parse(await request.json()) as z.infer<
      typeof changes
    > & {
      appearance?: string;
    };
    if (Object.keys(values).length === 0)
      throw Error("No profile changes provided");
    if (
      "physical_description" in values ||
      "hair_color" in values ||
      "eye_color" in values ||
      "clothing" in values ||
      "distinctive_features" in values
    ) {
      const next = { ...c, ...values };
      values.appearance = [
        next.physical_description,
        next.hair_color && `Hair: ${next.hair_color}`,
        next.eye_color && `Eyes: ${next.eye_color}`,
        next.clothing && `Clothing: ${next.clothing}`,
        next.distinctive_features &&
          `Distinctive features: ${next.distinctive_features}`,
      ]
        .filter(Boolean)
        .join(". ");
    }
    return Response.json(db.update("characters", id, values));
  } catch (e) {
    return failure(e);
  }
}
