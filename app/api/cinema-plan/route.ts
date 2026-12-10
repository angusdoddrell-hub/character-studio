import { z } from "zod";
import { context, failure } from "@/lib/server";
import { requestFilmPlan } from "@/worker/film-planner.mjs";
import { planInput } from "@/lib/film-plan.mjs";
import { ensureSceneCards } from "@/worker/scene-cards.mjs";
import { db as database } from "@/lib/local-db.mjs";

const shot = z.object({ sceneId: z.string().max(64).default(""), location: z.string().max(500).default(""), clothing: z.string().max(500).default(""), makeup: z.string().max(300).default(""), locationId: z.string().max(64).default(""), direction: z.string().max(800).default(""), sound: z.string().max(400).default(""), seconds: z.number().int().min(2).max(15).default(10) });
const body = z.object({
  characterId: z.uuid(),
  idea: z.string().trim().min(3).max(1500),
  filmLocationId: z.string().max(64).optional(),
  targetSeconds: z.number().int().min(10).max(180).optional(),
  mode: z.enum(["plan", "revise", "shot"]).default("plan"),
  current: z.array(shot).max(12).optional(),
  index: z.number().int().min(0).max(11).optional(),
  note: z.string().trim().max(600).optional(),
});

export async function POST(request: Request) {
  try {
    const { db, user } = await context(request);
    const input = body.parse(await request.json());
    const character = db.get("characters", { id: input.characterId, user_id: user.id });
    if (!character) throw Error("Character unavailable.");
    const scenes = db.query("scene_categories", { user_id: user.id }, { order: "created_at ASC" })
      .filter((scene: { id: string }) => db.query("scene_images", { user_id: user.id, category_id: scene.id }).length)
      .map((scene: { id: string; name: string }) => ({ id: scene.id, name: scene.name, prompt: db.get("scene_prompts", { id: scene.id, user_id: user.id })?.prompt || "" }));
    const locations = db.query("location_categories", { user_id: user.id }, { order: "created_at ASC" })
      .filter((place: { id: string }) => db.query("location_images", { user_id: user.id, category_id: place.id }).length)
      .map((place: { id: string; name: string }) => ({ id: place.id, name: place.name, prompt: db.get("location_prompts", { id: place.id, user_id: user.id })?.prompt || "" }));
    const filmLocation = input.filmLocationId ? locations.find((place: { id: string }) => place.id === input.filmLocationId) : undefined;
    if (input.filmLocationId && !filmLocation) throw Error("The chosen location is unavailable or has no photos.");
    const cards = await ensureSceneCards({ userId: user.id, scenes, database });
    const sceneIds = new Set<string>(scenes.map((scene: { id: string }) => scene.id));
    if (input.mode !== "plan" && !input.current?.length) throw Error("There is no plan to change yet.");
    if (input.mode === "shot" && (input.index === undefined || input.index >= (input.current?.length || 0))) throw Error("Choose a shot to rewrite.");
    const named = (input.current || []).map((item) => ({ ...item, scene: scenes.find((scene: { id: string }) => scene.id === item.sceneId)?.name || "custom" }));
    const planned = planInput({ idea: input.idea, character, scenes, cards, locations: locations as never[], filmLocation: filmLocation as never, targetSeconds: input.targetSeconds, current: input.mode === "plan" ? undefined : named, note: input.note, index: input.mode === "shot" ? input.index : undefined });
    const result = await requestFilmPlan({ userId: user.id, input: planned, sceneIds, locationIds: new Set<string>(locations.map((place: { id: string }) => place.id)), single: input.mode === "shot", targetSeconds: input.mode === "plan" ? input.targetSeconds : undefined });
    // A film-wide location is applied by the storyboard, so planned shots do not carry their own.
    if (filmLocation) { if (input.mode === "shot") (result as { locationId: string }).locationId = ""; else for (const item of (result as { shots: { locationId: string }[] }).shots) item.locationId = ""; }
    return Response.json(input.mode === "shot" ? { shot: result } : result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
