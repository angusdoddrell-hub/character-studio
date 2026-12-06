import { context, failure } from "@/lib/server";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, user } = await context(request);
    const id = (await params).id;
    const template = db.get("render_templates", {
      id,
      user_id: user.id,
    });
    if (!template)
      return Response.json({ error: "Template not found" }, { status: 404 });
    db.remove("render_templates", id);
    return Response.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
