import { context, failure } from "@/lib/server";
import {
  appendUpload,
  uploadOffset,
  finishUpload,
} from "@/lib/local-media.mjs";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  try {
    const { user } = await context(request);
    return Response.json({
      offset: await uploadOffset((await params).id, user.id),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function PUT(request: Request, { params }: Context) {
  try {
    const { user } = await context(request),
      offset = Number(new URL(request.url).searchParams.get("offset"));
    if (!Number.isSafeInteger(offset) || offset < 0 || !request.body)
      throw new Error("Invalid upload offset/body");
    return Response.json({
      offset: await appendUpload(
        (await params).id,
        user.id,
        offset,
        request.body,
      ),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const { db, user } = await context(request);
    const info = await finishUpload((await params).id, user.id);
    const data = db.insert(
      "assets",
      {
        id: info.id,
        user_id: user.id,
        name: info.name,
        kind: info.kind,
        size: info.size,
        path: info.path,
        storage: "local",
      },
      true,
    );
    return Response.json(data);
  } catch (e) {
    return failure(e);
  }
}
