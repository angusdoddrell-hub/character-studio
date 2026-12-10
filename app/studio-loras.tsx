"use client";
import { useEffect, useState } from "react";
import { loraFitsStage } from "@/lib/h3-image-lora.mjs";
import styles from "./studio-loras.module.css";

type Row = { asset_id: string; stage: "still" | "video"; weight: number; bypassed: boolean };
type Settings = { loras: Row[]; still_bypassed: boolean; video_bypassed: boolean };
type Asset = { id: string; name: string; kind: string; default_weight?: number | null; lora_type?: string };
const empty: Settings = { loras: [], still_bypassed: false, video_bypassed: false };

// LoRAs applied by default to every opening frame and video, on top of any scene LoRAs.
export default function StudioLoras({ assets }: { assets: Asset[] }) {
  const loras = assets.filter((asset) => asset.kind === "lora");
  const [settings, setSettings] = useState<Settings>(empty);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    void fetch("/api/studio-loras", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (d.settings) { setSettings(d.settings); setSaved(JSON.stringify(d.settings)); } }).catch(() => setMessage("Could not load studio LoRAs."));
  }, []);
  const change = (index: number, patch: Partial<Row>) => setSettings((prev) => ({ ...prev, loras: prev.loras.map((row, i) => i === index ? { ...row, ...patch } : row) }));
  const invalid = settings.loras.some((row) => !loras.some((asset) => asset.id === row.asset_id) || !Number.isFinite(row.weight) || Math.abs(row.weight) > 2);
  async function save() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/studio-loras", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not save.");
      setSaved(JSON.stringify(data.settings)); setMessage("Saved. These now apply to new generations and films.");
    } catch (e) { setMessage((e as Error).message); } finally { setBusy(false); }
  }
  return <details className={styles.panel} open={settings.loras.length > 0}>
    <summary>Studio LoRAs{settings.loras.length ? ` · ${settings.loras.length}` : ""}</summary>
    <p className={styles.hint}>Applied by default to every opening frame and video, for example a realism LoRA. A LoRA chosen for a scene or shot overrides the default weight. Opening-frame LoRAs only affect the character swap when their name starts with [H3 Image].</p>
    {(["still", "video"] as const).map((stage) => <section key={stage}>
      <header><h3>{stage === "still" ? "Opening frame" : "Video"}</h3>
        <label className={styles.switch}><input type="checkbox" role="switch" checked={!(stage === "still" ? settings.still_bypassed : settings.video_bypassed)} onChange={(event) => setSettings((prev) => ({ ...prev, [stage === "still" ? "still_bypassed" : "video_bypassed"]: !event.target.checked }))} /><span>{(stage === "still" ? settings.still_bypassed : settings.video_bypassed) ? "Off" : "On"}</span></label></header>
      {!settings.loras.some((row) => row.stage === stage) && <p className={styles.empty}>None.</p>}
      {settings.loras.map((row, index) => row.stage !== stage ? null : <div className={styles.card} data-off={row.bypassed} key={index}>
        <div className={styles.top}>
          <select aria-label="LoRA" value={row.asset_id} onChange={(event) => change(index, { asset_id: event.target.value, weight: loras.find((a) => a.id === event.target.value)?.default_weight ?? 0.8 })}>
            <option value="">Choose a LoRA</option>
            {row.asset_id && !loras.some((a) => a.id === row.asset_id) && <option value={row.asset_id} disabled>No longer available — remove this row</option>}
            {loras.filter((a) => a.id === row.asset_id || loraFitsStage(a, stage)).map((a) => <option key={a.id} value={a.id} disabled={settings.loras.some((o, i) => i !== index && o.stage === stage && o.asset_id === a.id)}>{a.name}</option>)}
          </select>
          <label className={styles.switch}><input type="checkbox" role="switch" aria-label="Use this LoRA" checked={!row.bypassed} onChange={(event) => change(index, { bypassed: !event.target.checked })} /></label>
          <button type="button" className="secondary" aria-label="Remove LoRA" onClick={() => setSettings((prev) => ({ ...prev, loras: prev.loras.filter((_, i) => i !== index) }))}>✕</button>
        </div>
        <div className={styles.weight}>
          <input type="range" aria-label="Weight" min={-2} max={2} step={0.05} value={Number.isFinite(row.weight) ? row.weight : 0} onChange={(event) => change(index, { weight: Number(event.target.value) })} />
          <input type="number" aria-label="Weight value" min={-2} max={2} step={0.05} value={Number.isFinite(row.weight) ? row.weight : ""} onChange={(event) => change(index, { weight: event.target.value === "" ? Number.NaN : Number(event.target.value) })} />
        </div>
      </div>)}
      <button type="button" className="secondary" disabled={!loras.some((a) => loraFitsStage(a, stage)) || settings.loras.length >= 8} onClick={() => setSettings((prev) => ({ ...prev, loras: [...prev.loras, { asset_id: "", stage, weight: 0.8, bypassed: false }] }))}>+ Add a LoRA</button>
    </section>)}
    <div className={styles.footer}>
      <button type="button" disabled={busy || invalid || JSON.stringify(settings) === saved} onClick={() => void save()}>{busy ? "Saving…" : "Save studio LoRAs"}</button>
      {message && <span role="status">{message}</span>}
    </div>
  </details>;
}
