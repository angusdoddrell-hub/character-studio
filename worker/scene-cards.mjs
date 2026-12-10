import { readFile } from "node:fs/promises";
import { mediaPath } from "../lib/local-media.mjs";
import { deepseekPromptText } from "./qwen.mjs";

const MAX_BYTES = 12 * 1024 * 1024;

function mimeOf(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return "";
}
const clean = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

// Asks DeepSeek (which accepts images) what a saved scene image actually shows, so the planner can match scenes to story beats.
async function describe(userId, scene, file) {
  const bytes = await readFile(file);
  const mime = mimeOf(bytes);
  if (!mime || bytes.length > MAX_BYTES) throw Error("Unsupported or oversized scene image.");
  const response = await fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(90000),
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL || "deepseek-flash",
      thinking: { type: "disabled" },
      temperature: 1.0,
      max_tokens: 500,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: deepseekPromptText(userId, "scene_card") + " Output json in this shape: " + JSON.stringify({ description: "one sentence", time_of_day: "morning", setting: "indoor", person: "what the person is doing" }) },
        { role: "user", content: [
          { type: "text", text: `Scene name: ${scene.name}. Saved note: ${String(scene.prompt || "").slice(0, 300) || "none"}. Describe the image as json.` },
          { type: "image_url", image_url: { url: `data:${mime};base64,${bytes.toString("base64")}` } },
        ] },
      ],
    }),
  });
  if (!response.ok) throw Error(`DeepSeek returned HTTP ${response.status}.`);
  const result = await response.json();
  const raw = JSON.parse(result.choices?.[0]?.message?.content || "{}");
  const card = { description: clean(raw.description, 300), time_of_day: clean(raw.time_of_day, 30), setting: clean(raw.setting, 20), person: clean(raw.person, 160) };
  if (!card.description) throw Error("The scene description was empty.");
  return card;
}

// Returns { sceneId: card } for every scene it could describe. Cached per scene and image; failures just leave a scene undescribed.
export async function ensureSceneCards({ userId, scenes, database }) {
  const cards = {};
  const todo = [];
  for (const scene of scenes) {
    const image = database.prepare(`SELECT i.asset_id, a.path FROM scene_images i JOIN assets a ON a.id=i.asset_id AND a.user_id=i.user_id
      WHERE i.user_id=? AND i.category_id=? AND NOT EXISTS(SELECT 1 FROM media_trash t WHERE t.asset_id=i.asset_id AND t.user_id=i.user_id)
      ORDER BY i.created_at ASC, i.id ASC LIMIT 1`).get(userId, scene.id);
    if (!image) continue;
    const saved = database.prepare("SELECT asset_id, card FROM scene_cards WHERE id=? AND user_id=?").get(scene.id, userId);
    if (saved && saved.asset_id === image.asset_id) { try { cards[scene.id] = JSON.parse(saved.card); continue; } catch { /* regenerate */ } }
    todo.push({ scene, image });
  }
  if (todo.length && process.env.DEEPSEEK_API_KEY) {
    for (let i = 0; i < todo.length; i += 3) {
      await Promise.all(todo.slice(i, i + 3).map(async ({ scene, image }) => {
        try {
          const card = await describe(userId, scene, mediaPath(image.path));
          database.prepare("INSERT INTO scene_cards(id,user_id,asset_id,card) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET asset_id=excluded.asset_id, card=excluded.card").run(scene.id, userId, image.asset_id, JSON.stringify(card));
          cards[scene.id] = card;
        } catch (error) { console.error("Scene card failed", scene.name, error.message); }
      }));
    }
  }
  return cards;
}
