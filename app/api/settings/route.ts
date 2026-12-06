import { context, failure } from "@/lib/server";
import { get } from "@/lib/local-db.mjs";
import { readSettings, saveSettings, settings } from "@/lib/env-settings.mjs";
async function allowed(request: Request) {
  if (process.env.STUDIO_PASSWORD) {
    await context(request);
    return;
  }
  if (get("users", {})) throw Error("Unauthorized");
}
export async function GET(request: Request) {
  try {
    await allowed(request);
    return Response.json(
      { settings: await readSettings(), schema: settings },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(e);
  }
}
export async function PUT(request: Request) {
  try {
    await allowed(request);
    const body = await request.json();
    return Response.json(
      { settings: await saveSettings(body.settings) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return failure(e);
  }
}
