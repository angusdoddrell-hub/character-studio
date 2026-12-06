import { context, failure } from "@/lib/server";
import { mkdir, access } from "node:fs/promises";
import { constants } from "node:fs";
import { mediaRoot } from "@/lib/local-media.mjs";
export async function GET(request: Request) {
  try {
    const { db } = await context(request),
      checks = [];
    let disk = true;
    try {
      await mkdir(mediaRoot(), { recursive: true });
      await access(mediaRoot(), constants.W_OK);
    } catch {
      disk = false;
    }
    checks.push(
      {
        name: "Local database",
        ok: true,
        detail: "SQLite database is available on this server.",
      },
      {
        name: "Server media storage",
        ok: disk,
        detail: disk
          ? "Uploads and LoRAs stay on this server."
          : "Media directory is not writable.",
      },
    );
    const workers = db.query("worker_status", {}, { order: "last_seen DESC" }),
      alive = workers.filter(
        (w: any) => Date.now() - Date.parse(w.last_seen) < 90000,
      ),
      cpu = alive.some((w: any) => ["cpu", "all"].includes(w.role)),
      gpu = alive.filter((w: any) => ["gpu", "all"].includes(w.role));
    const engines = [...new Set(gpu.flatMap((w) => w.engines || []))];
    const installed = engines.includes("h3");
    const podMessages = alive.flatMap((w) => w.engines || []).filter(
      (name) => typeof name === "string" && name.startsWith("Pod connected"),
    );
    checks.push(
      {
        name: "CPU worker",
        ok: cpu,
        detail: cpu
          ? "Online. Profiles and imports can run."
          : "Offline. Start the local coordinator.",
      },
      {
        name: "GPU worker",
        ok: installed,
        detail:
          [
            installed ? "Ready to render H3." : "",
            ...podMessages,
          ]
            .filter(Boolean)
            .join(" ") ||
          (cpu
            ? "Waiting for a render-ready pod. Check its address and model installation."
            : "No GPU worker is reporting."),
      },
    );
    return Response.json({ checks });
  } catch (e) {
    return failure(e);
  }
}
