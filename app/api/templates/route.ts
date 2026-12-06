import { randomUUID } from "node:crypto";
import { z } from "zod";
import { context, failure } from "@/lib/server";
import { renderSettings } from "@/lib/job-schema";

const schema = z.object({
  name: z.string().trim().min(1).max(120),
  settings: renderSettings.extend({
    character_id: z.uuid().optional(),
    description: z.string().trim().max(100).optional(),
  }),
});

export async function GET(request: Request) {
  try {
    const { db, user } = await context(request);
    return Response.json({
      templates: db.query(
        "render_templates",
        { user_id: user.id },
        { order: "created_at DESC" },
      ),
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const body = schema.parse(await request.json());
    const template = db.insert("render_templates", {
      id: randomUUID(),
      user_id: user.id,
      name: body.name,
      settings: body.settings,
    });
    return Response.json({ template }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
