"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import PodResources from "./pod-resources";
import VideoCaptionEditor from "./video-caption-editor";
import MediaPicker from "./media-picker";
import { h3Resolutions } from "@/lib/h3-resolution.mjs";
import { loraFitsStage } from "@/lib/h3-image-lora.mjs";
import { activeLoras } from "@/lib/h3-loras.mjs";
import { parseWeights, planLookTest, lookTestRenders } from "@/lib/look-test.mjs";
import { chooseReferenceViews } from "@/lib/reference-views.mjs";
import styles from "./h3-studio.module.css";

type Character = { id: string; name: string; assetId?: string; image?: string; preserveDetails?: string };
type SceneLoras = { loras: { stage: "still" | "video"; asset_id: string; weight: number; bypassed?: boolean }[]; still_bypassed: boolean; video_bypassed: boolean };
type Scene = { id: string; name: string; prompt?: string; lora_settings?: SceneLoras | null };
type Lora = { id: string; name: string; default_weight?: number | null; lora_type?: string };
type LoraRow = { id: string; stage: "still" | "video"; asset_id: string; weight: string; bypassed?: boolean };
type CinemaShot = { scene_id: string; direction: string; seconds: number; clothing: string };
type Resolution = keyof typeof h3Resolutions;
const qualitySteps = [["standard", "Draft", "Fast test. Rough detail, small first frame."], ["low", "Low", "Quick and usable for checking motion."], ["medium", "Medium", "Balanced for most clips."], ["good", "Good", "Sharper detail, still reasonably fast."], ["high", "High", "Recommended. Full-detail video and first frame."], ["max", "Max", "Slowest. Most detail; needs the most GPU memory."]] as const;

type PassProgress = {
  total: number;
  done: string[];
  nodeType: string | null;
  connected: boolean;
  nodeStartedAt?: number | null;
  nodeTimings?: { node: string; type?: string; started_at: number; ended_at: number }[];
  step?: { value: number; total: number; firstValue: number; firstAt: number; at: number } | null;
};
type Shot = {
  character_id: string;
  brief: string;
  seconds: number;
  quality: Resolution;
  still_resolution?: Resolution;
  references?: string[];
  reference_limit?: 1 | 2 | 9;
  seed?: number;
  still_only: boolean;
  auto_caption?: boolean;
  long_scene?: { segment_directions: string[] };
  cinema?: { shots: CinemaShot[] };
  caption_provider?: "auto" | "openai";
  audio_direction?: string;
  first_frame_id?: string;
  still_quality?: "fast" | "full";
  still_method?: "swap" | "replacement" | "original";
  phone_finish?: boolean;
  video_finish?: boolean;
  comparison?: { group: string; variant: "clean" | "selected" };
  loras: { stage: string; asset_id: string; weight: number }[];
};
type Job = {
  id: string;
  status: string;
  stage: string;
  cancel_requested?: number;
  can_cancel?: boolean;
  can_retry?: boolean;
  error?: string;
  created_at: string;
  updated_at: string;
  payload: Shot;
  result?: { frame_id?: string; progress_stage?: string; caption_notice?: string; prompts?: { still: string; video: string; provider?: string };
    render_progress?: { still?: PassProgress; video?: PassProgress }; planned_video_nodes?: number; render_started_at?: number;
    stage_timings?: { stage: string; started_at: number; ended_at: number }[]; pod_message?: { text: string; at: string };
    long_scene?: { current_index: number; segments: { asset_id: string; end_frame_id: string; done: boolean; still_prompt?: string; video_prompt?: string; effective_directions?: { image: string; video: string } }[] } };
};

async function request(url: string, body?: object) {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed.");
  return data;
}

const nodeLabels: Record<string, [string, string, string]> = {
  UNETLoader: ["Load model", "Load the H3 generation model into memory.", "Getting the model ready."],
  CLIPLoader: ["Load text encoder", "Load the model that reads your prompt.", "Getting ready to read your prompt."],
  VAELoader: ["Load decoder", "Load the component that converts model data to pixels or sound.", "Getting the decoder ready."],
  LoadImage: ["Load image", "Read a reference image from the pod.", "Opening your image."],
  MiniMaxH3ReferenceToVideo: ["Prepare references", "Encode the prompt and reference images for the opening frame.", "Looking at your reference pictures."],
  MiniMaxH3ImageToVideo: ["Prepare motion", "Encode the opening frame and the video prompt.", "Getting your picture ready to move."],
  CLIPTextEncode: ["Encode text", "Convert prompt text to model instructions.", "Reading the prompt."],
  MiniMaxH3SigmaShift: ["Set sampling schedule", "Set how the model removes noise across steps.", "Getting ready to draw."],
  LoraLoaderModelOnly: ["Apply LoRA", "Load a selected adapter and its strength.", "Adding your chosen LoRA."],
  KSampler: ["Sample", "Refine the image or video with each denoising step.", "Drawing your scene."],
  VAEDecode: ["Decode image", "Turn the model output into visible frames.", "Turning the render into pictures."],
  VAEDecodeAudio: ["Decode audio", "Turn the audio output into sound.", "Making the sound."],
  ImageFromBatch: ["Keep opening frame", "Take the first image from the rendered frames.", "Picking the first picture."],
  CreateVideo: ["Assemble video", "Combine the frames and sound into a clip.", "Putting the pictures and sound together."],
  SaveVideo: ["Save clip", "Write the finished video file on the pod.", "Saving your video."],
  SaveImage: ["Save image", "Write the finished image on the pod.", "Saving your picture."],
};

function elapsedLabel(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`
    : seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function jobDate(value?: string) {
  return value ? Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`) : NaN;
}

function JobProgress({ job, history }: { job: Job; history: Job[] }) {
  const [now, setNow] = useState(Date.now);
  const active = job.status === "queued" || job.status === "running";
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const complete = job.status === "complete";
  const stage = job.stage;
  const still = job.result?.render_progress?.still;
  const video = job.result?.render_progress?.video;
  const pass = /(?:Submitted|Rendering|Queued on ComfyUI|Checking missing ComfyUI prompt)/.test(stage) ? (/H3 video/i.test(stage) ? video : still) : undefined;
  const total = (still?.total ?? 0) + (video?.total ?? job.result?.planned_video_nodes ?? 0);
  const done = (still?.done.length ?? 0) + (video?.done.length ?? 0);
  const countIsPartial = !job.payload.still_only && !job.payload.first_frame_id && !video && !job.result?.planned_video_nodes;
  const step = pass?.connected ? pass.step : undefined;
  const node = pass?.connected && pass.nodeType ? nodeLabels[pass.nodeType] ?? [pass.nodeType, "ComfyUI is running this node.", "Working on your render."] : null;
  const started = job.result?.render_started_at ?? jobDate(job.created_at);
  const elapsed = (active ? now : jobDate(job.updated_at)) - started;
  const estimates = history.filter((item) => item.status === "complete" && item.result?.render_started_at && item.id !== job.id
    && item.payload.still_only === job.payload.still_only && Boolean(item.payload.first_frame_id) === Boolean(job.payload.first_frame_id)
    && (!job.payload.still_only || (item.payload.still_quality ?? "fast") === (job.payload.still_quality ?? "fast"))
    && (item.payload.long_scene?.segment_directions.length ?? 0) === (job.payload.long_scene?.segment_directions.length ?? 0)
    && !item.payload.cinema && !job.payload.cinema
    && item.payload.quality === job.payload.quality && (item.payload.still_resolution ?? item.payload.quality) === (job.payload.still_resolution ?? job.payload.quality)
    && (job.payload.still_only || item.payload.seconds === job.payload.seconds)
    && item.payload.references?.length === job.payload.references?.length && item.payload.loras?.length === job.payload.loras?.length)
    .map((item) => jobDate(item.updated_at) - item.result!.render_started_at!).filter((time) => time > 0).sort((a, b) => a - b);
  const remaining = estimates.length ? estimates[Math.floor(estimates.length / 2)] - elapsed : NaN;
  const nodeRemaining = step && step.value > step.firstValue && step.value < step.total
    ? (step.at - step.firstAt) / (step.value - step.firstValue) * (step.total - step.value) - Math.max(0, now - step.at) : NaN;
  const eta = job.status === "queued" ? "Waiting in queue" : remaining > 0 ? `~${elapsedLabel(remaining)}` : "Estimating…";
  const message = node?.[2] ?? (complete ? (job.payload.still_only ? "Your first frame is ready." : "Your video is ready.")
    : job.status === "queued" ? "Waiting for your turn." : job.status === "cancelled" ? "Generation cancelled."
    : job.status === "failed" ? "The render stopped." : job.cancel_requested ? "Stopping your render."
    : /download|saving|encoding/i.test(stage) ? "Bringing your render back to the studio."
    : /upload/i.test(stage) ? "Sending your pictures and settings to the pod."
    : /caption/i.test(stage) ? "Adding a caption to your video."
    : pass ? (pass.connected ? "Getting the next node ready." : "Waiting for live updates from the pod.")
    : "Getting your render ready.");
  return <div className={styles.progressPanel} data-status={job.status}>
    {job.result?.long_scene && <p className={styles.segmentProgress}><strong>{job.payload.cinema ? "Cinema" : "Long scene"}</strong> · {job.result.long_scene.segments.filter((segment) => segment.done).length} / {job.result.long_scene.segments.length} {job.payload.cinema ? "shots" : "segments"} complete{active && ` · working on ${job.payload.cinema ? "shot" : "segment"} ${Math.min(job.result.long_scene.current_index + 1, job.result.long_scene.segments.length)}`}</p>}
    <div className={styles.progressHeader}><strong>{job.payload.long_scene || job.payload.cinema ? "Current shot progress" : "Overall progress"}</strong><span>{total ? `${done} / ${total} nodes · ${countIsPartial ? "opening frame" : "completed"}` : complete ? "Completed" : "Preparing workflow"}</span></div>
    <progress className={styles.progressBar} aria-label="Overall node progress" value={total ? done : complete ? 1 : active && job.status !== "queued" ? undefined : 0} max={total || 1} />
    <div className={styles.nodeDetail}><strong>{node?.[0] ?? stage}</strong>{node && <span>{node[1]}</span>}</div>
    <div className={styles.progressHeader}><strong>Current node</strong><span>{step ? `${step.value} / ${step.total} steps` : pass && active ? "Waiting for step data" : "—"}</span></div>
    <progress className={`${styles.progressBar} ${styles.nodeBar}`} aria-label="Current node progress" max={step?.total || 1} value={step?.value ?? (pass && active ? undefined : 0)} />
    <p className={styles.progressMessage} role="status">{message}</p>
    <dl className={styles.timing}>
      <div><dt>{job.status === "queued" ? "Time in queue" : "Elapsed"}</dt><dd>{Number.isFinite(elapsed) ? elapsedLabel(elapsed) : "—"}</dd></div>
      {active && <div><dt>Job ETA</dt><dd title="Estimated from similar completed renders">{eta}</dd></div>}
      {nodeRemaining > 0 && <div><dt>Node ETA</dt><dd>~{elapsedLabel(nodeRemaining)}</dd></div>}
      {pass?.nodeStartedAt && active && <div><dt>Current node</dt><dd>{elapsedLabel(now - pass.nodeStartedAt)}</dd></div>}
    </dl>
    {active && job.result?.pod_message && <p className={styles.previewNote}>Recent pod activity · {job.result.pod_message.text}</p>}
    {(job.result?.stage_timings?.length || still?.nodeTimings?.length || video?.nodeTimings?.length) ? <details className={styles.promptDetails}><summary>Recorded stage and node times</summary>
      {job.result?.stage_timings?.map((timing, index) => <p className={styles.previewNote} key={`${timing.started_at}-${index}`}>{timing.stage} · {elapsedLabel(timing.ended_at - timing.started_at)}</p>)}
      {([still, video] as const).flatMap((renderPass, passIndex) => (renderPass?.nodeTimings || []).map((timing, index) => <p className={styles.previewNote} key={`${passIndex}-${index}-${timing.started_at}`}>{passIndex === 0 ? "Opening frame" : "Video"} · {nodeLabels[timing.type || ""]?.[0] || timing.type || `Node ${timing.node}`} · {elapsedLabel(timing.ended_at - timing.started_at)}</p>))}
    </details> : null}
    {job.error && <p className={styles.problem} role="alert">{job.error}</p>}
  </div>;
}

export default function H3Studio({ initialCharacterId, characters, loras, userId, cinemaOnly = false }: {
  initialCharacterId: string;
  characters: Character[];
  loras: Lora[];
  userId: string;
  cinemaOnly?: boolean;
}) {
  const [characterId, setCharacterId] = useState(initialCharacterId);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [sceneId, setSceneId] = useState("");
  const [sceneAsset, setSceneAsset] = useState("");
  const [sceneUrl, setSceneUrl] = useState("");
  const [brief, setBrief] = useState("");
  const [audioDirection, setAudioDirection] = useState("");
  const [suggestingChange, setSuggestingChange] = useState(false);
  const [phoneFinish, setPhoneFinish] = useState(true);
  const [videoFinish, setVideoFinish] = useState(false);
  const [lastChange, setLastChange] = useState("");
  const [quality, setQuality] = useState<Resolution>("high");
  const [stillResolution, setStillResolution] = useState<Resolution | "match">("match");
  const [seconds, setSeconds] = useState("5");
  const [referenceLimit, setReferenceLimit] = useState<1 | 2 | 9>(2);
  const [stillQuality, setStillQuality] = useState<"fast" | "full">("full");
  const [stillMethod, setStillMethod] = useState<"swap" | "replacement" | "original">("swap");
  const [useIdentityDetails, setUseIdentityDetails] = useState(false);
  const [firstFrameId, setFirstFrameId] = useState("");
  const [firstFrameName, setFirstFrameName] = useState("");
  const [firstFrameUrl, setFirstFrameUrl] = useState("");
  const [referenceMode, setReferenceMode] = useState<"identity_pair" | "front_back" | "four_views" | "all">("identity_pair");
  const [manualReferences, setManualReferences] = useState<string[]>([]);
  const [referenceData, setReferenceData] = useState<{ references: { character_id: string; asset_id: string }[]; labels: { character_id: string; asset_id: string; view: string; preferred: number }[] }>({ references: [], labels: [] });
  const [referencesLoaded, setReferencesLoaded] = useState(false);
  const [seed, setSeed] = useState("");
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftWarning, setDraftWarning] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [suggestingAudio, setSuggestingAudio] = useState(false);
  const [loraRows, setLoraRows] = useState<LoraRow[]>([]);
  const [batchWeights, setBatchWeights] = useState("0.4, 0.6, 0.8, 1.0");
  const [batchScenes, setBatchScenes] = useState<string[]>([]);
  const [batchStatus, setBatchStatus] = useState("");
  const [bypass, setBypass] = useState({ still: true, video: false });
  const [longScene, setLongScene] = useState(false);
  const cinema = cinemaOnly;
  const draftKey = `character-studio:${cinema ? "cinema-draft" : "h3-draft"}:${userId}`;
  const [cinemaShots, setCinemaShots] = useState<CinemaShot[]>([{ scene_id: "", direction: "", seconds: 5, clothing: "" }, { scene_id: "", direction: "", seconds: 5, clothing: "" }]);
  const [selectedShot, setSelectedShot] = useState(0);
  const [suggestingShot, setSuggestingShot] = useState<number | null>(null);
  const [segmentDirections, setSegmentDirections] = useState(["", "", ""]);
  const [planningScene, setPlanningScene] = useState(false);
  const [sceneLoraStatus, setSceneLoraStatus] = useState("");
  const nextLoraId = useRef(0);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [jobId, setJobId] = useState("");
  const queueRevision = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [media, setMedia] = useState<{ id: string; url: string }[]>([]);
  const [error, setError] = useState("");
  const [trackingError, setTrackingError] = useState("");
  const [busy, setBusy] = useState(false);
  const [autoCaption, setAutoCaption] = useState<boolean>();
  const [captionProvider, setCaptionProvider] = useState<"auto" | "openai">("auto");
  const job = jobs.find((item) => item.id === jobId) || jobs[0] || null;
  const character = characters.find(({ id }) => id === characterId) || characters[0];
  const frame = job?.result?.frame_id || job?.payload.first_frame_id;
  const video = job?.status === "complete" && !job.payload.still_only ? job.id : undefined;
  const running = job?.status === "queued" || job?.status === "running";
  const captionOutput = autoCaption ?? false;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey) || (cinema ? localStorage.getItem(`character-studio:h3-draft:${userId}`) : null);
      if (raw) {
        const saved = JSON.parse(raw);
        if (!initialCharacterId && typeof saved.characterId === "string") setCharacterId(saved.characterId);
        if (typeof saved.brief === "string") setBrief(saved.brief.slice(0, 2000));
        if (typeof saved.audioDirection === "string") setAudioDirection(saved.audioDirection.slice(0, 800));
        if (typeof saved.sceneId === "string") setSceneId(saved.sceneId);
        if (typeof saved.sceneAsset === "string") setSceneAsset(saved.sceneAsset);
        if (saved.replacementDefaultsVersion === 1 && saved.quality in h3Resolutions) setQuality(saved.quality);
        if (saved.replacementDefaultsVersion === 1 && saved.stillResolution in h3Resolutions) setStillResolution(saved.stillResolution);
        if (["2", "5", "10"].includes(saved.seconds)) setSeconds(saved.seconds);
        if (saved.replacementDefaultsVersion === 1 && [1, 2, 9].includes(saved.referenceLimit)) setReferenceLimit(saved.referenceLimit);
        if (["fast", "full"].includes(saved.stillQuality)) setStillQuality(saved.stillQuality);
        if (saved.replacementDefaultsVersion === 1 && ["swap", "replacement", "original"].includes(saved.stillMethod)) setStillMethod(saved.stillMethod);
        if (saved.replacementDefaultsVersion === 1 && typeof saved.useIdentityDetails === "boolean") setUseIdentityDetails(saved.useIdentityDetails);
        if (typeof saved.firstFrameId === "string") setFirstFrameId(saved.firstFrameId);
        if (typeof saved.firstFrameName === "string") setFirstFrameName(saved.firstFrameName.slice(0, 200));
        if (saved.replacementDefaultsVersion === 1 && ["identity_pair", "front_back", "four_views", "all"].includes(saved.referenceMode)) setReferenceMode(saved.referenceMode);
        if (saved.replacementDefaultsVersion === 1 && Array.isArray(saved.manualReferences)) setManualReferences(saved.manualReferences.filter((id: unknown) => typeof id === "string").slice(0, 50));
        if (typeof saved.seed === "string" && /^(|\d{1,10})$/.test(saved.seed)) setSeed(saved.seed);
        if (typeof saved.autoCaption === "boolean") setAutoCaption(saved.autoCaption);
        if (saved.captionProvider === "openai") setCaptionProvider("openai");
        if (typeof saved.longScene === "boolean") setLongScene(saved.longScene);
        if (Array.isArray(saved.cinemaShots) && saved.cinemaShots.length >= 2 && saved.cinemaShots.length <= 6 && saved.cinemaShots.every((shot: CinemaShot) => shot && typeof shot.scene_id === "string" && typeof shot.direction === "string" && typeof shot.clothing === "string" && [2, 5, 10].includes(shot.seconds))) setCinemaShots(saved.cinemaShots.map((shot: CinemaShot) => ({ ...shot, direction: shot.direction.slice(0, 800), clothing: shot.clothing.slice(0, 500) })));
        if (Array.isArray(saved.segmentDirections) && saved.segmentDirections.length >= 2 && saved.segmentDirections.length <= 6 && saved.segmentDirections.every((value: unknown) => typeof value === "string")) setSegmentDirections(saved.segmentDirections.map((value: string) => value.slice(0, 500)));
        if (saved.bypass && typeof saved.bypass.still === "boolean" && typeof saved.bypass.video === "boolean") setBypass({ ...saved.bypass, still: saved.replacementDefaultsVersion === 1 ? saved.bypass.still : true });
        if (Array.isArray(saved.loras)) {
          const rows: LoraRow[] = saved.loras.slice(0, 8).filter((row: LoraRow) => row && ["still", "video"].includes(row.stage) && typeof row.asset_id === "string" && typeof row.weight === "string")
            .map((row: LoraRow, index: number) => ({ ...row, id: String(index + 1) }));
          nextLoraId.current = rows.length;
          setLoraRows(rows);
        }
      }
    } catch { setDraftWarning("This browser could not restore your saved draft."); }
    setDraftLoaded(true);
  }, [userId, initialCharacterId, draftKey, cinema]);
  useEffect(() => {
    if (!draftLoaded) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ replacementDefaultsVersion: 1, characterId, brief, audioDirection, sceneId, sceneAsset, quality, stillResolution, seconds, referenceLimit, stillQuality, stillMethod, useIdentityDetails, firstFrameId, firstFrameName, referenceMode, manualReferences, seed, autoCaption, captionProvider, loras: loraRows, bypass, longScene, segmentDirections, cinemaShots }));
      setDraftWarning("");
    } catch { setDraftWarning("This browser couldn't save your generation draft."); }
  }, [draftLoaded, draftKey, characterId, brief, audioDirection, sceneId, sceneAsset, quality, stillResolution, seconds, referenceLimit, stillQuality, stillMethod, useIdentityDetails, firstFrameId, firstFrameName, referenceMode, manualReferences, seed, autoCaption, captionProvider, loraRows, bypass, longScene, segmentDirections, cinemaShots]);
  useEffect(() => {
    if (!firstFrameId) { setFirstFrameUrl(""); return; }
    let active = true;
    void request("/api/media/sign", { ids: [firstFrameId] }).then((items) => { if (active) setFirstFrameUrl(items[0]?.url || ""); }).catch(() => { if (active) setFirstFrameUrl(""); });
    return () => { active = false; };
  }, [firstFrameId]);
  useEffect(() => {
    let active = true;
    setReferencesLoaded(false);
    const refresh = () => void request("/api/character-references").then((data) => { if (active) { setReferenceData({ references: data.references || [], labels: data.labels || [] }); setReferencesLoaded(true); } }).catch(() => { if (active) { setReferencesLoaded(false); setError("Could not load character references. Reload the page to try again."); } });
    refresh();
    window.addEventListener("studio-references-changed", refresh);
    return () => { active = false; window.removeEventListener("studio-references-changed", refresh); };
  }, [character?.id]);
  useEffect(() => {
    if (!sceneAsset) { setSceneUrl(""); return; }
    let active = true;
    void request("/api/media/sign", { ids: [sceneAsset] }).then((items) => { if (active) setSceneUrl(items[0]?.url || ""); })
      .catch(() => { if (active) setSceneUrl(""); });
    return () => { active = false; };
  }, [sceneAsset]);

  useEffect(() => {
    void request("/api/scene-library").then((data) => setScenes(data.categories)).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      if (document.hidden) { if (active) timer = setTimeout(refresh, 2500); return; }
      try {
        const revision = queueRevision.current;
        const { jobs: current } = await request("/api/jobs?list=1");
        if (!active) return;
        if (revision === queueRevision.current) setJobs(current);
        setLoaded(true);
        setTrackingError("");
      } catch (e) {
        if (active) setTrackingError((e as Error).message);
      }
      if (active) timer = setTimeout(refresh, 2500);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const segmentIds = job?.result?.long_scene?.segments.filter((segment) => segment.done).map((segment) => segment.asset_id).join(",") || "";
  const comparisonJobs = job?.payload.comparison ? jobs.filter((item) => item.payload.comparison?.group === job.payload.comparison?.group) : [];
  const comparisonFrameIds = comparisonJobs.map((item) => item.result?.frame_id).filter(Boolean).join(",");
  useEffect(() => {
    const ids = [...new Set([frame, video, ...segmentIds.split(","), ...comparisonFrameIds.split(",")].filter(Boolean))];
    if (!ids.length) return;
    let active = true;
    void request("/api/media/sign", { ids }).then((items) => {
      if (active) setMedia(items);
    }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [frame, video, segmentIds, comparisonFrameIds]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!character) return;
    const form = new FormData(event.currentTarget);
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    await queue({
      character_id: character.id,
      category_id: cinema ? undefined : form.get("scene") || undefined,
      scene_asset_id: cinema ? undefined : sceneAsset || undefined,
      brief: form.get("brief"), quality, still_resolution: stillResolution === "match" ? undefined : stillResolution, seconds: Number(seconds),
      reference_limit: referenceLimit, reference_mode: referenceMode, reference_ids: validManual.length ? validManual : undefined, seed: seed === "" ? undefined : Number(seed),
      still_only: action === "still" || action === "compare", still_quality: action === "compare" ? "full" : stillQuality,
      still_method: cinema ? "original" : stillMethod,
      phone_finish: !cinema && stillMethod === "swap" && phoneFinish,
      video_finish: !cinema && videoFinish,
      use_identity_details: useIdentityDetails,
      compare_stills: action === "compare", first_frame_id: !cinema && action === "auto" && firstFrameId ? firstFrameId : undefined,
      auto_caption: captionOutput,
      caption_provider: captionProvider,
      audio_direction: audioDirection,
      long_scene: !cinema && longScene && action !== "still" && action !== "compare" ? { segment_directions: segmentDirections } : undefined,
      cinema: cinema && action !== "still" ? { shots: cinemaShots } : undefined,
      loras: cinema ? [] : activeLoras(loraRows, bypass),
    });
  }

  async function planLongScene() {
    setPlanningScene(true);
    setError("");
    try {
      const result = await request("/api/long-scene-suggestion", { brief, sceneId: sceneId || undefined, count: segmentDirections.length, seconds: Number(seconds) });
      setSegmentDirections(result.directions);
    } catch (e) { setError((e as Error).message); }
    finally { setPlanningScene(false); }
  }

  async function saveSceneLoras() {
    if (!sceneId) return;
    if (loraRows.some((row) => !row.asset_id || !loras.some((item) => item.id === row.asset_id) || row.weight.trim() === "" || !Number.isFinite(Number(row.weight)) || Math.abs(Number(row.weight)) > 2)) {
      setSceneLoraStatus("Choose an available LoRA and valid weight for every row before saving.");
      return;
    }
    const settings: SceneLoras = { loras: loraRows.map(({ stage, asset_id, weight, bypassed }) => ({ stage, asset_id, weight: Number(weight), bypassed: Boolean(bypassed) })), still_bypassed: bypass.still, video_bypassed: bypass.video };
    setBusy(true);
    setSceneLoraStatus("");
    try {
      await request("/api/scene-library", { action: "save_loras", categoryId: sceneId, settings });
      setScenes((items) => items.map((scene) => scene.id === sceneId ? { ...scene, lora_settings: settings } : scene));
      setSceneLoraStatus("LoRA selection saved to this scene.");
    } catch (e) { setSceneLoraStatus((e as Error).message); }
    finally { setBusy(false); }
  }

  function loadSceneLoras() {
    const settings = scenes.find((scene) => scene.id === sceneId)?.lora_settings;
    if (!settings) return;
    setLoraRows(settings.loras.map((row) => ({ ...row, weight: String(row.weight), id: String(++nextLoraId.current) })));
    setBypass({ still: settings.still_bypassed, video: settings.video_bypassed });
    setSceneLoraStatus("Saved scene LoRAs loaded. You can still change them before generating.");
  }

  async function suggestChange() {
    setSuggestingChange(true);
    setError("");
    try {
      const result = await request("/api/swap-variation", { sceneId: sceneId || undefined, current: brief });
      const change = String(result.suggestion);
      setBrief((current) => (lastChange && current.includes(lastChange) ? current.replace(lastChange, change) : [current.trim(), change].filter(Boolean).join(current.trim() ? ". " : "")).slice(0, 2000));
      setLastChange(change);
    } catch (e) { setError((e as Error).message); }
    finally { setSuggestingChange(false); }
  }
  async function suggestScene() {
    if (!character) return;
    setSuggesting(true);
    setError("");
    try {
      const result = await request("/api/scene-suggestion", { characterId: character.id, sceneId: cinema ? undefined : sceneId || undefined, draft: brief, seconds: Number(seconds), scope: cinema ? "cinema" : "shot" });
      setBrief(result.suggestion.slice(0, 2000));
    } catch (e) { setError((e as Error).message); }
    finally { setSuggesting(false); }
  }

  async function suggestAudio() {
    setSuggestingAudio(true);
    setError("");
    try {
      const result = await request("/api/audio-suggestion", { brief, audio: audioDirection, sceneId: cinema ? undefined : sceneId || undefined });
      setAudioDirection(result.suggestion.slice(0, 800));
    } catch (e) { setError((e as Error).message); }
    finally { setSuggestingAudio(false); }
  }

  async function suggestCinemaShot(index: number) {
    const shot = cinemaShots[index];
    if (!shot?.scene_id) { setError("Choose a scene for this shot first."); return; }
    setSuggestingShot(index);
    setError("");
    try {
      const result = await request("/api/cinema-shot-suggestion", { sceneId: shot.scene_id, overall: brief, direction: shot.direction, seconds: shot.seconds, clothing: shot.clothing });
      setCinemaShots((items) => items.map((item, i) => i === index ? { ...item, direction: result.suggestion.slice(0, 800) } : item));
    } catch (e) { setError((e as Error).message); }
    finally { setSuggestingShot(null); }
  }

  // Queues a whole look test in one click: for each chosen scene, one comparison (clean vs. with
  // the LoRA at the first weight) and then one first frame per remaining weight. Seed, scene image,
  // references and every other setting are identical, so the weight is the only thing that changes,
  // and the clean baseline is rendered once per scene instead of once per weight.
  async function queueLookTest() {
    setError("");
    setBatchStatus("");
    const row = loraRows.find((item) => item.stage === "still" && item.asset_id && !item.bypassed);
    if (!character) return setError("Choose a character first.");
    if (!row) return setError("Add an opening-frame LoRA row first. Its weight is the one the test varies.");
    let steps;
    try {
      const sharedSeed = seed === "" ? Math.floor(Math.random() * 2147483646) : Number(seed);
      const others = activeLoras(loraRows, { still: false, video: true }).filter((item: { stage: string }) => item.stage === "still");
      steps = planLookTest({ sceneIds: batchScenes, weights: parseWeights(batchWeights), assetId: row.asset_id, others, seed: sharedSeed });
    } catch (e) {
      return setError((e as Error).message);
    }
    const total = lookTestRenders(steps);
    if (!window.confirm(`This queues ${total} first-frame renders on the pod (one clean baseline per scene, then one per weight). Continue?`)) return;
    setBusy(true);
    let queued = 0;
    try {
      for (const step of steps) {
        const payload = {
          character_id: character.id, category_id: step.scene, brief, quality,
          still_resolution: stillResolution === "match" ? undefined : stillResolution, seconds: Number(seconds),
          reference_limit: referenceLimit, reference_mode: referenceMode, reference_ids: validManual.length ? validManual : undefined, seed: step.seed,
          still_only: true, still_quality: "full" as const, still_method: "swap" as const, phone_finish: phoneFinish, video_finish: false,
          use_identity_details: useIdentityDetails, compare_stills: step.compare, auto_caption: false, caption_provider: captionProvider, audio_direction: "",
          loras: step.loras,
        };
        const result = await request("/api/jobs", { kind: "h3", payload });
        const nextJobs: Job[] = Array.isArray(result.jobs) ? result.jobs : [result];
        queued += nextJobs.length;
        queueRevision.current++;
        setJobs((items) => [...nextJobs, ...items.filter((item) => !nextJobs.some((next) => item.id === next.id))]);
        setBatchStatus(`Queued ${queued} of ${total} renders…`);
      }
      setBatchStatus(`Queued ${queued} renders on seed ${steps[0].seed}. Stop the pod when they finish.`);
    } catch (e) {
      setError(`${(e as Error).message} (${queued} of ${total} renders were queued before this stopped.)`);
    } finally {
      setBusy(false);
    }
  }

  async function queue(payload: object) {
    setError("");
    setBusy(true);
    try {
      const result = await request("/api/jobs", { kind: "h3", payload });
      const nextJobs: Job[] = Array.isArray(result.jobs) ? result.jobs : [result];
      queueRevision.current++;
      setJobs((items) => [...nextJobs, ...items.filter((item) => !nextJobs.some((next) => item.id === next.id))]);
      setJobId(nextJobs[0].id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function cancelGeneration() {
    if (!job) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/jobs", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: job.id }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Could not cancel generation.");
      queueRevision.current++;
      setJobs((items) => items.map((item) => item.id === result.job.id ? { ...item, ...result.job } : item));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function retryGeneration() {
    if (!job) return;
    setError("");
    setBusy(true);
    try {
      const next = await request("/api/jobs", { kind: "retry_render", payload: { id: job.id } });
      queueRevision.current++;
      setJobs((items) => items.map((item) => item.id === next.id ? { ...item, ...next } : item));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const videoUrl = media.find(({ id }) => id === video)?.url;
  const frameUrl = media.find(({ id }) => id === frame)?.url;
  const preview = job?.status === "complete" && job.payload.still_only ? job : null;
  const disabled = busy || suggesting || suggestingAudio || planningScene || suggestingShot !== null || !loaded || !draftLoaded || !referencesLoaded;
  const availableRefs = [...new Set([character?.assetId, ...referenceData.references.filter((item) => item.character_id === character?.id).map((item) => item.asset_id)].filter((id): id is string => Boolean(id)))];
  const refLabels = referenceData.labels.filter((item) => item.character_id === character?.id);
  const validManual = manualReferences.filter((id) => availableRefs.includes(id));
  const refChoice = chooseReferenceViews(availableRefs, refLabels, referenceMode, validManual);
  return <section className={styles.studio} aria-labelledby="generation-heading">
    <header className={styles.hero}>
      <h1 id="generation-heading">{cinema ? "Cinema" : "Generation studio"}</h1>
      <p>{cinema ? "Plan your sequence with saved scenes, then render each shot in order." : "Cast your character, set the scene, and watch your shot take shape."}</p>
      {job && <a className={styles.jumpToProgress} href="#render-progress">View render progress ↓</a>}
    </header>
    {cinema && <section className={styles.timeline} aria-label="Cinema timeline">
      <div className={styles.timelineHeader}><div><strong>Your timeline</strong><p>Hard cuts · {cinemaShots.reduce((sum, shot) => sum + shot.seconds, 0)} seconds</p></div><span>{cinemaShots.length} shots</span></div>
      <div className={styles.timelineTrack}>{cinemaShots.map((shot, index) => <button type="button" className={styles.timelineShot} aria-pressed={selectedShot === index} onClick={() => setSelectedShot(index)} key={index} style={{ flexGrow: shot.seconds }}><span>SHOT {String(index + 1).padStart(2, "0")}</span><strong>{scenes.find((scene) => scene.id === shot.scene_id)?.name || "Choose a scene"}</strong><small>{shot.seconds}s · {shot.direction.trim() || "Add a direction"}</small></button>)}<button type="button" className={styles.timelineAdd} disabled={disabled || cinemaShots.length >= 6} onClick={() => { setSelectedShot(cinemaShots.length); setCinemaShots((items) => [...items, { scene_id: "", direction: "", seconds: 5, clothing: "" }]); }}>＋ Add shot</button></div>
    </section>}
    <div className={styles.layout}>
      <form className={styles.card} onSubmit={submit}>
        <h2>{cinema ? "Direct your film" : "Direct the shot"}</h2>
        {draftWarning && <p className={styles.problem} role="status">{draftWarning}</p>}
        <div className={`${styles.cast} ${cinema ? styles.cinemaCast : ""}`}>
          <div className={styles.portrait}>{character?.image
            ? <img src={character.image} alt="" />
            : <span aria-hidden="true">◇</span>}</div>
            <label className={styles.characterField}>Character<select value={character?.id || ""} onChange={(event) => { setCharacterId(event.target.value); setManualReferences([]); }}>
              {!characters.length && <option value="">Create a character first</option>}
              {characters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            {!cinema && <label className={styles.sceneField}>Scene<select name="scene" value={sceneId} disabled={suggesting || suggestingAudio || planningScene} onChange={(event) => { setSceneId(event.target.value); setSceneAsset(""); setSceneUrl(""); setSceneLoraStatus(""); }}><option value="">No scene · use the prompt</option>
              {scenes.map((scene) => <option key={scene.id} value={scene.id}>{scene.name}</option>)}
            </select></label>}
        </div>
        {!cinema && sceneUrl && <div><img src={sceneUrl} alt="Selected scene reference" style={{ width: 110, maxHeight: 110, objectFit: "cover", borderRadius: 10 }} /><small> This scene image will be used for generation.</small></div>}
        {!cinema && sceneId && scenes.find((item) => item.id === sceneId)?.prompt && <details className={styles.scenePrompt}><summary>Saved scene prompt</summary><p>{scenes.find((item) => item.id === sceneId)?.prompt}</p></details>}
        {!cinema && sceneId && !scenes.find((item) => item.id === sceneId)?.prompt && <p className={styles.previewNote}>This scene has no saved prompt. You can add one in the Scene library.</p>}
        <label>{cinema ? "Overall prompt (optional)" : "Shot direction (optional)"}<textarea name="brief" rows={4} maxLength={2000} value={brief} disabled={suggesting || suggestingAudio || planningScene || suggestingShot !== null} onChange={(event) => setBrief(event.target.value)} placeholder="She turns toward the camera as the city lights flicker on." /></label>
        <button type="button" className={`secondary ${styles.suggest}`} disabled={!character || disabled} onClick={() => void suggestScene()}>{suggesting ? "DeepSeek is writing…" : cinema ? "Suggest overall prompt" : "Suggest shot direction"}</button>
        {!cinema && stillMethod === "swap" && <button type="button" className={`secondary ${styles.suggest}`} disabled={!character || disabled || suggestingChange} title="Adds a subtle change, such as expression or gaze, so repeat frames differ slightly" onClick={() => void suggestChange()}>{suggestingChange ? "DeepSeek is thinking…" : "✧ Suggest a small change"}</button>}
        <details className={styles.advanced}>
          <summary>Sound direction (optional)</summary>
          <p className={styles.previewNote}>Describe ambience, movement and non-verbal sounds. Leave blank for subtle, scene-appropriate audio. Put any spoken dialogue in the shot direction.</p>
          <label>Soundscape<textarea rows={3} maxLength={800} value={audioDirection} disabled={disabled} onChange={(event) => setAudioDirection(event.target.value)} placeholder="Soft room ambience, light footsteps and fabric movement." /></label>
          <button type="button" className={`secondary ${styles.suggest}`} disabled={disabled} onClick={() => void suggestAudio()}>{suggestingAudio ? "DeepSeek is planning the sound…" : "Suggest sound direction"}</button>
          <small className={styles.queueNote}>Suggestions use DeepSeek credits and replace this field.</small>
        </details>
        <fieldset className={styles.qualitySettings}>
          <legend>Render quality</legend>
          <div className={styles.qualitySlider}>
            <input type="range" min={0} max={qualitySteps.length - 1} step={1} aria-label="Render quality" aria-valuetext={qualitySteps[Math.max(0, qualitySteps.findIndex(([id]) => id === quality))][1]} value={Math.max(0, qualitySteps.findIndex(([id]) => id === quality))} onChange={(event) => { setQuality(qualitySteps[Number(event.target.value)][0] as Resolution); setStillResolution("match"); }} />
            <div className={styles.qualityTicks} aria-hidden="true">{qualitySteps.map(([id, label]) => <span key={id} data-active={id === quality}>{label}</span>)}</div>
            <p className={styles.qualityHint}><strong>{qualitySteps.find(([id]) => id === quality)?.[1]}</strong> · {h3Resolutions[quality].width} × {h3Resolutions[quality].height} · {qualitySteps.find(([id]) => id === quality)?.[2]}</p>
          </div>
          {!cinema && <label>Length<select name="seconds" value={seconds} onChange={(event) => setSeconds(event.target.value)}><option value="2">Two-second test</option><option value="5">5 seconds</option><option value="10">10 seconds</option></select></label>}
          <details className={styles.advanced}><summary>Advanced options</summary>
          <div className={styles.options}>
          <label className={styles.stillResolution}>First-frame resolution<select value={stillResolution} onChange={(event) => setStillResolution(event.target.value as Resolution | "match")}>
            <option value="match">Match quality setting</option>
            {Object.entries(h3Resolutions).map(([id, { width, height }]) => <option key={id} value={id}>{width} × {height}</option>)}
          </select></label>
          <label>Character references<select value={referenceMode} onChange={(event) => { setReferenceMode(event.target.value as typeof referenceMode); setManualReferences([]); }}><option value="identity_pair">Front + three-quarter · tested</option><option value="front_back">Front + back</option><option value="four_views">Front + back + portrait + side</option><option value="all">All available</option></select></label>
          <label>Maximum character images<select value={referenceLimit} onChange={(event) => setReferenceLimit(Number(event.target.value) as 1 | 2 | 9)}><option value={1}>1 image</option><option value={2}>2 images</option><option value={9}>Up to 9 images</option></select></label>
          <label>Seed (optional)<input type="number" min={0} max={2147483646} step={1} value={seed} onChange={(event) => setSeed(event.target.value)} placeholder="Random" /></label>
          {!cinema && <label>First-frame workflow<select value={stillMethod} onChange={(event) => setStillMethod(event.target.value as "swap" | "replacement" | "original")}><option value="swap">H3 Image character swap · recommended</option><option value="replacement">Character replacement · experimental</option><option value="original">Original Ref2VA</option></select></label>}
          {!cinema && stillMethod === "swap" && <label><input type="checkbox" checked={phoneFinish} onChange={(event) => setPhoneFinish(event.target.checked)} /> Phone finish (soft focus, light grain, muted colour) on the first frame</label>}
          {!cinema && <label><input type="checkbox" checked={videoFinish} onChange={(event) => setVideoFinish(event.target.checked)} /> Phone-video finish (handheld sway, soft focus, muted colour, grain) on the finished clip</label>}
          {!cinema && stillMethod === "original" && <label>First-frame quality<select value={stillQuality} onChange={(event) => setStillQuality(event.target.value as "fast" | "full")}><option value="full">Full · 20 steps</option><option value="fast">Fast draft · 8 steps</option></select></label>}
          </div>
          {refChoice.missing.length > 0 && <small>Missing views: {refChoice.missing.join(", ")}. The original reference will be used as a fallback.</small>}
          {refChoice.ids.length > Math.min(referenceLimit, cinema ? 7 : sceneId ? 8 : 9) && <small>Some character images exceed the selected limit or H3’s available slots and will not be sent.</small>}
          <small>Selected: {refChoice.ids.slice(0, Math.min(referenceLimit, cinema ? 7 : sceneId ? 8 : 9)).map((id: string) => id === character?.assetId ? "original" : (refLabels.find((item) => item.asset_id === id)?.view?.replace("_", " ") || `reference ${availableRefs.indexOf(id) + 1}`)).join(", ") || "none"}. View labels guide the opening frame; video uses that frame.</small>
          <details className={styles.segmentEditor}><summary>Choose references manually</summary><small>Choose images to override the view set. Clear all to use the selected set.</small>{availableRefs.map((id, index) => <label className={styles.checkbox} key={id}><input type="checkbox" checked={validManual.includes(id)} onChange={(event) => setManualReferences((items) => event.target.checked ? [...items.filter((item) => availableRefs.includes(item)), id] : items.filter((item) => item !== id))} />{id === character?.assetId ? "Original" : `Reference ${index + 1}`} · {refLabels.find((item) => item.asset_id === id)?.view?.replace("_", " ") || "unlabeled"}</label>)}</details>
          <label className={styles.checkbox}><input type="checkbox" checked={useIdentityDetails} onChange={(event) => setUseIdentityDetails(event.target.checked)} /> Include saved distinguishing details in the prompts</label>{useIdentityDetails && <small>{character?.preserveDetails?.trim() || "No details saved yet. Add a few visible details in the character profile, such as glasses or distinctive markings."}</small>}<small>Reference images guide appearance. The AI-written profile is not sent; add only details you want to emphasize.</small>
          <small>{stillMethod === "swap" && !cinema ? "H3 Image edits the scene image directly: it keeps the scene and swaps in your character from the first reference. Without a scene it writes a new photo from your shot direction instead, using your character as the reference. Uses 6 steps at about 1 MP (standard) or 2 MP (high), and its own LoRA; first-frame LoRAs are not applied." : stillMethod === "replacement" && !cinema ? "Replacement uses the scene as an experimental video reference and 8 accelerated steps. Its adapters download to the pod when first needed." : "The scene image uses its own reference slot. Full first frames use 20 steps; fast drafts and video use 8."}</small>
          </details>
        </fieldset>
        {!cinema && <details className={styles.advanced}><summary>Use a saved image as the first frame{firstFrameId ? " · selected" : ""}</summary><p className={styles.previewNote}>Animate an image from your library, such as one made with Qwen. H3 will skip its opening-frame render.</p><MediaPicker kind="image" label="Choose first frame" disabled={disabled} onSelect={(item) => { setFirstFrameId(item.id); setFirstFrameName(item.name); setFirstFrameUrl(item.url); }} />{firstFrameId && <div className={styles.savedFrame}>{firstFrameUrl && <img src={firstFrameUrl} alt="Selected first frame" />}<span>{firstFrameName || "Saved image selected"}</span><button type="button" className="secondary" onClick={() => { setFirstFrameId(""); setFirstFrameName(""); }}>Clear</button></div>}</details>}
        {cinema && <div className={styles.longScene}>
          <h3>Shots</h3>
            {!scenes.length && <p className={styles.previewNote}>Add a scene in the <a href="/?library=scenes">scene library</a> before queueing cinema.</p>}
            <p className={styles.previewNote}>Build 2–6 shots and join them with hard cuts. Each shot gets a new opening frame; the preceding shot’s last frame is used as a continuity reference. The shared direction and sound above apply to every shot.</p>
            {cinemaShots.map((shot, index) => index !== selectedShot ? null : <section className={styles.cinemaShot} key={index}>
              <strong>Shot {index + 1}</strong>
              <label>Scene<select value={shot.scene_id} required disabled={disabled} onChange={(event) => setCinemaShots((items) => items.map((item, i) => i === index ? { ...item, scene_id: event.target.value } : item))}><option value="">Choose a saved scene</option>{shot.scene_id && !scenes.some((item) => item.id === shot.scene_id) && <option value={shot.scene_id} disabled>Scene no longer available</option>}{scenes.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
              <small className={styles.previewNote}>Uses this scene’s saved image, prompt and LoRAs.</small>
              {shot.scene_id && scenes.find((item) => item.id === shot.scene_id)?.prompt && <details className={styles.scenePrompt}><summary>Saved scene prompt</summary><p>{scenes.find((item) => item.id === shot.scene_id)?.prompt}</p></details>}
              <label>Duration<select value={shot.seconds} disabled={disabled} onChange={(event) => setCinemaShots((items) => items.map((item, i) => i === index ? { ...item, seconds: Number(event.target.value) } : item))}><option value={2}>2-second test</option><option value={5}>5 seconds</option><option value={10}>10 seconds</option></select></label>
              <label>Special instructions (optional)<textarea rows={2} maxLength={800} value={shot.direction} disabled={disabled} onChange={(event) => setCinemaShots((items) => items.map((item, i) => i === index ? { ...item, direction: event.target.value } : item))} placeholder="What changes in this shot?" /></label><p>DeepSeek applies these changes to the overall and scene directions before this shot renders.</p>
              <button type="button" className="secondary" disabled={disabled || !shot.scene_id} onClick={() => void suggestCinemaShot(index)}>{suggestingShot === index ? "DeepSeek is writing…" : "Suggest scene prompt"}</button>
              <label>Outfit override (optional)<input maxLength={500} value={shot.clothing} disabled={disabled} onChange={(event) => setCinemaShots((items) => items.map((item, i) => i === index ? { ...item, clothing: event.target.value } : item))} placeholder="Keep the previous outfit" /></label>
              {cinemaShots.length > 2 && <button type="button" className="secondary" disabled={disabled} onClick={() => { setCinemaShots((items) => items.filter((_, i) => i !== index)); setSelectedShot(Math.max(0, index - 1)); }}>Remove shot</button>}
            </section>)}
            <button type="button" className="secondary" disabled={disabled || cinemaShots.length >= 6} onClick={() => { setSelectedShot(cinemaShots.length); setCinemaShots((items) => [...items, { scene_id: "", direction: "", seconds: 5, clothing: "" }]); }}>Add shot</button>
            <p className={styles.previewNote}>Approximately {cinemaShots.reduce((sum, shot) => sum + shot.seconds, 0)} seconds · {cinemaShots.length} video renders and {cinemaShots.length} opening frames.</p>
        </div>}
        {!cinema && <div className={styles.longScene}>
          <label className={styles.checkbox}><input type="checkbox" checked={longScene} disabled={disabled || cinema} onChange={(event) => setLongScene(event.target.checked)} /> Create a longer scene</label>
          {longScene && <>
            <p className={styles.previewNote}>Generate consecutive {seconds}-second segments using each last frame to start the next. Clips are joined with hard cuts; motion and audio may change at the joins.</p>
            <label>Number of segments<select value={segmentDirections.length} disabled={disabled} onChange={(event) => { const count = Number(event.target.value); setSegmentDirections((items) => Array.from({ length: count }, (_, index) => items[index] || "")); }}>
              {[2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} segments · about {count * Number(seconds)} seconds</option>)}
            </select></label>
            <details className={styles.segmentEditor}><summary>Segment directions (optional)</summary>
              <p className={styles.previewNote}>Leave blank for subtle continuation, or describe how the action changes in each part. All parts also use your shot direction above.</p>
              {segmentDirections.map((direction, index) => <label key={index}>Segment {index + 1}<textarea rows={2} maxLength={500} value={direction} disabled={disabled} placeholder={index ? "How should the action continue?" : "What happens first?"} onChange={(event) => setSegmentDirections((items) => items.map((item, i) => i === index ? event.target.value : item))} /></label>)}
              <button type="button" className="secondary" disabled={disabled} onClick={() => void planLongScene()}>{planningScene ? "DeepSeek is planning…" : "Suggest segment directions"}</button>
              <small className={styles.previewNote}>Suggestion replaces these segment directions and uses DeepSeek credits.</small>
            </details>
          </>}
        </div>}
        <label className={styles.checkbox}><input type="checkbox" checked={captionOutput}
          onChange={(event) => setAutoCaption(event.target.checked)} disabled={busy} /> Add AI caption</label>
        {captionOutput && <label>Caption provider<select value={captionProvider} onChange={(event) => setCaptionProvider(event.target.value as "auto" | "openai")}><option value="auto">Default (DeepSeek)</option><option value="openai">OpenAI</option></select></label>}
        {!cinema && <details className={styles.advanced}>
          <summary>LoRAs{loraRows.length ? ` · ${loraRows.length}` : ""}</summary>
          <a href="/?library=loras">Upload or manage LoRA files</a>
          <p>Select compatible LoRAs for each stage, with up to eight total. Cinema custom shots use these selections; saved scenes use their own saved LoRAs.</p>
          <div className={styles.loraSceneActions}>
            <button type="button" className="secondary" disabled={disabled || !sceneId} onClick={() => void saveSceneLoras()}>Save LoRAs to scene</button>
            <button type="button" className="secondary" disabled={disabled || !sceneId || !scenes.find((scene) => scene.id === sceneId)?.lora_settings} onClick={loadSceneLoras}>Load scene LoRAs</button>
          </div>
          <small className={styles.previewNote}>{sceneId ? "Load replaces the current selections and bypass settings. Saving an empty list clears the scene’s selection." : "Choose a scene to save or load its LoRA selection."}</small>
          {sceneLoraStatus && <p role="status" className={styles.previewNote}>{sceneLoraStatus}</p>}
          {(["still", "video"] as const).map((stage) => <section key={stage}>
            <header className={styles.loraStageHeader}>
              <h3>{stage === "still" ? "Opening frame" : "Video"}</h3>
              <label className={styles.switch} title={bypass[stage] ? "These LoRAs are switched off for this stage" : "Switch off every LoRA in this stage"}><input type="checkbox" role="switch" checked={!bypass[stage]} disabled={disabled} onChange={(event) => setBypass((value) => ({ ...value, [stage]: !event.target.checked }))} /><span>{bypass[stage] ? "Off" : "On"}</span></label>
            </header>
            {bypass[stage] && <p className={styles.previewNote}>Selections are kept but won’t be used in this stage.</p>}
            {!loraRows.some((row) => row.stage === stage) && <p className={styles.loraEmpty}>No LoRAs for the {stage === "still" ? "opening frame" : "video"}.</p>}
            {loraRows.filter((row) => row.stage === stage).map((row, index) => <div className={styles.loraCard} data-off={bypass[stage] || row.bypassed} key={row.id}>
              <div className={styles.loraTop}>
                <select aria-label={`${stage === "still" ? "Opening-frame" : "Video"} LoRA ${index + 1}`} required={!bypass[stage] && !row.bypassed} value={row.asset_id} disabled={disabled || bypass[stage] || row.bypassed} onChange={(event) => setLoraRows((rows) => rows.map((item) => item.id === row.id ? { ...item, asset_id: event.target.value, weight: String(loras.find((lora) => lora.id === event.target.value)?.default_weight ?? 0.8) } : item))}>
                  <option value="">Choose a LoRA</option>
                  {row.asset_id && !loras.some((item) => item.id === row.asset_id) && <option value={row.asset_id} disabled>LoRA no longer available — remove this row</option>}
                  {loras.filter((item) => item.id === row.asset_id || loraFitsStage(item, stage)).map((item) => <option key={item.id} value={item.id} disabled={loraRows.some((other) => other.id !== row.id && other.stage === stage && other.asset_id === item.id)}>{item.name}</option>)}
                </select>
                <label className={styles.switch} title={row.bypassed ? "Enable LoRA" : "Bypass LoRA"}><input type="checkbox" role="switch" checked={!row.bypassed} disabled={disabled} aria-label={`Use ${stage === "still" ? "opening-frame" : "video"} LoRA ${index + 1}`} onChange={(event) => setLoraRows((rows) => rows.map((item) => item.id === row.id ? { ...item, bypassed: !event.target.checked } : item))} /></label>
                <button type="button" className={styles.removeLora} aria-label={`Remove ${stage === "still" ? "opening-frame" : "video"} LoRA ${index + 1}`} title="Remove LoRA" disabled={disabled} onClick={() => setLoraRows((rows) => rows.filter((item) => item.id !== row.id))}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 3h4l1 4H9l1-4ZM6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
                </button>
              </div>
              <div className={styles.loraWeight}>
                <input type="range" min={-2} max={2} step={0.05} aria-label="Weight" value={Number(row.weight) || 0} disabled={disabled || bypass[stage] || row.bypassed} onChange={(event) => setLoraRows((rows) => rows.map((item) => item.id === row.id ? { ...item, weight: event.target.value } : item))} />
                <input type="number" aria-label="Weight value" value={row.weight} min={-2} max={2} step="0.05" required={!bypass[stage] && !row.bypassed} disabled={disabled || bypass[stage] || row.bypassed} onChange={(event) => setLoraRows((rows) => rows.map((item) => item.id === row.id ? { ...item, weight: event.target.value } : item))} />
              </div>
            </div>)}
            <button type="button" className="secondary" disabled={disabled || loraRows.length >= 8 || !loras.length} onClick={() => { const id = String(++nextLoraId.current); setLoraRows((rows) => [...rows, { id, stage, asset_id: "", weight: "0.8" }]); }}>+ Add a LoRA</button>
          </section>)}
        </details>}
        <div className={styles.actions}>
          <button disabled={disabled || !character || (cinema ? cinemaShots.some((shot) => !shot.scene_id || !scenes.some((scene) => scene.id === shot.scene_id)) : loraRows.some((row) => !row.bypassed && !bypass[row.stage] && row.asset_id && !loras.some((item) => item.id === row.asset_id)))} value="auto">{busy ? "Submitting…" : cinema ? "Queue cinema" : longScene ? "Queue long scene" : jobs.some((item) => item.status === "running" || item.status === "queued") ? "Queue video" : "Generate video"}</button>
          {!cinema && <button className="secondary" disabled={disabled || !character || loraRows.some((row) => !row.bypassed && !bypass[row.stage] && row.asset_id && !loras.some((item) => item.id === row.asset_id))} value="still">Queue first frame</button>}
          {!cinema && <button className="secondary" disabled={disabled || !character || !activeLoras(loraRows, bypass).some((row: { stage: string; weight: number }) => row.stage === "still" && row.weight !== 0)} value="compare">Compare with / without still LoRAs</button>}
        </div>
        <small className={styles.queueNote}>Jobs keep their settings and run one at a time.{!cinema && longScene && " Queue first frame makes a single preview; Queue long scene starts all segments."}</small>
        {!cinema && <p className={styles.previewNote}>Comparison queues two 20-step frames with the same seed, references and scene. One uses your selected still LoRAs; the other uses none. This uses GPU time for both.</p>}
        {!cinema && stillMethod === "swap" && <details className="lora-edit"><summary>Look test batch (several scenes and weights in one click)</summary>
          <p className={styles.previewNote}>Varies the weight of your first opening-frame LoRA row across the scenes you tick. Everything else, including the seed, stays the same, so the weight is the only difference. Each scene also renders one clean baseline. Stop the pod when the batch finishes.</p>
          <label>Weights<input value={batchWeights} onChange={(event) => setBatchWeights(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} placeholder="0.4, 0.6, 0.8, 1.0" /></label>
          <fieldset><legend>Scenes (up to 6)</legend>
            {scenes.length === 0 && <small>Add scenes in the Scene library first (Add sample test scenes).</small>}
            <div style={{ maxHeight: 180, overflowY: "auto" }}>{scenes.map((scene) => <label key={scene.id} className={styles.check}><input type="checkbox" checked={batchScenes.includes(scene.id)} onChange={(event) => setBatchScenes((ids) => event.target.checked ? [...ids, scene.id] : ids.filter((id) => id !== scene.id))} /> {scene.name}</label>)}</div>
          </fieldset>
          <button type="button" className="secondary" disabled={disabled || !character || !batchScenes.length} onClick={() => void queueLookTest()}>Queue look test</button>
          {batchStatus && <p role="status">{batchStatus}</p>}
        </details>}
        {error && <p className={styles.problem} role="alert">{error}</p>}
      </form>
      <div className={styles.monitor}>
      <section className={styles.card} id="render-progress" aria-labelledby="render-progress-heading">
        <h2 id="render-progress-heading">Render progress</h2>
        {job ? <JobProgress key={job.id} job={job} history={jobs} /> : <p role="status">{loaded ? "Start a shot to follow it here." : "Checking the queue…"}</p>}
        {jobs.length > 0 && <div className={styles.jobList} aria-label="Generation queue">
          {jobs.map((item) => <button key={item.id} type="button" className={styles.jobItem} data-selected={item.id === job?.id} aria-pressed={item.id === job?.id} onClick={() => setJobId(item.id)}>
            <span>{characters.find((c) => c.id === item.payload.character_id)?.name || "Character"} · {item.payload.comparison ? (item.payload.comparison.variant === "clean" ? "First frame · no selected LoRAs" : "First frame · selected LoRAs") : item.payload.cinema ? "Cinema" : item.payload.still_only ? (item.payload.still_method === "swap" ? "H3 Image swap first frame" : item.payload.still_method === "replacement" ? "Replacement first frame" : item.payload.still_quality === "full" ? "Full first frame" : "Fast first frame") : "Video"}</span>
            <small>{item.status === "running" && item.cancel_requested ? "Cancelling" : item.status.charAt(0).toUpperCase() + item.status.slice(1)}</small>
          </button>)}
        </div>}
        {running && <><button type="button" className="secondary" disabled={busy || Boolean(job?.cancel_requested) || (job?.status === "running" && !job?.can_cancel)} onClick={() => void cancelGeneration()}>{job?.cancel_requested ? "Cancelling…" : "Cancel generation"}</button>
          {job?.status === "running" && !job.can_cancel && <small>Cancellation will be available after this render finishes and the coordinator is updated.</small>}</>}
        {job?.status === "failed" && (job.payload.long_scene || job.payload.cinema) && <p className={styles.previewNote}>{job.can_retry ? <button type="button" className="secondary" disabled={busy} onClick={() => void retryGeneration()}>Resume from failed {job.payload.cinema ? "shot" : "segment"}</button> : "The pod submission could not be safely retried automatically. Check the pod queue before starting another render."}</p>}
        {trackingError && <p role="status" className={styles.problem}>Progress updates paused. {trackingError}</p>}
        {comparisonJobs.length > 0 && <div className={styles.comparison} aria-label="First-frame LoRA comparison">{(["clean", "selected"] as const).map((variant) => { const item = comparisonJobs.find((entry) => entry.payload.comparison?.variant === variant); const url = media.find((entry) => entry.id === item?.result?.frame_id)?.url; return <button key={variant} type="button" className={styles.comparisonCard} disabled={!item} onClick={() => item && setJobId(item.id)} aria-pressed={item?.id === job?.id}><strong>{variant === "clean" ? "No still LoRAs" : "Selected still LoRAs"}</strong>{url ? <img src={url} alt={variant === "clean" ? "First frame without still LoRAs" : "First frame with selected still LoRAs"} /> : <span>{item?.status || "Waiting"}</span>}<small>{item?.status === "complete" ? "Select to animate" : "Waiting for frame"}</small></button>; })}</div>}
        {videoUrl ? <video className={styles.output} src={videoUrl} controls playsInline preload="metadata" aria-label="Generated video" />
          : frameUrl && <img className={styles.output} src={frameUrl} alt="Generated opening frame" />}
        {job?.result?.long_scene?.segments.some((segment) => segment.done) && <details className={styles.promptDetails}><summary>Completed {job.payload.cinema ? "shots" : "segments"}</summary>
          {job.result.long_scene.segments.map((segment, index) => segment.done && <div key={segment.asset_id}><p>{job.payload.cinema ? "Shot" : "Segment"} {index + 1}</p>{media.find((item) => item.id === segment.asset_id)?.url && <video className={styles.output} controls playsInline preload="metadata" src={media.find((item) => item.id === segment.asset_id)?.url} aria-label={`${job.payload.cinema ? "Shot" : "Segment"} ${index + 1}`} />}{segment.effective_directions && <details><summary>Resolved shot directions</summary><p className={styles.prompt}>{`Opening frame: ${segment.effective_directions.image}\n\nVideo: ${segment.effective_directions.video}`}</p></details>}{segment.still_prompt && <details><summary>Opening-frame prompt</summary><p className={styles.prompt}>{segment.still_prompt}</p></details>}{segment.video_prompt && <details><summary>Video prompt</summary><p className={styles.prompt}>{segment.video_prompt}</p></details>}</div>)}
        </details>}
        {job?.result?.caption_notice && <p role="status">{job.result.caption_notice}</p>}
        {preview && frameUrl && !cinema && <button type="button" disabled={disabled} onClick={() => void queue({
          ...preview.payload, category_id: undefined, first_frame_id: frame, preview_job_id: preview.id, still_only: false, compare_stills: false, auto_caption: captionOutput, caption_provider: captionProvider,
          audio_direction: audioDirection,
          loras: [...preview.payload.loras.filter((lora) => lora.stage === "still"), ...activeLoras(loraRows, bypass).filter((lora: { stage: string }) => lora.stage === "video")],
          long_scene: longScene ? { segment_directions: segmentDirections } : undefined,
        })}>{longScene ? "Animate this frame as a long scene" : "Animate this frame"}</button>}
      </section>
      <section className={styles.card}>
        <h2>{job?.result?.prompts?.provider ? job.result.prompts.provider + " prompts" : "AI prompts"}</h2>
        {job?.result?.prompts ? <>
          <details className={styles.promptDetails}><summary>Opening-frame prompt</summary><p className={styles.prompt}>{job.result.prompts.still}</p></details>
          <details className={styles.promptDetails}><summary>Video prompt</summary><p className={styles.prompt}>{job.result.prompts.video}</p></details>
        </> : <p>The assembled opening-frame and video prompts appear here when ready.</p>}
      </section>
      <PodResources />
      </div>
      {!cinema && <section className={styles.card}>
        <h2>Caption a video</h2>
        <VideoCaptionEditor />
      </section>}
    </div>
  </section>;
}
