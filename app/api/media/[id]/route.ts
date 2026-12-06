import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { mediaPath, verifyMedia, byteRange } from "@/lib/local-media.mjs";
import { get } from "@/lib/local-db.mjs";
export const runtime = "nodejs";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params,
      q = new URL(request.url).searchParams;
    if (!verifyMedia(id, q.get("expires"), q.get("signature")))
      return new Response("Expired", { status: 403 });
    const asset = get("assets", { id });
    if (!asset) return new Response("Not found", { status: 404 });
    const file = mediaPath(asset.path),
      size = (await stat(file)).size;
    let range;
    try {
      range = byteRange(request.headers.get("range"), size);
    } catch {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      });
    }
    const ext = asset.path.split(".").pop(),
      types: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        mp4: "video/mp4",
        webm: "video/webm",
        mov: "video/quicktime",
      };
    const headers: Record<string, string> = {
      "Content-Type": types[ext!] || "application/octet-stream",
      "Content-Length": String(range.end - range.start + 1),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    };
    if (range.status === 206)
      headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
    if (q.has("download"))
      headers["Content-Disposition"] =
        `attachment; filename*=UTF-8''${encodeURIComponent(asset.name)}`;
    return new Response(
      Readable.toWeb(
        createReadStream(file, { start: range.start, end: range.end }),
      ) as ReadableStream,
      { status: range.status, headers },
    );
  } catch {
    return new Response("Media unavailable", { status: 404 });
  }
}
