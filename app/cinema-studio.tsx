"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { h3Resolutions } from "@/lib/h3-resolution.mjs";
import styles from "./cinema-studio.module.css";

type Character = { id: string; name: string; image?: string };
type Scene = { id: string; name: string; prompt?: string };
type Shot = { key: string; sceneId: string; location: string; clothing: string; direction: string; sound: string; seconds: number; frameId?: string; stale?: boolean; approved?: boolean; reason?: string };
type Job = { id: string; status: string; stage?: string; error?: string | null; cancel_requested?: boolean; payload: { cinema?: { frames_only?: boolean; shots: unknown[] } }; result?: { long_scene?: { segments: { opening_frame_id: string; frame_done?: boolean; done?: boolean }[] }; swap_notice?: string } };
type Draft = { characterId: string; shots: Shot[]; quality: keyof typeof h3Resolutions; pending: Record<string, string[]>; applied: string[]; studioLoras: boolean; idea: string; target: string; title: string; synopsis: string };
type Planned = { sceneId: string; location: string; clothing: string; direction: string; sound: string; seconds: number; reason?: string };

const maxShots = 12;
const qualityNames: Record<string, string> = { standard: "Draft", low: "Low", medium: "Medium", good: "Good", high: "High", max: "Max" };
let counter = 0;
const newShot = (patch: Partial<Shot> = {}): Shot => ({ key: `s${Date.now().toString(36)}${counter++}`, sceneId: "", location: "", clothing: "", direction: "", sound: "", seconds: 10, ...patch });

async function request(url: string, body?: object, method = body ? "POST" : "GET") {
  const response = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed.");
  return data;
}

// The storyboard: plan shots, review their opening frames, then render the film.
export default function CinemaStudio({ userId, characters, initialCharacterId }: { userId: string; characters: Character[]; initialCharacterId: string }) {
  const draftKey = `character-studio:cinema-v2:${userId}`;
  const [characterId, setCharacterId] = useState(initialCharacterId || characters[0]?.id || "");
  const [shots, setShots] = useState<Shot[]>([newShot(), newShot()]);
  const [selected, setSelected] = useState(0);
  const [quality, setQuality] = useState<keyof typeof h3Resolutions>("good");
  const [studioLoras, setStudioLoras] = useState(true);
  const [pending, setPending] = useState<Record<string, string[]>>({});
  const [applied, setApplied] = useState<string[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idea, setIdea] = useState("");
  const [target, setTarget] = useState("");
  const [title, setTitle] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [note, setNote] = useState("");
  const [shotNote, setShotNote] = useState("");
  const [planning, setPlanning] = useState("");
  const asked = useRef(new Set<string>());

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) || "null") as Partial<Draft> | null;
      if (saved) {
        if (Array.isArray(saved.shots) && saved.shots.length) setShots(saved.shots);
        if (saved.characterId && characters.some((c) => c.id === saved.characterId)) setCharacterId(saved.characterId);
        if (saved.quality && saved.quality in h3Resolutions) setQuality(saved.quality);
        if (saved.pending) setPending(saved.pending);
        if (saved.applied) setApplied(saved.applied);
        if (typeof saved.studioLoras === "boolean") setStudioLoras(saved.studioLoras);
        if (typeof saved.idea === "string") setIdea(saved.idea);
        if (typeof saved.target === "string") setTarget(saved.target);
        if (typeof saved.title === "string") setTitle(saved.title);
        if (typeof saved.synopsis === "string") setSynopsis(saved.synopsis);
      }
    } catch { /* a fresh storyboard is fine */ }
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ characterId, shots, quality, pending, applied: applied.slice(-40), studioLoras, idea, target, title, synopsis } satisfies Draft)); } catch { /* storage may be full */ }
  }, [loaded, draftKey, characterId, shots, quality, pending, applied, studioLoras, idea, target, title, synopsis]);

  useEffect(() => { void request("/api/scene-library").then((data) => setScenes(data.categories)).catch((e) => setError(e.message)); }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try { const data = await request("/api/jobs?list=1"); if (active) setJobs((data.jobs as Job[]).filter((job) => job.payload?.cinema)); } catch { /* retry on the next tick */ }
      if (active) timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  // Frames from finished frame jobs land on their shots.
  useEffect(() => {
    for (const job of jobs) {
      if (job.status !== "complete" || !job.payload.cinema?.frames_only || applied.includes(job.id) || !pending[job.id]) continue;
      const keys = pending[job.id];
      const segments = job.result?.long_scene?.segments || [];
      setShots((items) => items.map((shot) => {
        const k = keys.indexOf(shot.key);
        return k >= 0 && segments[k]?.opening_frame_id ? { ...shot, frameId: segments[k].opening_frame_id, stale: false, approved: false } : shot;
      }));
      setApplied((items) => [...items, job.id]);
    }
  }, [jobs, pending, applied]);

  const filmJob = jobs.find((job) => !job.payload.cinema?.frames_only && job.status === "complete");
  const wanted = useMemo(() => [...shots.map((shot) => shot.frameId), filmJob?.id].filter((id): id is string => Boolean(id)), [shots, filmJob?.id]);
  useEffect(() => {
    const missing = wanted.filter((id) => !urls[id] && !asked.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => asked.current.add(id));
    void request("/api/media/sign", { ids: missing }).then((items: { id?: string; url: string }[]) => setUrls((current) => ({ ...current, ...Object.fromEntries(missing.map((id, i) => [id, (items.find((item) => item.id === id) || items[i])?.url || ""])) }))).catch(() => missing.forEach((id) => asked.current.delete(id)));
  }, [wanted, urls]);

  const character = characters.find((c) => c.id === characterId);
  const active = jobs.find((job) => job.status === "queued" || job.status === "running");
  const total = shots.reduce((sum, shot) => sum + shot.seconds, 0);
  const incomplete = shots.findIndex((shot) => !shot.sceneId && !shot.location.trim() && !shot.direction.trim());
  const ready = shots.filter((shot) => shot.frameId && !shot.stale).length;
  const disabled = busy || Boolean(active) || !character || Boolean(planning);
  const selectedShot = shots[Math.min(selected, shots.length - 1)];

  const edit = useCallback((key: string, patch: Partial<Shot>, invalidatesFrame = false) =>
    setShots((items) => items.map((shot) => shot.key === key ? { ...shot, ...patch, ...(invalidatesFrame && shot.frameId ? { stale: true, approved: false } : {}) } : shot)), []);
  function move(index: number, by: number) {
    const target = index + by;
    if (target < 0 || target >= shots.length) return;
    setShots((items) => { const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; return next; });
    setSelected(target);
  }
  const wire = (shot: Shot, withFrame: boolean) => ({
    scene_id: shot.sceneId, location: shot.location, clothing: shot.clothing, direction: shot.direction, sound: shot.sound, seconds: shot.seconds,
    ...(withFrame && shot.frameId && !shot.stale ? { first_frame_id: shot.frameId } : {}),
  });
  async function queue(framesFor: Shot[] | null) {
    setBusy(true); setError("");
    try {
      const base = { character_id: characterId, brief: "", seconds: 5, quality, still_method: "swap", phone_finish: true, studio_loras: studioLoras, seed: Math.floor(Math.random() * 2147483646) };
      const frames = framesFor !== null;
      const list = frames ? framesFor : shots;
      const job = await request("/api/jobs", { kind: "h3", payload: { ...base, cinema: { frames_only: frames, shots: list.map((shot) => wire(shot, !frames)) } } });
      if (frames) setPending((current) => ({ ...current, [job.id]: list.map((shot) => shot.key) }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const needFrames = shots.filter((shot) => !shot.frameId || shot.stale);
  async function cancel() {
    if (!active) return;
    try { await request("/api/jobs", { id: active.id }, "PATCH"); } catch (e) { setError((e as Error).message); }
  }
  const toShots = (planned: Planned[]) => planned.map((item) => newShot({ ...item }));
  const current = (): Planned[] => shots.map((shot) => ({ sceneId: shot.sceneId, location: shot.location, clothing: shot.clothing, direction: shot.direction, sound: shot.sound, seconds: shot.seconds }));
  async function direct(mode: "plan" | "revise") {
    if (mode === "plan" && shots.some((shot) => shot.frameId) && !window.confirm("Planning again replaces the current shots and their opening frames. Continue?")) return;
    setPlanning(mode); setError("");
    try {
      const result = await request("/api/cinema-plan", { characterId, idea, mode, note: mode === "revise" ? note : undefined, targetSeconds: target ? Number(target) : undefined, current: mode === "revise" ? current() : undefined });
      setShots(toShots(result.shots)); setTitle(result.title); setSynopsis(result.synopsis); setSelected(0); setNote("");
    } catch (e) { setError((e as Error).message); } finally { setPlanning(""); }
  }
  async function rewrite(index: number) {
    setPlanning("shot"); setError("");
    try {
      const result = await request("/api/cinema-plan", { characterId, idea, mode: "shot", index, note: shotNote, current: current() });
      const next = result.shot as Planned;
      setShots((items) => items.map((shot, i) => i === index ? { ...shot, ...next, ...(shot.frameId ? { stale: true, approved: false } : {}) } : shot)); setShotNote("");
    } catch (e) { setError((e as Error).message); } finally { setPlanning(""); }
  }
  const step = active ? (active.payload.cinema?.frames_only ? "Making opening frames" : "Rendering your film") : "";

  return <section className={styles.studio} aria-labelledby="cinema-heading">
    <header className={styles.header}>
      <div><h1 id="cinema-heading">Cinema</h1><p>Plan your shots, review the opening frames on the storyboard, then render the film.</p></div>
      <div className={styles.headerControls}>
        <label>Character<select value={characterId} disabled={disabled} onChange={(event) => { setCharacterId(event.target.value); setShots((items) => items.map((s) => ({ ...s, frameId: undefined, stale: false, approved: false }))); }}>
          {!characters.length && <option value="">Create a character first</option>}
          {characters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Quality<select value={quality} disabled={disabled} onChange={(event) => setQuality(event.target.value as keyof typeof h3Resolutions)}>
          {Object.entries(h3Resolutions).map(([id, size]) => <option key={id} value={id}>{qualityNames[id]} · {size.width}×{size.height}</option>)}
        </select></label>
      </div>
    </header>

    <section className={styles.director} aria-label="Director">
      <h2>Your idea</h2>
      <textarea rows={3} maxLength={1500} value={idea} disabled={disabled} onChange={(event) => setIdea(event.target.value)} placeholder="A day in the life of the character, from sunrise to sunset. It rains at some point." />
      <div className={styles.directorRow}>
        <label>Length<select value={target} disabled={disabled} onChange={(event) => setTarget(event.target.value)}>
          <option value="">Let the director decide</option><option value="30">About 30 seconds</option><option value="60">About 1 minute</option><option value="90">About 90 seconds</option><option value="120">About 2 minutes</option>
        </select></label>
        <button type="button" disabled={disabled || idea.trim().length < 3} onClick={() => void direct("plan")}>{planning === "plan" ? "The director is planning…" : title ? "Plan again" : "Plan my film"}</button>
      </div>
      {title && <details className={styles.treatment} open><summary>{title}</summary><p>{synopsis}</p></details>}
      {title && <div className={styles.directorRow}>
        <input aria-label="Ask for a change" value={note} maxLength={600} disabled={disabled} onChange={(event) => setNote(event.target.value)} placeholder="Ask for a change: make it rain earlier, add a gym scene…" />
        <button type="button" className="secondary" disabled={disabled || note.trim().length < 3} onClick={() => void direct("revise")}>{planning === "revise" ? "Revising…" : "Revise plan"}</button>
      </div>}
      <p className={styles.note}>The director only suggests. Nothing renders until you press a render button below, and every field can be edited.</p>
    </section>

    <div className={styles.storyboard} role="list" aria-label="Storyboard">
      {shots.map((shot, index) => <div role="listitem" key={shot.key} className={styles.frame} data-selected={index === selected} data-state={shot.frameId ? (shot.stale ? "stale" : shot.approved ? "approved" : "ready") : "empty"}>
        <button type="button" className={styles.thumb} onClick={() => setSelected(index)} aria-label={`Shot ${index + 1}`} aria-pressed={index === selected}>
          {shot.frameId && urls[shot.frameId] ? <img src={urls[shot.frameId]} alt={`Opening frame for shot ${index + 1}`} /> : <span>{index + 1}</span>}
          <em>{shot.seconds}s</em>
          {shot.frameId && <i>{shot.stale ? "Outdated" : shot.approved ? "✓ Approved" : "Review"}</i>}
        </button>
        <small>{shot.sceneId ? scenes.find((s) => s.id === shot.sceneId)?.name || "Scene" : shot.location || "Custom scene"}</small>
        <div className={styles.frameActions}>
          <button type="button" className="secondary" aria-label="Move earlier" disabled={disabled || index === 0} onClick={() => move(index, -1)}>◂</button>
          <button type="button" className="secondary" aria-label="Move later" disabled={disabled || index === shots.length - 1} onClick={() => move(index, 1)}>▸</button>
          {shot.frameId && <button type="button" className="secondary" disabled={disabled} title="Make a new opening frame for this shot" onClick={() => void queue([shot])}>↻</button>}
          {shot.frameId && !shot.stale && <button type="button" className={shot.approved ? "" : "secondary"} aria-pressed={shot.approved} title="Mark this frame as approved" onClick={() => edit(shot.key, { approved: !shot.approved })}>✓</button>}
        </div>
      </div>)}
      {shots.length < maxShots && <button type="button" className={styles.addShot} disabled={disabled} onClick={() => { setShots((items) => [...items, newShot()]); setSelected(shots.length); }}>+ Add shot</button>}
    </div>
    <p className={styles.summary}>{shots.length} shots · about {total} seconds · {ready} of {shots.length} opening frames ready</p>

    {selectedShot && <section className={styles.editor} aria-label={`Shot ${selected + 1}`}>
      <h2>Shot {selected + 1}</h2>
      {selectedShot.reason && <p className={styles.note}>Why this shot: {selectedShot.reason}</p>}
      <div className={styles.grid}>
        <label>Scene<select value={selectedShot.sceneId} disabled={disabled} onChange={(event) => edit(selectedShot.key, { sceneId: event.target.value }, true)}>
          <option value="">Custom scene (describe it below)</option>
          {scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
        </select></label>
        <label>Length · {selectedShot.seconds} seconds<input type="range" min={2} max={15} step={1} value={selectedShot.seconds} disabled={disabled} onChange={(event) => edit(selectedShot.key, { seconds: Number(event.target.value) })} /></label>
      </div>
      {!selectedShot.sceneId && <label>Location<input maxLength={500} value={selectedShot.location} disabled={disabled} onChange={(event) => edit(selectedShot.key, { location: event.target.value }, true)} placeholder="A rainy street at dusk, wet pavement and shop lights" /></label>}
      <label>Outfit<input maxLength={500} value={selectedShot.clothing} disabled={disabled} onChange={(event) => edit(selectedShot.key, { clothing: event.target.value }, true)} placeholder="Cream knit jumper, blue jeans" /></label>
      <label>What happens<textarea rows={3} maxLength={800} value={selectedShot.direction} disabled={disabled} onChange={(event) => edit(selectedShot.key, { direction: event.target.value })} placeholder="She looks up from her phone and laughs, then glances out of the window." /></label>
      <details className={styles.advanced}><summary>Advanced</summary>
        <label>Sound<input maxLength={400} value={selectedShot.sound} disabled={disabled} onChange={(event) => edit(selectedShot.key, { sound: event.target.value })} placeholder="Cafe chatter and a coffee machine hiss" /></label>
        {idea.trim().length >= 3 && <div className={styles.directorRow}>
          <input aria-label="Different take" value={shotNote} maxLength={600} disabled={disabled} onChange={(event) => setShotNote(event.target.value)} placeholder="Optional: how should this shot be different?" />
          <button type="button" className="secondary" disabled={disabled} onClick={() => void rewrite(selected)}>{planning === "shot" ? "Rewriting…" : "Rewrite this shot"}</button>
        </div>}
        {selectedShot.seconds > 10 && <p className={styles.note}>Shots longer than 10 seconds have not been tested on this model yet.</p>}
        <label className={styles.check}><input type="checkbox" checked={studioLoras} disabled={disabled} onChange={(event) => setStudioLoras(event.target.checked)} /> Apply studio LoRAs (such as realism) to every frame and video</label>
        <button type="button" className="secondary" disabled={shots.length <= 1 || disabled} onClick={() => { setShots((items) => items.filter((shot) => shot.key !== selectedShot.key)); setSelected(Math.max(0, selected - 1)); }}>Remove this shot</button>
      </details>
    </section>}

    {error && <p className={styles.problem} role="alert">{error}</p>}
    {incomplete >= 0 && <p className={styles.note}>Shot {incomplete + 1} needs a scene, a location or something that happens.</p>}
    {active && <div className={styles.status} role="status"><strong>{step}</strong> · {active.stage || "Starting"}{active.cancel_requested ? " · stopping" : ""}<button type="button" className="secondary" onClick={() => void cancel()}>Cancel</button>
      {active.result?.swap_notice && <small>{active.result.swap_notice}</small>}</div>}
    {!active && jobs[0]?.status === "failed" && <p className={styles.problem} role="alert">The last render failed: {jobs[0].error || "unknown error"}</p>}

    <div className={styles.actions}>
      <button type="button" className="secondary" disabled={disabled || incomplete >= 0 || !needFrames.length} onClick={() => void queue(needFrames)}>{needFrames.length === shots.length ? "Make opening frames" : `Make ${needFrames.length} missing ${needFrames.length === 1 ? "frame" : "frames"}`}</button>
      <button type="button" disabled={disabled || incomplete >= 0 || shots.length < 2} onClick={() => void queue(null)}>{ready === shots.length ? "Render film" : "Make frames and render film"}</button>
    </div>
    <p className={styles.note}>Frames are made first, so you can review them above before the video renders. Render film uses every frame shown, and makes any that are missing or outdated.</p>

    {filmJob && urls[filmJob.id] && <section className={styles.result}><h2>Your film</h2><video src={urls[filmJob.id]} controls playsInline /><p>Saved to the Library, where you can post it to the character’s grid.</p></section>}
  </section>;
}
