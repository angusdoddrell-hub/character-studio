"use client";
import { useEffect, useState } from "react";

type Asset = { id: string; label: string; installed: boolean; has_url: boolean };
type Download = { id: string | null; asset_id?: string; label: string; status: string; bytes: number; total: number; error?: string };
const groups = [
  { title: "H3 image and video generation", description: "Required for character generations and cinema.", models: [["ref_unet", "MiniMax H3 Ref2VA · opening frame"], ["unet", "MiniMax H3 FL2VA · video"], ["clip", "Qwen3-VL 32B · H3 text encoder"], ["vae", "H3 video VAE"], ["audio_vae", "H3 audio VAE"]] },
  { title: "H3 Image · character swap", description: "Dedicated image model for opening frames (about 22 GB). Also uses the H3 Qwen3-VL text encoder above.", models: [["h3img_unet", "MiniMax H3 Image · INT8 ConvRot"], ["h3img_vae", "MiniMax H3 Image · VAE"], ["h3img_swap_lora", "H3 Image character swap LoRA (Akatz v1)"]] },
  { title: "Qwen Image Edit", description: "Required for editing saved images. Allow about 30 GB of free space.", models: [["qwen_edit_unet", "Qwen Image Edit 2509 · image model"], ["qwen_edit_clip", "Qwen Image Edit · vision encoder"], ["qwen_edit_vae", "Qwen Image Edit · VAE"]] },
  { title: "Reference enhancement · SeedVR2", description: "Optional generative restoration for references.", models: [["seedvr2_dit", "SeedVR2 3B enhancement model"], ["seedvr2_vae", "SeedVR2 image decoder"]] },
];
export default function PodModels() {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [jobs, setJobs] = useState<Download[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  async function refresh() {
    const response = await fetch("/api/pod-models/packs", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.packs)) throw Error(data.error || "Connect a pod to manage models.");
    setAssets(data.packs.find((pack: { id: string }) => pack.id === "h3-video")?.assets || []);
    setJobs(data.download_jobs || []); setError("");
  }
  useEffect(() => { void refresh().catch((e) => setError(e.message)); const timer = setInterval(() => void refresh().catch((e) => setError(e.message)), 10000); return () => clearInterval(timer); }, []);
  async function download(id: string) {
    setPending(id); setError("");
    try {
      const response = await fetch("/api/pod-models/downloads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pack_id: "h3-video", asset_id: id }) });
      const data = await response.json(); if (!response.ok || !data.ok) throw Error(data.error || "Download could not start.");
      await refresh();
    } catch (e) { setError((e as Error).message); } finally { setPending(""); }
  }
  const ongoingFor = (id: string) => { const job = jobs.findLast((item) => item.asset_id === id); return Boolean(job && ["queued", "running", "cancelling"].includes(job.status)); };
  const wanted = groups.flatMap((group) => group.models.map(([id]) => id));
  const missing = wanted.filter((id) => { const asset = assets.find((item) => item.id === id); return asset && !asset.installed && asset.has_url && !ongoingFor(id); });
  const needUpdate = assets.length > 0 ? wanted.filter((id) => !assets.some((item) => item.id === id)).length : 0;
  async function downloadAll() {
    if (!missing.length || !confirm(`Start ${missing.length} download${missing.length === 1 ? "" : "s"} on your pod? Some files are large (tens of GB) and use pod storage.`)) return;
    setPending("all"); setError("");
    const failed: string[] = [];
    try {
      for (const id of missing) {
        const response = await fetch("/api/pod-models/downloads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pack_id: "h3-video", asset_id: id }) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) failed.push(data.error || id);
      }
      await refresh();
      if (failed.length) setError(`${failed.length} download${failed.length === 1 ? "" : "s"} could not start: ${failed.slice(0, 2).join("; ")}`);
    } catch (e) { setError((e as Error).message); } finally { setPending(""); }
  }
  return <article className="settings-panel"><h2>Pod models</h2><p>Downloads go directly to your pod storage. Existing model files are never deleted here.</p>
    <div className="pod-model-row"><span><strong>Download everything missing</strong><small>{missing.length ? `${missing.length} file${missing.length === 1 ? "" : "s"} not installed yet` : "Nothing left to download"}{needUpdate ? ` · ${needUpdate} need a pod image update first` : ""}</small></span><button type="button" disabled={Boolean(pending) || !missing.length} onClick={() => void downloadAll()}>Download all</button></div>
    {error && <p role="alert">{error}</p>}
    {groups.map((group) => <details className="pod-model-group" key={group.title}><summary><span><strong>{group.title}</strong><small>{group.description}</small></span><span>{group.models.filter(([id]) => assets.find((asset) => asset.id === id)?.installed).length} / {group.models.length} installed</span></summary><ul className="pod-model-list">
      {group.models.map(([id, label]) => {
        const asset = assets.find((item) => item.id === id); const job = jobs.findLast((item) => item.asset_id === id);
        const ongoing = job && ["queued", "running", "cancelling"].includes(job.status);
        const status = asset?.installed ? "Installed" : ongoing ? job.status : job?.status === "error" ? "Download failed" : asset ? "Available to download" : "Update or connect the pod image";
        return <li key={id}><div className="pod-model-row"><span><strong>{label}</strong><small>{status}</small></span>{asset && !asset.installed && <button type="button" className="secondary" disabled={Boolean(pending) || Boolean(ongoing) || !asset.has_url} onClick={() => void download(id)}>Download</button>}</div>
          {ongoing && <div><progress aria-label={`${label} download progress`} {...(job.total > 0 ? { max: job.total, value: Math.min(job.bytes, job.total) } : {})} /><small>{(job.bytes / 1e9).toFixed(1)} GB{job.total > 0 ? ` / ${(job.total / 1e9).toFixed(1)} GB` : " downloaded"}</small></div>}{job?.error && !asset?.installed && <small role="alert">{job.error}</small>}</li>;
      })}</ul></details>)}
  </article>;
}
