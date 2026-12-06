import { context, failure } from "@/lib/server";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, user } = await context(request);
    const { id } = await params;
    if (!db.deleteQueuedJob(user.id, id))
      return Response.json(
        { error: "This job is no longer waiting in the queue." },
        { status: 409 },
      );
    return Response.json({ ok: true });
  } catch (error) {
    return failure(error);
  }
}
