import { context, failure } from "@/lib/server";
import { podHeaders } from "@/worker/pod-client.mjs";

const endpoints = new Set(["downloads", "downloads/cancel", "downloads/qwen", "packs", "scan", "llm-models"]);
type RouteContext = { params: Promise<{ path: string[] }> };

async function forward(request: Request, route: RouteContext) {
  try {
    await context(request);
    const { path } = await route.params;
    const endpoint = path.join("/");
    if (!endpoints.has(endpoint)) return Response.json({ error: "Unknown model operation" }, { status: 404 });
    if (!process.env.COMFY_URL) throw Error("Configure the RunPod connection in Settings.");
    const base = new URL(process.env.COMFY_URL);
    const url = new URL(`/yi/api/${endpoint}`, base);
    url.search = new URL(request.url).search;
    const response = await fetch(url, {
      method: request.method,
      headers: { ...podHeaders(), ...(request.method === "POST" ? { "Content-Type": "application/json" } : {}) },
      ...(request.method === "POST" ? { body: await request.text() } : {}),
      signal: AbortSignal.timeout(30000),
      cache: "no-store",
    });
    return new Response(await response.text(), { status: response.status, headers: { "Content-Type": response.headers.get("content-type") || "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export const GET = forward;
export const POST = forward;
