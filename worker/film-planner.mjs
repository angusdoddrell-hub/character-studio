import { deepseekPromptText } from "./qwen.mjs";
import { normalizePlan, normalizeSingle } from "../lib/film-plan.mjs";

const SHOT_SHAPE = { source: "scene or custom", scene_id: "id from saved_scenes, or empty for custom", location_id: "id from saved_locations if this beat happens in one, else empty", location: "custom shots, or a shot in a saved location: the place and what is visible", time_of_day: "sunrise", weather: "overcast", camera: "only for custom shots with no saved scene (empty for saved-scene shots, the scene image already fixes the camera): front-camera selfie", outfit: "complete outfit", makeup: "short makeup phrase or empty", action: "observable action in order", sound: "ambience and non-verbal sounds", seconds: 10, why: "one short sentence" };
const PLAN_SHAPE = { title: "Short title", synopsis: "The expanded story, a short paragraph or two", shots: [SHOT_SHAPE] };

// Asks DeepSeek for a whole plan, or one rewritten shot. Plans are long structured output, so sampling stays at DeepSeek's default 1.0: 1.3 made the tail of long plans incoherent.
async function ask(userId, input, single, problem) {
  if (!process.env.DEEPSEEK_API_KEY) throw Error("DEEPSEEK_API_KEY is missing from the environment.");
  const shape = single ? { shot: SHOT_SHAPE } : PLAN_SHAPE;
  const system = [
    deepseekPromptText(userId, "film_planner"),
    "Style the footage like this:\n" + deepseekPromptText(userId, "film_style"),
    "Output json in exactly this shape (keys and value types): " + JSON.stringify(shape),
  ].join("\n\n");
  const change = input.change_requested ? `

CHANGE REQUEST (apply it visibly and completely; ${single ? `rewrite only shot ${input.rewrite_only_shot_number}, and if the request conflicts with its saved scene (a different place, time or weather), switch it to source custom with a fitting location` : "keep the parts it does not touch"}): ${input.change_requested}` : "";
  const user = JSON.stringify(input) + change + (problem ? `\n\nYour previous answer was rejected: ${problem}. Reply again with corrected json.` : "");
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(150000),
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
      thinking: { type: "disabled" },
      temperature: 1.0,
      max_tokens: single ? 1500 : 7000,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
  });
  if (!response.ok) throw Error(`DeepSeek returned HTTP ${response.status}; check the API key and quota.`);
  const result = await response.json();
  const choice = result.choices?.[0];
  if (choice?.finish_reason === "length") throw Error("The plan was cut off. Try fewer shots or a shorter idea.");
  const content = choice?.message?.content;
  if (!content?.trim()) throw Error("DeepSeek returned an empty answer.");
  return JSON.parse(content);
}

// Retries once, telling the model what was wrong, because a single bad shot should not waste the whole call.
// A plan that misses its length target by more than a quarter is sent back once; the closer attempt wins.
export async function requestFilmPlan({ userId, input, sceneIds, locationIds = new Set(), single = false, targetSeconds }) {
  let problem = "";
  let best = null;
  const miss = (plan) => Math.abs(plan.shots.reduce((sum, shot) => sum + shot.seconds, 0) - targetSeconds);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await ask(userId, input, single, problem);
      if (single) return normalizeSingle(raw, sceneIds, locationIds);
      const plan = normalizePlan(raw, sceneIds, locationIds);
      if (!targetSeconds) return plan;
      if (!best || miss(plan) < miss(best)) best = plan;
      const total = plan.shots.reduce((sum, shot) => sum + shot.seconds, 0);
      if (miss(plan) <= targetSeconds * 0.25) return plan;
      problem = `the plan totals ${total} seconds but the target is ${targetSeconds}; ${total < targetSeconds ? "add shots or lengthen them" : "remove shots or shorten them"} (at most 12 shots of 15 seconds)`;
    } catch (error) {
      problem = error instanceof Error ? error.message : "invalid json";
      if (/API_KEY|HTTP 4\d\d|cut off/.test(problem)) throw error;
    }
  }
  if (best) return best;
  throw Error(`The planner could not produce a usable plan (${problem}). Try again or simplify the idea.`);
}
