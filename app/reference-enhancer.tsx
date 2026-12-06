"use client";
import { useEffect, useRef, useState } from "react";
import type { LibraryMedia } from "./media-picker";
import { localUpload, mediaLinks } from "@/lib/media-client";
import styles from "./reference-enhancer.module.css";

type Character = { id: string; name: string };
type EnhanceJob = { id: string; status: string; stage: string; error?: string; payload?: { asset_id: string }; result?: { asset_id?: string; render_progress?: { still?: { total: number; done: string[]; nodeType?: string; connected?: boolean; step?: { value: number; total: number } } } } };
const pageSize = 36;
async function json(url: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal } : { cache: "no-store", signal });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Request failed.");
  return result;
}
export default function ReferenceEnhancer({ userId, characters }: { userId: string; characters: Character[] }) {
  const [source, setSource] = useState<LibraryMedia | null>(null);
  const [images, setImages] = useState<LibraryMedia[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [targetCharacter, setTargetCharacter] = useState("");
  const [view, setView] = useState("unlabeled");
  const [strength, setStrength] = useState(0);
  const [scale, setScale] = useState(2);
  const [job, setJob] = useState<EnhanceJob | null>(null);
  const [outputUrl, setOutputUrl] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(true);
  const requestVersion = useRef(0);
  const workspaceRef = useRef<HTMLElement>(null);
  const key = `character-studio:enhance-job:${userId}`;
  const active = job?.status === "queued" || job?.status === "running";
  const progress = job?.result?.render_progress?.still;

  useEffect(() => {
    let alive = true;
    let id: string | null = null;
    try { id = localStorage.getItem(key); } catch { /* Browser storage may be unavailable. */ }
    if (!id) { setRestoring(false); return () => { alive = false; }; }
    void json(`/api/jobs?kind=enhance&id=${encodeURIComponent(id)}`).then(({ job: saved }) => {
      if (!alive) return;
      if (saved) setJob(saved);
      else { try { localStorage.removeItem(key); } catch {} }
    }).catch((reason) => { if (alive) setError(`Could not restore enhancement: ${(reason as Error).message}`); }).finally(() => { if (alive) setRestoring(false); });
    return () => { alive = false; };
  }, [key]);
  useEffect(() => {
    const reload = () => setLibraryRevision((current) => current + 1);
    window.addEventListener("studio-media-changed", reload);
    return () => window.removeEventListener("studio-media-changed", reload);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const version = ++requestVersion.current;
    setLoading(true); setLoaded(false);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ kind: "image", limit: String(pageSize), offset: "0", search, character: filter, sort });
      void json(`/api/media-library?${params}`, undefined, controller.signal).then((data) => {
        if (version !== requestVersion.current) return;
        setImages(data.assets); setTotal(data.total); setLibraryError(""); setLoaded(true);
      }).catch((reason) => { if (!controller.signal.aborted && version === requestVersion.current) { setLibraryError((reason as Error).message); setLoaded(true); } }).finally(() => { if (!controller.signal.aborted && version === requestVersion.current) setLoading(false); });
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, filter, sort, libraryRevision]);
  useEffect(() => {
    if (!active || !job) return;
    let alive = true;
    const poll = () => void json(`/api/jobs?kind=enhance&id=${encodeURIComponent(job.id)}`).then(({ job: updated }) => { if (alive && updated) { setJob(updated); setError((current) => current.startsWith("Progress updates paused:") ? "" : current); } }).catch((reason) => { if (alive) setError(`Progress updates paused: ${(reason as Error).message}`); });
    const timer = window.setInterval(poll, 2500); poll();
    return () => { alive = false; window.clearInterval(timer); };
  }, [active, job?.id]);
  useEffect(() => {
    if (!job?.payload?.asset_id || source) return;
    let alive = true;
    void json(`/api/media-library?kind=image&asset_id=${encodeURIComponent(job.payload.asset_id)}&limit=1`).then((data) => {
      if (!alive) return;
      const item: LibraryMedia | undefined = data.assets?.[0];
      if (item) { setSource(item); setTargetCharacter(item.assignedCharacterId || item.characterIds[0] || ""); }
      else setError("The source image is unavailable. Restore it from trash to compare it.");
    }).catch((reason) => { if (alive) setError((reason as Error).message); });
    return () => { alive = false; };
  }, [job?.payload?.asset_id, source]);
  useEffect(() => {
    if (job?.status !== "complete" || !job.result?.asset_id) return;
    let alive = true;
    void mediaLinks([job.result.asset_id]).then((items: { url: string }[]) => {
      if (alive) { setOutputUrl(items[0]?.url || ""); window.dispatchEvent(new Event("studio-media-changed")); }
    }).catch((reason: Error) => { if (alive) setError(reason.message); });
    return () => { alive = false; };
  }, [job?.status, job?.result?.asset_id]);

  async function more() {
    const version = requestVersion.current;
    setLoading(true); setLibraryError("");
    try {
      const params = new URLSearchParams({ kind: "image", limit: String(pageSize), offset: String(images.length), search, character: filter, sort });
      const data = await json(`/api/media-library?${params}`);
      if (version === requestVersion.current) { setImages((current) => [...current, ...data.assets.filter((item: LibraryMedia) => !current.some((existing) => existing.id === item.id))]); setTotal(data.total); }
    } catch (reason) { if (version === requestVersion.current) setLibraryError((reason as Error).message); }
    finally { if (version === requestVersion.current) setLoading(false); }
  }
  function selectImage(item: LibraryMedia) {
    if (busy || active || restoring) return;
    setSource(item); setTargetCharacter(item.assignedCharacterId || item.characterIds[0] || ""); setView("unlabeled"); setJob(null); setOutputUrl(""); setMessage(""); setError("");
    try { localStorage.removeItem(key); } catch {}
    if (window.matchMedia("(max-width: 800px)").matches) window.setTimeout(() => workspaceRef.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), 50);
  }
  async function upload(file: File) {
    setBusy(true); setMessage(""); setError(""); setUploadProgress(0);
    try {
      const asset = await localUpload(file, "image", setUploadProgress);
      const [link] = await mediaLinks([asset.id]);
      if (!link) throw Error("Image uploaded, but its preview is unavailable. Refresh the library.");
      setSource({ id: asset.id, name: file.name, url: link.url, characterIds: [], assignedCharacterId: "" });
      setTargetCharacter(""); setView("unlabeled"); setJob(null); setOutputUrl("");
      try { localStorage.removeItem(key); } catch {}
      window.dispatchEvent(new Event("studio-media-changed"));
      setMessage("Image uploaded and selected.");
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); setUploadProgress(null); }
  }
  async function generate() {
    if (!source) return;
    setBusy(true); setMessage(""); setError(""); setOutputUrl("");
    try {
      const next = await json("/api/jobs", { kind: "enhance", payload: { asset_id: source.id, strength, scale } });
      setJob(next);
      try { localStorage.setItem(key, next.id); } catch { setMessage("Enhancement queued. Keep this tab open to follow its progress."); }
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function cancelQueued() {
    if (!job || job.status !== "queued") return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) {
        const latest = await json(`/api/jobs?kind=enhance&id=${encodeURIComponent(job.id)}`);
        if (latest.job) setJob(latest.job);
        throw Error(data.error || "Could not remove the queued enhancement.");
      }
      setJob(null); setOutputUrl(""); setMessage("Queued enhancement removed.");
      try { localStorage.removeItem(key); } catch {}
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function useReference() {
    if (!job?.result?.asset_id || !targetCharacter) return;
    setBusy(true); setMessage(""); setError("");
    try {
      await json("/api/character-references", { action: "add", characterId: targetCharacter, assetId: job.result.asset_id });
      if (view !== "unlabeled") await json("/api/character-references", { action: "label", characterId: targetCharacter, assetId: job.result.asset_id, view, preferred: false });
      setMessage("Added to the character’s references. Your original is still saved.");
      window.dispatchEvent(new Event("studio-references-changed")); window.dispatchEvent(new Event("studio-media-changed"));
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  const locked = busy || Boolean(active) || restoring;
  return <section className={styles.enhancer}>
    <header className={styles.enhanceHeader}><div><span className={styles.eyebrow}>YOUR IMAGE LIBRARY</span><h1>Enhance an image</h1><p>Choose an image, restore its detail on your pod, then compare the result.</p></div><label className={styles.uploadButton}>＋ Upload image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={locked} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} /></label></header>
    <div className={styles.enhanceLayout}>
      <section className={styles.library} aria-labelledby="enhance-library-title">
        <div className={styles.libraryHeading}><div><h2 id="enhance-library-title">Your images</h2><p>{loaded ? `${total} ${total === 1 ? "image" : "images"}${filter !== "all" || search ? " found" : " in your library"}` : "Choose an image to get started"}</p></div>{source && <span className={styles.selectedCount}>1 selected</span>}</div>
        <div className={styles.libraryControls}><label><span>Search</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search images…" /></label><label><span>Character</span><select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All characters</option><option value="unassigned">Unassigned</option>{characters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}</select></label><label><span>Sort</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name</option></select></label></div>
        {libraryError && <p className={styles.error} role="alert">{libraryError} <button type="button" className="secondary" onClick={() => setLibraryRevision((v) => v + 1)}>Try again</button></p>}
        {!loaded && loading && <p className={styles.libraryState} role="status">Loading your images…</p>}
        {loaded && !libraryError && !images.length && <div className={styles.libraryEmpty}><strong>{search || filter !== "all" ? "No matching images" : "Your library is empty"}</strong><p>{search || filter !== "all" ? "Try another search or character." : "Upload an image to add it to your library and select it here."}</p></div>}
        <div className={styles.imageGrid}>{images.map((item) => <button key={item.id} type="button" className={styles.imageCard} aria-pressed={source?.id === item.id} disabled={locked} onClick={() => selectImage(item)}><span className={styles.imageFrame}><img src={item.url} alt="" loading="lazy" />{source?.id === item.id && <span className={styles.checkmark} aria-hidden="true">✓</span>}</span><span className={styles.imageName}>{item.name}</span></button>)}</div>
        {images.length < total && <button type="button" className="secondary" disabled={loading} onClick={() => void more()}>{loading ? "Loading…" : `Show more · ${images.length} of ${total}`}</button>}
      </section>
      <aside className={styles.workspace} ref={workspaceRef} aria-labelledby="enhance-workspace-title">
        <div className={styles.workspaceHeading}><span className={styles.stepBadge}>✦</span><div><h2 id="enhance-workspace-title">Enhancement</h2><p>SeedVR2 · runs on your pod</p></div></div>
        {source ? <><div className={styles.chosen}><img src={source.url} alt="" /><div><span>SELECTED IMAGE</span><strong>{source.name}</strong><small>Choose another image from your library to change it.</small></div></div>
          <label className={styles.option}>Output size<select value={scale} disabled={locked} onChange={(event) => setScale(Number(event.target.value))}><option value={2}>Up to 2× · more detail</option><option value={1}>Similar size · restore detail</option></select></label>
          <details className={styles.advanced}><summary>Advanced settings</summary><label className={styles.option}>Restoration strength <strong>{strength.toFixed(2)}</strong><input type="range" min="0" max="0.2" step="0.02" value={strength} disabled={locked} onChange={(event) => setStrength(Number(event.target.value))} /></label><p>Higher values may add more invented detail. The default is more conservative.</p></details>
          <button className={styles.enhanceButton} type="button" disabled={locked} onClick={() => void generate()}>{active ? "Enhancement in progress…" : "✦ Enhance image"}</button>
          <p className={styles.podNote}>Your original stays in your library. <a href="/?library=connections">Set up models</a></p>
        </> : <div className={styles.workspaceEmpty}><span>▧</span><strong>Pick an image</strong><p>Select an image from your library to see enhancement options.</p></div>}
        {uploadProgress !== null && <div className={styles.jobStatus} role="status"><strong>Uploading image</strong><progress value={uploadProgress} max={100} /><small>{Math.round(uploadProgress)}%</small></div>}
        {job && <div className={styles.jobStatus} role="status"><strong>{job.status === "queued" ? "Waiting in queue" : job.status === "running" ? "Enhancing your image" : job.status === "complete" ? "Enhancement complete" : job.status === "failed" ? "Enhancement failed" : job.status}</strong><p>{job.error || job.stage}</p>{active && progress && <><progress value={progress.done.length} max={progress.total || 1} /><small>{progress.done.length} / {progress.total} nodes completed{progress.nodeType ? ` · ${progress.nodeType}` : ""}{progress.step ? ` · ${progress.step.value} / ${progress.step.total} sampling steps` : ""}</small></>}{job.status === "queued" && <button type="button" className="secondary" disabled={busy} onClick={() => void cancelQueued()}>Remove from queue</button>}</div>}
        {error && <p className={styles.error} role="alert">{error}</p>}{message && <p className={styles.success} role="status">{message}</p>}
      </aside>
    </div>
    {outputUrl && <section className={styles.results}><div className={styles.resultsHeading}><div><span className={styles.eyebrow}>READY TO REVIEW</span><h2>Compare your result</h2><p>The enhanced image is saved in your library. Check the face and details before using it.</p></div><a href={outputUrl} target="_blank" rel="noreferrer">Open enhanced image ↗</a></div><div className={styles.resultCompare}><figure><figcaption>Original</figcaption>{source ? <img src={source.url} alt="Original reference" /> : <div className={styles.empty}>Original unavailable</div>}</figure><figure><figcaption>Enhanced <span>NEW</span></figcaption><img src={outputUrl} alt="Enhanced reference" /></figure></div>
      <div className={styles.resultSave}><div><h3>Use as a character reference</h3><p>Optional · your original image remains untouched.</p></div><label>Character<select value={targetCharacter} disabled={busy} onChange={(event) => setTargetCharacter(event.target.value)}><option value="">Choose a character</option>{characters.map((character) => <option key={character.id} value={character.id}>{character.name}</option>)}</select></label><label>View<select value={view} disabled={busy} onChange={(event) => setView(event.target.value)}><option value="unlabeled">Unlabeled</option><option value="portrait">Portrait</option><option value="front">Front</option><option value="side">Side</option><option value="back">Back</option><option value="three_quarter">Three-quarter</option></select></label><button type="button" disabled={!targetCharacter || busy} onClick={() => void useReference()}>Add to character</button></div>
    </section>}
  </section>;
}
