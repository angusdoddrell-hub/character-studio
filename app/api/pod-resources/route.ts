import { context, failure } from "@/lib/server";
import { podHeaders } from "@/worker/pod-client.mjs";

function memory(total?: number, free?: number) {
  if (!Number.isFinite(total) || !Number.isFinite(free) || total! <= 0) return null;
  return { used: Math.min(total!, Math.max(0, total! - free!)), total: total! };
}

export async function GET(request: Request) {
  try {
    await context(request);
  } catch (error) {
    return failure(error);
  }
  if (!process.env.COMFY_URL)
    return Response.json({ error: "Connect a RunPod in Settings to see resources." }, { status: 503 });
  try {
    const response = await fetch(new URL("/system_stats", process.env.COMFY_URL), {
      headers: podHeaders(),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error();
    const stats = await response.json();
    const gpu = stats.devices?.find((device: { type?: string }) => device.type !== "cpu");
    return Response.json({
      vram: memory(gpu?.vram_total, gpu?.vram_free),
      ram: memory(stats.system?.ram_total, stats.system?.ram_free),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Pod resource readings are unavailable. Check the pod connection in Settings." }, { status: 503 });
  }
}
