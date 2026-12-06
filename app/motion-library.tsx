"use client";
import { useState } from "react";
import { starters, type Starter } from "@/lib/starters";
import "./motion-library.css";
export type MotionAsset = {
  id: string;
  name: string;
  url?: string;
  example?: string;
};
export type MotionTemplate = {
  id: string;
  name: string;
  settings: Record<string, unknown>;
};
type Recipe = {
  id: string;
  name: string;
  description: string;
  capability: string;
  starter?: Starter;
  template?: MotionTemplate;
};
type Card = {
  key: string;
  name: string;
  src?: string;
  poster?: string;
  asset?: MotionAsset;
  example?: Starter;
  recipes: Recipe[];
};
type Actions = {
  signedIn: boolean;
  busy: boolean;
  hasCharacter: boolean;
  onUse: (id: string, recipe: Recipe) => void;
  onImport: (starter: Starter, kit: boolean) => void;
  onDelete: (id: string) => void;
  onDownload: (id: string) => void;
};
function savedRecipe(t: MotionTemplate): Recipe {
  const settings = t.settings;
  const capability =
    settings.control === "pose"
      ? "Pose guidance"
      : settings.motion_guidance === "relaxed"
        ? "Gesture variation"
        : settings.mode === "remix"
          ? "Guided remix"
          : "Character replacement";
  const words = String(
    settings.description ||
      settings.special_actions ||
      settings.scene ||
      settings.template_prompt ||
      (settings.mode === "remix"
        ? "Reimagine the scene and movement."
        : "Follow the original performance."),
  )
    .trim()
    .split(/\s+/);
  return {
    id: t.id,
    name: t.name,
    description:
      words.length > 12 ? words.slice(0, 12).join(" ") + "…" : words.join(" "),
    capability,
    template: t,
  };
}
function cardsFor(motions: MotionAsset[], templates: MotionTemplate[]) {
  const cards: Card[] = [],
    byVideo = new Map<string, Card>();
  for (const s of starters) {
    let card = byVideo.get(s.video);
    if (!card) {
      const preview = s.control === "pose" ? "pose" : "performance";
      card = {
        key: s.video,
        name: s.name,
        src: "/motion-previews/" + preview + ".mp4",
        poster: "/motion-previews/" + preview + ".jpg",
        example: s,
        recipes: [],
      };
      cards.push(card);
      byVideo.set(s.video, card);
    }
    card.recipes.push({
      id: s.id,
      name: s.name,
      description: s.description,
      capability:
        s.mode === "remix" ? "Pose guidance" : "Character replacement",
      starter: s,
    });
  }
  for (const a of motions) {
    const example = starters.find((s) => s.id === a.example);
    let card = example ? byVideo.get(example.video) : undefined;
    if (!card) {
      card = { key: a.id, name: a.name, src: a.url, asset: a, recipes: [] };
      cards.push(card);
    }
    card.asset ??= a;
    card.recipes.push(
      ...templates
        .filter((t) => t.settings.motion_id === a.id)
        .map(savedRecipe),
    );
    if (!card.recipes.length)
      card.recipes.push({
        id: a.id,
        name: a.name,
        description: "Drive a character with this clip.",
        capability: "Motion transfer",
      });
  }
  return cards;
}
function ClipCard({ card, actions }: { card: Card; actions: Actions }) {
  const [selected, setSelected] = useState("");
  const recipe = card.recipes.find((r) => r.id === selected) || card.recipes[0];
  const { asset, example } = card;
  const motionId = String(
    recipe.template?.settings.motion_id || asset?.id || "",
  );
  return (
    <article className="clip-card">
      <div
        className={
          "clip-screen" + (example?.control === "pose" ? " clip-pose" : "")
        }
      >
        {card.src ? (
          <video
            src={card.src}
            poster={card.poster}
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            aria-label={card.name + " looping motion preview"}
          />
        ) : (
          <span>Preview unavailable</span>
        )}
        <span className="clip-origin">{example ? "Example" : "Upload"}</span>
        <div className="clip-overlay">
          <span className="clip-cap">
            <i aria-hidden="true" /> {recipe.capability}
          </span>
          <h3>{recipe.name}</h3>
        </div>
      </div>
      <div className="clip-copy">
        <p>{recipe.description}</p>
        {card.recipes.length > 1 && (
          <label>
            Recipe
            <select
              value={recipe.id}
              onChange={(e) => setSelected(e.target.value)}
            >
              {card.recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="clip-actions">
          {motionId ? (
            <button
              disabled={actions.busy || !actions.hasCharacter}
              onClick={() => actions.onUse(motionId, recipe)}
            >
              Use with character
            </button>
          ) : (
            example && (
              <button
                disabled={!actions.signedIn || actions.busy}
                onClick={() => actions.onImport(example, false)}
              >
                Import motion
              </button>
            )
          )}
          {example && (
            <button
              className="secondary"
              disabled={!actions.signedIn || actions.busy}
              onClick={() => actions.onImport(example, true)}
            >
              Import example kit
            </button>
          )}
        </div>
        <div className="clip-links">
          {example && (
            <a href={example.source} target="_blank" rel="noreferrer">
              Example source ↗
            </a>
          )}
          {asset && (
            <button onClick={() => actions.onDownload(motionId)}>
              Download clip
            </button>
          )}
          {recipe.template && (
            <button
              disabled={actions.busy}
              onClick={() => actions.onDelete(recipe.id)}
            >
              Delete recipe
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
export default function MotionLibrary({
  motions,
  templates,
  ...actions
}: Actions & { motions: MotionAsset[]; templates: MotionTemplate[] }) {
  const [filter, setFilter] = useState("All"),
    [search, setSearch] = useState("");
  const cards = cardsFor(motions, templates);
  const visible = cards.filter(
    (c) =>
      (filter === "All" || (filter === "Examples") === Boolean(c.example)) &&
      [
        c.name,
        ...c.recipes.flatMap((r) => [r.name, r.description, r.capability]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  return (
    <section className="motion-catalog" aria-label="Motion clips">
      <div className="motion-tools">
        <div className="motion-filters" aria-label="Filter clips">
          {["All", "Uploads", "Examples"].map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Search motion clips"
          placeholder="Search clips or capabilities…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {visible.length ? (
        <div className="motion-wall">
          {visible.map((card) => (
            <ClipCard key={card.key} card={card} actions={actions} />
          ))}
        </div>
      ) : (
        <p className="motion-empty">
          {search
            ? "No matching clips."
            : "Your uploaded and imported motion clips appear here."}
        </p>
      )}
    </section>
  );
}
