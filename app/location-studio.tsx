"use client";
import { useEffect, useState } from "react";
import MediaPicker from "./media-picker";

type Place = { id: string; name: string; prompt: string };
type PlaceImage = { id: string; category_id: string; asset_id: string; trashed?: boolean };

async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed");
  return body;
}
const post = (url: string, body: unknown) => json(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Shrinks a location photo to a small JPEG so DeepSeek can look at it.
async function placeJpeg(url: string) {
  const image = new Image();
  image.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Could not load the location image.")); image.src = url; });
  for (const [side, quality] of [[896, 0.8], [640, 0.7], [448, 0.6]] as const) {
    const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/jpeg", quality);
    if (data.length <= 480000) return data;
  }
  throw new Error("Location image is too large to send.");
}

function Description({ place, imageUrl, busy, update }: { place: Place; imageUrl?: string; busy: boolean; update: (action: () => Promise<void>) => Promise<void> }) {
  const [text, setText] = useState(place.prompt);
  const [hint, setHint] = useState("");
  const [writing, setWriting] = useState("");
  const [error, setError] = useState("");
  async function write(mode: "image" | "refine" | "alternate") {
    setWriting(mode); setError("");
    try {
      const image = mode === "image" && imageUrl ? await placeJpeg(imageUrl) : undefined;
      const result = await post("/api/location-prompt", { categoryId: place.id, mode, draft: text, hint, image });
      setText(String(result.suggestion).slice(0, 4000));
    } catch (e) { setError(e instanceof Error ? e.message : "DeepSeek could not write a description."); }
    finally { setWriting(""); }
  }
  const working = Boolean(writing);
  return <form onSubmit={(event) => { event.preventDefault(); void update(async () => { await post("/api/location-library", { action: "save_prompt", categoryId: place.id, prompt: text }); }); }}>
    <label>Description<textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={4000} rows={4} disabled={working} placeholder="What the place is, what is in it, how it is lit…" /></label>
    <small>The Cinema planner reads this to decide where a beat can happen, and it is sent with the background photo. The writer's instructions are editable in Settings → DeepSeek prompts.</small>
    <label>Optional guidance for DeepSeek<input value={hint} onChange={(event) => setHint(event.target.value)} maxLength={500} disabled={working} placeholder="e.g. it is her flat, early evening, always a bit messy" /></label>
    <div className="profile-actions">
      <button type="button" className="secondary" disabled={busy || working || !imageUrl} title={imageUrl ? "" : "Add a photo of this location first"} onClick={() => void write("image")}>{writing === "image" ? "Looking at the photo…" : "✧ Write from the photo"}</button>
      <button type="button" className="secondary" disabled={busy || working || !text.trim()} onClick={() => void write("refine")}>{writing === "refine" ? "Improving…" : "✧ Improve my draft"}</button>
      <button type="button" className="secondary" disabled={busy || working || !text.trim()} onClick={() => void write("alternate")}>{writing === "alternate" ? "Rewording…" : "✧ Another version"}</button>
      <button type="submit" disabled={busy || working}>Save description</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export default function LocationStudio() {
  const [places, setPlaces] = useState<Place[]>([]);
  const [images, setImages] = useState<PlaceImage[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refresh() {
    const library = await json("/api/location-library");
    setPlaces(library.categories);
    setImages(library.images);
    const ids = library.images.map((image: PlaceImage) => image.asset_id);
    const signed = ids.length ? await post("/api/media/sign", { ids }) : [];
    setUrls(Object.fromEntries(signed.map((item: { id: string; url: string }) => [item.id, item.url])));
    const assets = (await json("/api/data")).assets as { id: string; name: string }[];
    setNames(Object.fromEntries(assets.map((asset) => [asset.id, asset.name])));
  }
  useEffect(() => { const reload = () => void refresh().catch((error) => setMessage(error.message)); reload(); window.addEventListener("studio-media-changed", reload); return () => window.removeEventListener("studio-media-changed", reload); }, []);
  async function update(action: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await action(); await refresh(); setMessage("Saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save."); }
    finally { setBusy(false); }
  }
  async function upload(categoryId: string, file: File) {
    const started = await post("/api/uploads", { name: file.name, size: file.size, kind: "image" });
    const chunkSize = 8 * 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += chunkSize) await json(`/api/uploads/${started.id}?offset=${offset}`, { method: "PUT", body: file.slice(offset, offset + chunkSize) });
    const asset = await json(`/api/uploads/${started.id}`, { method: "POST" });
    await post("/api/location-library", { action: "add_image", categoryId, assetId: asset.id });
  }
  return <section className="scene-library">
    <p className="lora-empty">A location is a place you want to reuse as a background: her flat, a café, a beach. Add a few photos from different angles, and Cinema can put every shot there. Locations are optional everywhere. When none is chosen, DeepSeek describes the place for each shot.</p>
    <form className="scene-create" onSubmit={(event) => { event.preventDefault(); void update(async () => { await post("/api/location-library", { action: "create", name }); setName(""); }); }}>
      <label>New location<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Her flat, the café, the beach…" required maxLength={100} /></label>
      <button disabled={busy}>Add location</button>
    </form>
    {message && <p role="status">{message}</p>}
    {!places.length && <p className="lora-empty">No locations yet.</p>}
    {places.map((place) => {
      const own = images.filter((image) => image.category_id === place.id);
      const first = own.find((image) => !image.trashed);
      return <article className="scene-card" key={place.id}>
        <div className="scene-card-heading"><div><span className="lora-eyebrow">LOCATION</span><h3>{place.name}</h3></div><span className="scene-count">{own.length} {own.length === 1 ? "photo" : "photos"}</span></div>
        <details open={!own.length || !place.prompt}><summary>Manage location</summary>
          <form onSubmit={(event) => { event.preventDefault(); const next = String(new FormData(event.currentTarget).get("name") || ""); void update(async () => { await post("/api/location-library", { action: "rename", categoryId: place.id, name: next }); }); }}>
            <label>Name<input name="name" defaultValue={place.name} maxLength={100} required /></label><button className="secondary" disabled={busy}>Rename</button>
          </form>
          <button type="button" className="media-delete" disabled={busy} onClick={() => { if (window.confirm(`Delete “${place.name}”? Its photos remain in the media library.`)) void update(async () => { await post("/api/location-library", { action: "delete", categoryId: place.id }); }); }}>Delete location</button>
          <Description key={place.id + place.prompt} place={place} imageUrl={first ? urls[first.asset_id] : undefined} busy={busy} update={update} />
          <label>Add photo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void update(() => upload(place.id, file)); }} /></label>
          <MediaPicker kind="image" label="Choose a saved image for this location" disabled={busy} onSelect={(item) => void update(async () => { await post("/api/location-library", { action: "add_image", categoryId: place.id, assetId: item.id }); })} />
        </details>
        <ul className="media-grid scene-images">{own.map((image) => <li className="media-tile" key={image.id}>
          {image.trashed ? <p>Photo is in trash. Restore it in the media browser.</p> : urls[image.asset_id] && <img src={urls[image.asset_id]} alt="" loading="lazy" />}
          <span className="media-name">{names[image.asset_id] || "Location photo"}</span>
          <button className="secondary" type="button" disabled={busy} onClick={() => void update(async () => { await post("/api/location-library", { action: "remove_image", imageId: image.id }); })}>Remove</button>
        </li>)}</ul>
      </article>;
    })}
  </section>;
}
