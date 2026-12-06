import { context, failure } from "@/lib/server";
export async function GET(request: Request) {
  try {
    const { user } = await context(request);
    return Response.json({ user: { id: user.id, email: user.email } });
  } catch (e) {
    return failure(e);
  }
}
