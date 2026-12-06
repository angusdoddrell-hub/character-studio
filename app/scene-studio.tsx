"use client";
import { useEffect, useState } from "react";
import MediaPicker from "./media-picker";

type Category = { id: string; name: string; prompt: string };
type SceneImage = { id: string; category_id: string; asset_id: string; trashed?: boolean };
type Asset = { id: string; name: string; kind: string };

async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed");
  return body;
}

export default function SceneStudio() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [images, setImages] = useState<SceneImage[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refresh() {
    const [library, data] = await Promise.all([json("/api/scene-library"), json("/api/data")]);
    setCategories(library.categories);
    setImages(library.images);
    setAssets(data.assets);
    const ids = library.images.map((image: SceneImage) => image.asset_id);
    const signed = ids.length ? await json("/api/media/sign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) }) : [];
    setUrls(Object.fromEntries(signed.map((item: { id: string; url: string }) => [item.id, item.url])));
  }
  useEffect(() => { const reload = () => void refresh().catch((error) => setMessage(error.message)); reload(); window.addEventListener("studio-media-changed", reload); return () => window.removeEventListener("studio-media-changed", reload); }, []);
  async function update(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await action(); await refresh(); setMessage("Saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save."); }
    finally { setBusy(false); }
  }
  async function upload(categoryId: string, file: File) {
    const started = await json("/api/uploads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: file.name, size: file.size, kind: "image" }) });
    const chunkSize = 8 * 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      await json(`/api/uploads/${started.id}?offset=${offset}`, { method: "PUT", body: file.slice(offset, offset + chunkSize) });
    }
    const asset = await json(`/api/uploads/${started.id}`, { method: "POST" });
    await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add_image", categoryId, assetId: asset.id }) });
  }
  return <section className="scene-library">
    <form className="scene-create" onSubmit={(event) => { event.preventDefault(); void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", name }) }); setName(""); }); }}>
      <label>New scene category<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Beach, city, studio…" required maxLength={100} /></label>
      <button disabled={busy}>Add category</button>
    </form>
    {message && <p role="status">{message}</p>}
    {categories.map((category) => <article className="scene-card" key={category.id}>
      <h3>{category.name}</h3>
      <details><summary>Manage scene</summary><form onSubmit={(event) => { event.preventDefault(); const next = String(new FormData(event.currentTarget).get("name") || ""); void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rename", categoryId: category.id, name: next }) }); }); }}><label>Scene name<input name="name" defaultValue={category.name} maxLength={100} required /></label><button className="secondary" disabled={busy}>Rename</button></form><button type="button" className="media-delete" disabled={busy} onClick={() => { if (window.confirm(`Delete “${category.name}”? Its images remain in the media library.`)) void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "delete", categoryId: category.id }) }); }); }}>Delete scene</button></details>
      <form onSubmit={(event) => {
        event.preventDefault();
        const prompt = String(new FormData(event.currentTarget).get("prompt") || "");
        void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save_prompt", categoryId: category.id, prompt }) }); });
      }}>
        <label>Scene prompt<textarea name="prompt" defaultValue={category.prompt} maxLength={4000} rows={3} placeholder="Describe the setting, pose, action or camera direction for this scene…" /></label>
        <small>Used with any image in this scene. Your shot prompt can add specific directions.</small>
        <button type="submit" disabled={busy}>Save scene prompt</button>
      </form>
      <label>Add image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void update(() => upload(category.id, file)); }} /></label>
      <MediaPicker kind="image" label="Choose a saved image for this scene" disabled={busy} onSelect={(item) => void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "add_image", categoryId: category.id, assetId: item.id }) }); })} />
      <ul className="media-grid scene-images">{images.filter((image) => image.category_id === category.id).map((image) => <li className="media-tile" key={image.id}>
        {image.trashed ? <p>Image is in trash. Restore it in the media browser.</p> : urls[image.asset_id] && <img src={urls[image.asset_id]} alt="" loading="lazy" />}
        <span className="media-name">{assets.find((asset) => asset.id === image.asset_id)?.name || "Scene image"}</span>
        <button className="secondary" type="button" disabled={busy} onClick={() => void update(async () => { await json("/api/scene-library", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "remove_image", imageId: image.id }) }); })}>Remove</button>
      </li>)}</ul>
    </article>)}
  </section>;
}
