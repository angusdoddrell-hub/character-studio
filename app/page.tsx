"use client";
import { builtinAdapters } from "@/lib/workflow-catalog.mjs";
import LengthPicker from "./length-picker";
import PromptField from "./prompt-field";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { localUpload, mediaLinks, downloadAsset } from "@/lib/media-client";
import { copyText } from "@/lib/clipboard";
import ConnectionChecks from "./connection-checks";
import MotionLibrary from "./motion-library";
import QuickRender from "./quick-render";
import ImageGenerator from "./image-generator";
import ImageEdit from "./image-edit";
import { starters, type Starter } from "@/lib/starters";
import SettingsPanel from "./settings-panel";
import Library from "./library";
import CharacterPosts from "./character-posts";
import SceneStudio from "./scene-studio";
import LocationStudio from "./location-studio";
import PodModels from "./pod-models";
import CharacterReferences from "./character-references";
import CharacterMedia from "./character-media";
import H3Studio from "./h3-studio";
import CinemaStudio from "./cinema-studio";
import StudioLoras from "./studio-loras";
import { loraType } from "@/lib/h3-image-lora.mjs";
import VideoCaptionEditor from "./video-caption-editor";
import MediaPicker, { assignMedia } from "./media-picker";
import QwenSystemPrompts from "./qwen-system-prompts";
import ReferenceEnhancer from "./reference-enhancer";

type Asset = {
  id: string;
  name: string;
  kind: string;
  path: string;
  size: number;
  url?: string;
  generated?: boolean;
  example?: string;
  source_url?: string | null;
  trigger_words?: string;
  default_weight?: number | null;
  lora_type?: string;
  trashed?: number;
};
type Character = {
  id: string;
  asset_id: string;
  name: string;
  username: string;
  bio: string;
  appearance: string;
  physical_description: string;
  hair_color: string;
  eye_color: string;
  clothing: string;
  distinctive_features: string;
  visual_prompt: string;
  preserve_details: string;
  tags: string[];
  model: string;
};
type Generation = {
  job_id: string;
  id: string;
  character_id: string;
  asset_id: string;
  caption: string;
  prompt: string;
  settings: Record<string, unknown>;
};
type Job = {
  id: string;
  kind: string;
  status: string;
  stage: string;
  error?: string;
  payload: Record<string, unknown>;
};
type PromptLog = {
  id: string;
  job_id: string | null;
  provider: string;
  model: string;
  purpose: string;
  system_prompt: string | null;
  user_prompt: string;
  edited_system_prompt: string | null;
  edited_user_prompt: string | null;
  edited_at: string | null;
  attachments: string[];
  created_at: string;
};
type SavedTemplate = {
  id: string;
  name: string;
  settings: Record<string, unknown>;
  created_at: string;
};
type Tab =
  | "Characters"
  | "Library"
  | "Generation"
  | "Cinema"
  | "Enhance"
  | "Image generator"
  | "Motion library"
  | "Scene library"
  | "Locations"
  | "LoRA library"
  | "Queue"
  | "AI prompts"
  | "Connections";
// Ordered by what you do: make things, find and manage what you have, then check on the system.
const primaryTabs: Tab[] = [
  "Characters",
  "Generation",
  "Cinema",
  "Enhance",
  "Image generator",
  "Library",
  "Scene library",
  "Locations",
  "LoRA library",
  "Queue",
  "AI prompts",
  "Connections",
];
// A small heading is shown above the first tab of each group in the sidebar.
const navHeadings: Partial<Record<Tab, string>> = {
  Characters: "Create",
  Library: "Library",
  Queue: "System",
};
const tabHints: Record<Tab, string> = {
  Characters: "Your characters and their reference photos",
  Library: "Everything you have made or uploaded",
  Generation: "Make a first frame and a video of one character",
  Cinema: "Join several shots into one film",
  Enhance: "Clean up and upscale a reference image",
  "Image generator": "Write captions for images and videos",
  "Motion library": "Motion clips to copy a performance from",
  "Scene library": "Saved scene prompts and starting images",
  Locations: "Reusable places to use as backgrounds",
  "LoRA library": "Look and style add-ons for renders",
  Queue: "Jobs that are waiting or running",
  "AI prompts": "The prompts the studio has sent to AI services",
  Connections: "GPU pod, API keys and account",
};
const shortTabLabels: Partial<Record<Tab, string>> = {
  "Image generator": "Captions",
  "Scene library": "Scenes",
  "LoRA library": "LoRAs",
  "AI prompts": "Prompts",
};
const routableTabs: Tab[] = primaryTabs;
const icons: Record<Tab, string> = {
  Characters: "◈",
  Library: "▦",
  Generation: "▶",
  Cinema: "▤",
  Enhance: "✦",
  "Image generator": "✧",
  "Motion library": "▷",
  "Scene library": "▧",
  Locations: "⌂",
  "LoRA library": "⌘",
  Queue: "◷",
  "AI prompts": "✳",
  Connections: "⚙",
};
const sectionPaths: Record<Tab, string> = {
  Characters: "/",
  Library: "/?library=library",
  Generation: "/?library=generation",
  Cinema: "/?library=cinema",
  Enhance: "/?library=enhance",
  "Image generator": "/?library=images",
  "Motion library": "/?library=motions",
  "Scene library": "/?library=scenes",
  Locations: "/?library=locations",
  "LoRA library": "/?library=loras",
  Queue: "/?library=queue",
  "AI prompts": "/?library=prompts",
  Connections: "/?library=connections",
};
function currentTab(): Tab {
  const value = new URLSearchParams(location.search).get("library");
  return (
    routableTabs.find(
      (t) => value && sectionPaths[t] === "/?library=" + value,
    ) || "Characters"
  );
}
function displayPrompt(value: string, isComfy: boolean) {
  if (!isComfy) return value;
  try {
    const parsed = JSON.parse(value);
    if (
      typeof parsed.positive === "string" &&
      typeof parsed.negative === "string"
    )
      return `POSITIVE\n${parsed.positive}\n\nNEGATIVE\n${parsed.negative}`;
  } catch {}
  return value;
}
function renderSettingsFromForm(form: FormData, characterId: string) {
  const lora = String(form.get("lora") || "");
  return {
    character_id: characterId,
    motion_id: String(form.get("motion") || ""),
    ...(lora ? { lora_id: lora } : {}),
    lora_strength: Number(form.get("strength")),
    mode: String(form.get("mode")),
    control: String(form.get("control") || "video"),
    aspect: String(form.get("aspect")),
    motion_guidance: String(form.get("motion_guidance") || "faithful"),
    special_actions: String(form.get("special_actions") || ""),
    template_prompt: String(form.get("template_prompt") || ""),
    scene: String(form.get("scene") || ""),
    camera: String(form.get("camera")),
    seed: Number(form.get("seed")),
    quality: String(form.get("quality")),
    enhancement: String(form.get("enhancement") || "off"),
    template: String(form.get("template")),
    start: Number(form.get("start")),
    length_mode: String(form.get("length_mode") || "windowed"),
  };
}
function applyTemplateToForm(form: HTMLFormElement, template: SavedTemplate) {
  const fieldNames: Record<string, string> = {
    motion_id: "motion",
    lora_id: "lora",
    lora_strength: "strength",
  };
  for (const [key, value] of Object.entries({
    lora_id: "",
    ...template.settings,
  })) {
    if (key === "character_id") continue;
    const control = form.elements.namedItem(fieldNames[key] || key);
    if (
      control instanceof HTMLInputElement ||
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
    ) {
      control.value =
        key === "length_mode" && value === "preview"
          ? "windowed"
          : String(value ?? "");
    }
  }
}

export default function Studio() {
  const [session, setSession] = useState<{
    user: { id: string; email: string };
  } | null>(null);
  const [tab, setTab] = useState<Tab>("Characters");
  const [generationCharacter, setGenerationCharacter] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  useEffect(() => {
    const read = () => {
      setTab(currentTab());
      setSearch("");
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function navigate(t: Tab) {
    if (location.pathname + location.search !== sectionPaths[t])
      history.pushState(null, "", sectionPaths[t]);
    setTab(t);
    setSearch("");
  }
  const [characters, setCharacters] = useState<Character[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [promptLogs, setPromptLogs] = useState<PromptLog[]>([]);
  const [promptSearch, setPromptSearch] = useState("");
  const [promptLoading, setPromptLoading] = useState(false);
  const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
  const [promptDraftSystem, setPromptDraftSystem] = useState("");
  const [promptDraftUser, setPromptDraftUser] = useState("");
  const [promptDraftPositive, setPromptDraftPositive] = useState("");
  const [promptDraftNegative, setPromptDraftNegative] = useState("");
  const [promptSaving, setPromptSaving] = useState(false);
  const [renderTemplates, setRenderTemplates] = useState<SavedTemplate[]>([]);
  const [engine, setEngine] = useState("animate");
  const [renderSeed, setRenderSeed] = useState(0);
  const [renderStart, setRenderStart] = useState(0);
  const [lengthMode, setLengthMode] = useState("windowed");
  const [pendingTemplateId, setPendingTemplateId] = useState("");
  const [motionTemplateName, setMotionTemplateName] = useState("");
  const [motionDescription, setMotionDescription] = useState("");
  const [motionTemplateActions, setMotionTemplateActions] = useState("");
  const [motionTemplateScene, setMotionTemplateScene] = useState("");
  const [motionTemplatePrompt, setMotionTemplatePrompt] = useState("");
  const [uploadedMotionId, setUploadedMotionId] = useState("");
  const [motionPreviewUrl, setMotionPreviewUrl] = useState("");
  const [selectedMotionId, setSelectedMotionId] = useState("");
  const [motionDimensions, setMotionDimensions] = useState<{
    width: number;
    height: number;
    duration: number;
  } | null>(null);
  const [motionTemplateSaved, setMotionTemplateSaved] = useState(false);
  const [uploadNotice, setUploadNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [modal, setModal] = useState<
    "image" | "video" | "lora" | "render" | "edit" | "quick" | "delete-character" | null
  >(null);
  const [profileJobId, setProfileJobId] = useState("");
  const [profileFeedback, setProfileFeedback] = useState("");
  const profileJob = jobs.find((job) => job.id === profileJobId);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // Reminder to stop a paid pod that is connected but has had nothing to do for a while.
  // It can only remind: stopping a pod needs your RunPod account.
  const lastActive = useRef(Date.now());
  const [podIdleMinutes, setPodIdleMinutes] = useState(0);
  useEffect(() => {
    if (jobs.some((job) => job.status === "queued" || job.status === "running")) lastActive.current = Date.now();
  }, [jobs]);
  useEffect(() => {
    if (!session) return;
    const timer = setInterval(async () => {
      try {
        const response = await fetch("/api/connections", { cache: "no-store" });
        if (!response.ok) return;
        const { checks } = await response.json();
        const gpu = checks.find((check: { name: string; ok: boolean }) => check.name === "GPU worker");
        const idle = Math.floor((Date.now() - lastActive.current) / 60000);
        setPodIdleMinutes(gpu?.ok && idle >= 10 ? idle : 0);
      } catch {}
    }, 60000);
    return () => clearInterval(timer);
  }, [session]);
  const [nsfw, setNsfw] = useState(false);
  // What each LoRA file says it was trained for, to flag ones set to the wrong stage.
  const [loraAudit, setLoraAudit] = useState<Record<string, { stored: "image" | "video"; detected: "image" | "video" | "unknown"; evidence: string; mismatch: boolean; captions?: { count: number; samples: string[] } }>>({});
  const loadLoraAudit = useCallback(async () => {
    try {
      const response = await fetch("/api/loras/audit", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      setLoraAudit(Object.fromEntries(data.items.map((item: { id: string }) => [item.id, item])));
    } catch {}
  }, []);
  useEffect(() => {
    if (session && tab === "LoRA library") void loadLoraAudit();
  }, [session, tab, loadLoraAudit]);
  useEffect(() => {
    setNsfw(/(?:^|;\s*)studio_mature=1(?:;|$)/.test(document.cookie));
  }, []);
  function toggleNsfw(on: boolean) {
    // Display preference only: the scene list API reads this cookie.
    document.cookie = `studio_mature=${on ? 1 : 0}; Path=/; Max-Age=31536000; SameSite=Lax`;
    setNsfw(on);
    window.dispatchEvent(new Event("studio-media-changed"));
  }
  const [progress, setProgress] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<Generation | null>(null);
  const [starter, setStarter] = useState<Starter | null>(null);
  const uploadRef = useRef<boolean | null>(null);
  const accountRef = useRef<string | null>(null);
  useEffect(() => {
    if (modal === null) {
      setStarter(null);
      setRenderSeed(Math.floor(Math.random() * 2147483647));
      setEngine("animate");
      setLengthMode("windowed");
      setRenderStart(0);
      setMotionDimensions(null);
      setSelectedMotionId("");
      setPendingTemplateId("");
      setMotionDescription("");
    }
  }, [modal]);
  useEffect(
    () => () => {
      if (motionPreviewUrl.startsWith("blob:"))
        URL.revokeObjectURL(motionPreviewUrl);
    },
    [motionPreviewUrl],
  );
  const character = characters.find((c) => c.id === selected) || characters[0];
  const gallery = generations.filter((g) => g.character_id === character?.id);
  const filteredPromptLogs = promptLogs.filter((item) =>
    `${item.provider} ${item.model} ${item.purpose} ${item.system_prompt || ""} ${item.user_prompt} ${item.edited_system_prompt || ""} ${item.edited_user_prompt || ""}`
      .toLowerCase()
      .includes(promptSearch.toLowerCase()),
  );
  const motions = useMemo(() => {
    const outputs = new Set(generations.map((g) => g.asset_id));
    return assets.filter(
      (a) => a.kind === "video" && !a.generated && !outputs.has(a.id),
    );
  }, [assets, generations]);
  const motionTemplates = useMemo(() => {
    const ids = new Set(motions.map((a) => a.id));
    return renderTemplates.filter((t) => ids.has(String(t.settings.motion_id)));
  }, [motions, renderTemplates]);
  const cachedUrls = useRef(
    new Map<string, { url: string; expires: number }>(),
  );
  const assetsById = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const asset = (id: string) => assetsById.get(id);
  const refreshVersion = useRef(0);
  // The last /api/data body that was applied. When a poll returns exactly the same body and no
  // media link had to be renewed, nothing is re-set, so the page does not re-render for no reason.
  const lastPayload = useRef("");
  const refresh = useCallback(async () => {
    if (!session) return;
    const version = ++refreshVersion.current;
    try {
      const response = await fetch("/api/data", { cache: "no-store" });
      if (
        response.status === 401 &&
        version === refreshVersion.current &&
        accountRef.current === session.user.id
      ) {
        setSession(null);
        setMessage("Your session expired. Sign in to continue.");
        return;
      }
      if (!response.ok)
        throw Error(
          "Could not refresh the studio. Check the connection and try again.",
        );
      const body = await response.text();
      const data = JSON.parse(body);
      const results = [
        data.characters,
        data.assets,
        data.generations,
        data.jobs,
      ];
      if (
        version !== refreshVersion.current ||
        accountRef.current !== session.user.id
      )
        return;
      const list = results[1] as Asset[];
      const visible = list.filter((a) => a.kind !== "lora");
      const cache = cachedUrls.current;
      const missing = visible.filter(
        (a) => (cache.get(a.id)?.expires ?? 0) < Date.now() + 60000,
      );
      try {
        for (let i = 0; i < missing.length; i += 1000) {
          const links: { id: string; url: string }[] = await mediaLinks(
            missing.slice(i, i + 1000).map((a) => a.id),
          );
          for (const link of links)
            cache.set(link.id, {
              url: link.url,
              expires: Number(
                new URL(link.url, location.origin).searchParams.get("expires"),
              ),
            });
        }
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Media links unavailable");
      }
      if (
        version !== refreshVersion.current ||
        accountRef.current !== session.user.id
      )
        return;
      if (body === lastPayload.current && missing.length === 0) return;
      lastPayload.current = body;
      setAssets(list.map((a) => ({ ...a, url: cache.get(a.id)?.url })));
      setCharacters(results[0] as Character[]);
      setGenerations(results[2] as Generation[]);
      setJobs(results[3] as Job[]);
    } catch (e) {
      if (
        version === refreshVersion.current &&
        accountRef.current === session.user.id
      )
        setMessage(e instanceof Error ? e.message : "Refresh failed.");
    } finally {
      if (version === refreshVersion.current) setDataLoading(false);
    }
  }, [session]);
  useEffect(() => { const update = () => void refresh(); window.addEventListener("studio-media-changed", update); window.addEventListener("studio-references-changed", update); return () => { window.removeEventListener("studio-media-changed", update); window.removeEventListener("studio-references-changed", update); }; }, [refresh]);
  useEffect(() => {
    let active = true;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => {
        if (active && v) setSession({ user: v.user });
      })
      .catch(() => {
        if (active)
          setMessage("Could not reach the studio. Reload to reconnect.");
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!session?.user.id) {
      setRenderTemplates([]);
      return;
    }
    let active = true;
    fetch("/api/templates", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "Could not load templates");
        if (active) setRenderTemplates(data.templates);
      })
      .catch((error) => {
        if (active)
          setMessage(
            error instanceof Error ? error.message : "Could not load templates",
          );
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);
  useEffect(() => {
    if (modal !== "render" || !pendingTemplateId) return;
    const template = renderTemplates.find(
      (item) => item.id === pendingTemplateId,
    );
    const form = document.querySelector<HTMLFormElement>(".modal form");
    if (template && form) {
      applyTemplateToForm(form, template);
      setSelectedMotionId(String(template.settings.motion_id || ""));
      setEngine(String(template.settings.mode || "animate"));
      const savedLength = String(template.settings.length_mode || "windowed");
      setLengthMode(savedLength === "preview" ? "windowed" : savedLength);
      setRenderStart(Number(template.settings.start) || 0);
    }
  }, [modal, pendingTemplateId, renderTemplates]);
  useEffect(() => {
    if (modal !== "render") return;
    if (pendingTemplateId) return;
    if (selectedMotionId) return;
    setSelectedMotionId(
      motions.find(
        (a) =>
          starter &&
          starters.find((s) => s.id === a.example)?.video === starter.video,
      )?.id ||
        motions[0]?.id ||
        "",
    );
  }, [
    modal,
    pendingTemplateId,
    renderTemplates,
    starter,
    motions,
    selectedMotionId,
  ]);
  useEffect(() => {
    refreshVersion.current++;
    setDataLoading(Boolean(session));
    accountRef.current = session?.user.id || null;
    cachedUrls.current = new Map();
    setCharacters([]);
    setAssets([]);
    setGenerations([]);
    setJobs([]);
    setProfileJobId("");
    setPromptLogs([]);
    setPromptSearch("");
    setSelected("");
    setModal(null);
    setDetail(null);
  }, [session?.user.id]);
  useEffect(() => {
    void refresh();
    // A hidden tab does not need fresh data; catch up as soon as it is shown again.
    const timer = setInterval(
      () => { if (!document.hidden) void refresh(); },
      profileJobId ? 3000 : 15000,
    );
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [refresh, profileJobId]);
  useEffect(() => {
    if (tab !== "AI prompts" || !session) return;
    let active = true;
    const load = async () => {
      setPromptLoading(true);
      try {
        const response = await fetch("/api/prompts", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok)
          throw Error(data.error || "Could not load prompt history");
        if (active) setPromptLogs(data.prompts);
      } catch (error) {
        if (active)
          setMessage(
            error instanceof Error
              ? error.message
              : "Could not load prompt history",
          );
      } finally {
        if (active) setPromptLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [tab, session]);
  useEffect(() => {
    if (!modal && !detail) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    const elements = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select,textarea,a[href]",
        ) || [],
      );
    elements()[0]?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = elements(),
        first = items[0],
        last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", trap);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", trap);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [modal, detail]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !uploadRef.current) {
        setProfileJobId("");
        setModal(null);
        setDetail(null);
        setUploadedMotionId("");
        setMotionTemplateSaved(false);
        setMotionPreviewUrl("");
        setUploadNotice("");
        setMotionTemplateName("");
        setMotionTemplateScene("");
        setMotionTemplateActions("");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [busy]);
  async function queue(kind: string, payload: Record<string, unknown>) {
    const response = await fetch("/api/jobs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ kind, payload }),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error);
    await refresh();
    return value;
  }
  async function saveRenderTemplate(
    name: string,
    settings: Record<string, unknown>,
  ) {
    const response = await fetch("/api/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, settings }),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Could not save template");
    setRenderTemplates((items) => [result.template, ...items]);
    return result.template as SavedTemplate;
  }
  async function deleteRenderTemplate(id: string) {
    const response = await fetch(`/api/templates/${id}`, { method: "DELETE" });
    if (!response.ok)
      throw Error((await response.json()).error || "Could not delete template");
    setRenderTemplates((items) => items.filter((item) => item.id !== id));
    setMessage("Template deleted.");
  }
  async function deleteQueuedJob(id: string) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const result = await response.json().catch(() => null);
    if (!response.ok)
      throw Error(result?.error || "Could not delete queued job.");
    setJobs((items) => items.filter((item) => item.id !== id));
    setMessage(
      "Queued job deleted. The next eligible job will start automatically.",
    );
  }
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  function editPrompt(item: PromptLog) {
    setEditingPromptId(item.id);
    setPromptDraftSystem(item.edited_system_prompt ?? item.system_prompt ?? "");
    const userPrompt = item.edited_user_prompt ?? item.user_prompt;
    if (item.provider.includes("ComfyUI")) {
      try {
        const parsed = JSON.parse(userPrompt);
        setPromptDraftPositive(parsed.positive || "");
        setPromptDraftNegative(parsed.negative || "");
      } catch {
        setPromptDraftPositive(userPrompt);
        setPromptDraftNegative("");
      }
    } else setPromptDraftUser(userPrompt);
  }
  async function savePromptRevision(item: PromptLog, discard = false) {
    setPromptSaving(true);
    try {
      const response = await fetch(`/api/prompts/${item.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          discard
            ? { edited_system_prompt: null, edited_user_prompt: null }
            : {
                edited_system_prompt: item.system_prompt
                  ? promptDraftSystem
                  : null,
                edited_user_prompt: item.provider.includes("ComfyUI")
                  ? JSON.stringify({
                      positive: promptDraftPositive,
                      negative: promptDraftNegative,
                    })
                  : promptDraftUser,
              },
        ),
      });
      const result = await response.json();
      if (!response.ok)
        throw Error(result.error || "Could not save prompt edit");
      setPromptLogs((items) =>
        items.map((entry) => (entry.id === item.id ? result.prompt : entry)),
      );
      setEditingPromptId(null);
      setMessage(
        discard
          ? "Prompt revision discarded; original sent text is preserved."
          : "Prompt revision saved.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save prompt edit",
      );
    } finally {
      setPromptSaving(false);
    }
  }
  async function upload(file: File, kind: string) {
    if (!session) throw new Error("Sign in before uploading");
    const ext = file.name.split(".").pop()?.toLowerCase();
    const allowed =
      kind === "lora"
        ? ["safetensors"]
        : kind === "video"
          ? ["mp4", "mov", "webm"]
          : ["jpg", "jpeg", "png", "webp"];
    if (!ext || !allowed.includes(ext))
      throw new Error(`Choose ${allowed.join(", ")} files`);
    if (
      file.size < 1 ||
      file.size > (kind === "image" ? 20 * 1024 ** 2 : 5 * 1024 ** 3)
    )
      throw new Error(
        "File exceeds the limit (images 20 MB, video / LoRA 5 GB)",
      );
    if (kind === "video") {
      setMotionPreviewUrl(URL.createObjectURL(file));
      setUploadedMotionId("");
      setMotionTemplateSaved(false);
      setMotionDescription("");
      setMotionTemplateName(file.name.replace(/\.[^.]+$/, ""));
      setMotionTemplateActions("");
      setMotionTemplateScene("");
      setMotionTemplatePrompt("");
      setUploadNotice("");
    }
    setProgress(0);
    try {
      uploadRef.current = true;
      const displayName = kind === "video" ? file.name : undefined;
      const data = await localUpload(file, kind, setProgress, displayName);
      if (kind === "image") await queue("profile", { asset_id: data.id });
      await refresh();
      if (kind === "video") {
        setUploadedMotionId(data.id);
        setUploadNotice(
          "Motion video saved. Add the template details below, then save it or keep editing.",
        );
      } else {
        setUploadNotice(
          kind === "image"
            ? "Reference saved. DeepSeek profile is queued. This window stays open while you continue."
            : "LoRA uploaded to your library. This window stays open.",
        );
      }
    } finally {
      setProgress(null);
      uploadRef.current = null;
    }
  }
  async function signIn(form: FormData) {
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: String(form.get("email")),
        password: String(form.get("password")),
      }),
    });
    if (!response.ok) throw Error((await response.json()).error);
    const data = await response.json();
    setSession({ user: { id: data.user.id, email: data.user.email } });
  }
  function close() {
    if (!busy) {
      setProfileJobId("");
      setModal(null);
      setUploadedMotionId("");
      setMotionTemplateSaved(false);
      setMotionPreviewUrl("");
      setUploadNotice("");
      setMotionTemplateName("");
      setMotionTemplateScene("");
      setMotionTemplateActions("");
    }
  }
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/">
          c<span>✳</span>
          <div>
            character
            <br />
            <strong>studio</strong>
          </div>
        </a>
        <nav aria-label="Studio sections">
          {primaryTabs.map((t) => (
            <Fragment key={t}>
            {navHeadings[t] && <span className="nav-heading" aria-hidden="true">{navHeadings[t]}</span>}
            <a
              href={sectionPaths[t]}
              title={tabHints[t]}
              aria-label={t === "Connections" ? "Settings" : t}
              aria-current={tab === t ? "page" : undefined}
              className={tab === t ? "button nav active" : "button nav"}
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  navigate(t);
                }
              }}
            >
              <span className="nav-icon" aria-hidden="true">{icons[t]}</span>
              <span className="nav-label">{t === "Connections" ? "Settings" : t}</span>
              <span className="nav-short" aria-hidden="true">{shortTabLabels[t] ?? (t === "Connections" ? "Settings" : t)}</span>
              {t === "Queue" &&
                jobs.some((j) => ["queued", "running"].includes(j.status)) && (
                  <i aria-label="Jobs active" />
                )}
            </a>
            </Fragment>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="avatar-small">CS</span>
          <div>
            {session ? "Your workspace" : "Local preview"}
            <small>{session?.user.email || "Connect to start creating"}</small>
          </div>
        </div>
      </aside>
      <main>
        <header className="workspace-header">
          <div className="breadcrumb">
            Workspace <span>/</span> {tab === "Connections" ? "Settings" : tab}
          </div>
          <div className="header-actions">
            <span className="private">◈ Private studio</span>
            <label className="nsfw-toggle" title="Show scenes you have flagged NSFW. Display preference only.">
              <input
                type="checkbox"
                role="switch"
                checked={nsfw}
                onChange={(event) => toggleNsfw(event.target.checked)}
              />
              <span className="nsfw-track" aria-hidden="true" />
              NSFW
            </label>
            {session && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() =>
                  void action(async () => {
                    const r = await fetch("/api/auth", { method: "DELETE" });
                    if (!r.ok) throw Error("Could not sign out. Try again.");
                    setSession(null);
                  })
                }
              >
                Sign out
              </button>
            )}
          </div>
        </header>
        {podIdleMinutes > 0 && (
          <div className="notice" role="status">
            Your GPU pod looks idle: nothing has been queued or running for {podIdleMinutes} minutes. If you are not about to queue more, stop it in RunPod to save credits.
          </div>
        )}
        {message && (
          <div className="notice" role="status">
            {message}
            <button
              aria-label="Dismiss notification"
              onClick={() => setMessage("")}
            >
              ×
            </button>
          </div>
        )}
        {!session && !authLoading && (
          <section className="connection-banner">
            <div>
              <strong>Sign in to your private studio</strong>
              <p>
                Use your local studio password. The first sign-in creates the
                local account.
              </p>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void action(() => signIn(new FormData(e.currentTarget)));
              }}
            >
              <input
                name="email"
                autoComplete="username"
                type="email"
                placeholder="Email address"
                aria-label="Email address"
                required
              />
              <input
                name="password"
                autoComplete="current-password"
                type="password"
                placeholder="Password"
                aria-label="Password"
                required
              />
              <button disabled={busy}>
                {busy ? "Signing in..." : "Sign in"}
              </button>
            </form>
          </section>
        )}
        <div className="page-content">
          {tab !== "Image generator" && !(["Generation", "Cinema", "Enhance"].includes(tab) && session) && <div className="page-heading">
            <div>
              <h1>{tab === "Connections" ? "Settings" : tab}</h1>
              <p>
                {tab === "Characters"
                  ? "One identity. Endless possibilities."
                  : tab === "Library"
                    ? "Every finished video and image. Press Post to add one to its character's grid."
                  : tab === "Scene library"
                      ? "Save a set of starting images for each pose or look."
                    : tab === "Locations"
                      ? "Save places to use as backgrounds, with a description DeepSeek can read."
                    : tab === "Motion library"
                      ? "Explore motion clips and choose a performance for your character."
                      : tab === "LoRA library"
                        ? "Bring your own style and character weights."
                        : tab === "Queue"
                          ? "Follow every import, profile, and render."
                          : tab === "AI prompts"
                            ? "Inspect the exact instructions sent to each AI."
                            : tab === "Generation" || tab === "Cinema"
                              ? "Sign in to generate a video."
                              : "Manage your studio and service settings."}
              </p>
            </div>
            {["Characters", "Motion library", "LoRA library"].includes(tab) && (
              <button
                disabled={!session}
                onClick={() =>
                  setModal(
                    tab === "Characters"
                      ? "image"
                      : tab === "Motion library"
                        ? "video"
                        : "lora",
                  )
                }
              >
                ＋{" "}
                {tab === "Characters"
                  ? "New character"
                  : tab === "Motion library"
                    ? "Import motion"
                    : "Import LoRA"}
              </button>
            )}
          </div>}
          {(authLoading || dataLoading) && (
            <p className="studio-loading" role="status">
              Loading your workspace…
            </p>
          )}
          {tab === "Library" && session && <Library />}
          {tab === "Scene library" && session && <SceneStudio />}
          {tab === "Locations" && session && <LocationStudio />}
          {tab === "Generation" && session && (
            <H3Studio
              key={session.user.id}
              userId={session.user.id}
              initialCharacterId={generationCharacter}
              characters={characters.map((item) => ({ id: item.id, name: item.name, assetId: item.asset_id, image: asset(item.asset_id)?.url, preserveDetails: item.preserve_details }))}
              loras={assets.filter((item) => item.kind === "lora")}
            />
          )}
          {tab === "Cinema" && session && (
            <CinemaStudio key={`cinema-${session.user.id}`} userId={session.user.id} initialCharacterId={generationCharacter}
              characters={characters.map((item) => ({ id: item.id, name: item.name, image: asset(item.asset_id)?.url }))} />
          )}
          {tab === "Enhance" && session && <ReferenceEnhancer userId={session.user.id} characters={characters.map(({ id, name }) => ({ id, name }))} />}
          {tab === "Image generator" && !authLoading && (
            <><ImageGenerator
              signedIn={Boolean(session)}
              onStore={async (file, characterId) => { const result = await localUpload(file, "image", setProgress); if (characterId) await assignMedia(result.id, characterId); else window.dispatchEvent(new Event("studio-media-changed")); setProgress(null); await refresh(); }}
              characters={characters.map((item) => ({ id: item.id, name: item.name }))}
            /><details style={{ marginTop: 32 }}><summary>Edit an image with AI (Qwen)</summary><ImageEdit characters={characters.map(({ id, name }) => ({ id, name }))} /></details></>
          )}
          {tab === "Characters" && !authLoading && !dataLoading && (
            <>
              <div className="character-strip">
                {characters.map((c) => (
                  <button
                    key={c.id}
                    className={`character-chip ${character?.id === c.id ? "selected" : ""}`}
                    onClick={() => setSelected(c.id)}
                  >
                    {asset(c.asset_id)?.url ? (
                      <img src={asset(c.asset_id)?.url} alt="" />
                    ) : (
                      <span>◈</span>
                    )}
                    <span>{c.name}</span>
                  </button>
                ))}
                <button
                  className="new-chip"
                  disabled={!session}
                  onClick={() => setModal("image")}
                >
                  ＋<span>Create character</span>
                </button>
              </div>
              {character ? (
                <>
                  <section className="profile">
                    <CharacterReferences key={"slideshow-" + character.id} characterId={character.id}
                      name={character.name} slideshow originalId={character.asset_id} originalUrl={asset(character.asset_id)?.url} />
                    <div className="profile-body">
                      <div className="profile-topline">
                        <span className="eyebrow">CHARACTER PROFILE</span>
                        <span className="ai-label">✧ {character.model?.startsWith("orcarouter/") ? "Qwen" : "DeepSeek"}</span>
                      </div>
                      <h2>{character.name}</h2>
                      {character.username && (
                        <p className="character-username">
                          @{character.username}
                        </p>
                      )}
                      <p className="bio">{character.bio}</p>
                      <p className="character-appearance">
                        {[
                          character.physical_description ||
                            character.appearance,
                          character.hair_color &&
                            `Hair: ${character.hair_color}`,
                          character.eye_color && `Eyes: ${character.eye_color}`,
                          character.clothing &&
                            `Clothing: ${character.clothing}`,
                          character.distinctive_features,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <div className="tags">
                        {character.tags.map((t) => (
                          <span key={t}>{t}</span>
                        ))}
                      </div>
                      <div className="stats">
                        <div>
                          <strong>{gallery.length}</strong>
                          <span>generations</span>
                        </div>
                        <div>
                          <strong>
                            {
                              new Set(gallery.map((g) => g.settings.motion_id))
                                .size
                            }
                          </strong>
                          <span>motion references</span>
                        </div>
                        <div>
                          <strong>01</strong>
                          <span>original reference</span>
                        </div>
                      </div>
                      <div className="profile-buttons">
                        <button onClick={() => {
                          setGenerationCharacter(character.id);
                          navigate("Generation");
                        }}>Generate video</button>
                        <button
                          className="secondary"
                          onClick={() => {
                            setProfileFeedback("");
                            setModal("edit");
                          }}
                        >
                          Edit profile
                        </button>
                        <button className="text-button danger-text" onClick={() => setModal("delete-character")}>Delete character</button>
                      </div>
                      <small className="muted">
                        Fictional profile · generated with {character.model}
                      </small>
                    </div>
                  </section>
                  <CharacterReferences key={character.id} characterId={character.id} originalId={character.asset_id} originalUrl={asset(character.asset_id)?.url} />
                  <CharacterMedia key={character.id} characterId={character.id} />
                  <CharacterPosts key={"posts-" + character.id} characterId={character.id} onOpenVideo={(assetId) => {
                    const g = gallery.find((item) => item.asset_id === assetId);
                    if (!g || asset(g.asset_id)?.trashed) return false;
                    setDetail(g);
                    return true;
                  }} />
                </>
              ) : (
                <section className="welcome">
                  <div className="collage-placeholder">
                    <div />
                    <div />
                    <div />
                    <span>◈</span>
                  </div>
                  <div className="eyebrow">MEET YOUR NEXT CHARACTER</div>
                  <h2>
                    Start with a face.
                    <br />
                    Build a whole world.
                  </h2>
                  <p>
                    Upload a reference. DeepSeek creates the profile.
                    <br />
                    Bring it to life with your own motion and LoRAs.
                  </p>
                </section>
              )}
            </>
          )}
          {tab === "Motion library" && (
            <MotionLibrary
              signedIn={Boolean(session)}
              busy={busy}
              hasCharacter={Boolean(character)}
              motions={motions}
              templates={motionTemplates}
              onDelete={(id) => void action(() => deleteRenderTemplate(id))}
              onDownload={(id) =>
                void action(async () => {
                  await downloadAsset(id);
                })
              }
              onUse={(id, recipe) => {
                setStarter(recipe.starter || null);
                setEngine(
                  String(
                    recipe.template?.settings.mode ||
                      recipe.starter?.mode ||
                      "animate",
                  ),
                );
                setPendingTemplateId(recipe.template?.id || "");
                setSelectedMotionId(id);
                setMotionDimensions(null);
                setModal("render");
              }}
              onImport={(s, withCharacter) =>
                void action(async () => {
                  if (
                    !motions.some(
                      (a) =>
                        starters.find((x) => x.id === a.example)?.video ===
                        s.video,
                    ) &&
                    !jobs.some(
                      (j) =>
                        ["queued", "running"].includes(j.status) &&
                        j.payload.url === s.video,
                    )
                  )
                    await queue("import", {
                      url: s.video,
                      kind: "video",
                      name: s.motionName,
                    });
                  if (
                    withCharacter &&
                    !assets.some(
                      (a) =>
                        a.kind === "image" &&
                        starters.find((x) => x.id === a.example)?.image ===
                          s.image,
                    ) &&
                    !jobs.some(
                      (j) =>
                        ["queued", "running"].includes(j.status) &&
                        j.payload.url === s.image,
                    )
                  )
                    await queue("import", {
                      url: s.image,
                      kind: "image",
                      name: s.imageName,
                    });
                  setMessage(
                    "Example requested. Once the motion and character are ready, choose Use with character.",
                  );
                })
              }
            />
          )}
          {tab === "LoRA library" && (
            <section className="lora-library">
              <div className="lora-library-intro"><div><span className="lora-eyebrow">YOUR ADAPTERS</span><h2>LoRA library</h2><p>Keep your adapters and their settings in one place.</p></div><button type="button" disabled={!session} onClick={() => setModal("lora")}>Upload a LoRA</button></div>
              {session && <StudioLoras assets={assets} />}
              <details className="lora-import"><summary>Import from a download link</summary>
              <form className="lora-import-form" onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const values = new FormData(form);
                void action(async () => {
                  await queue("import", { url: values.get("url"), name: values.get("name"), trigger_words: values.get("trigger_words"), lora_type: values.get("lora_type"), kind: "lora" });
                  form.reset();
                  setMessage("LoRA download queued. It will appear here when ready; check the queue for progress or errors.");
                });
              }}>
                <h2>Import from a link</h2>
                <p>Save a direct .safetensors download to this server, ready to select for a generation.</p>
                <label>LoRA name<input name="name" required maxLength={120} placeholder="My H3 LoRA" /></label>
                <label>Direct HTTPS download link<input name="url" type="url" required placeholder="https://…" /></label>
                <div className="lora-type" role="radiogroup" aria-label="LoRA is for"><span>For</span><label><input type="radio" name="lora_type" value="video" defaultChecked /> Video</label><label><input type="radio" name="lora_type" value="image" /> Image</label></div>
                <label>Trigger words (optional)<input name="trigger_words" maxLength={2000} placeholder="word or phrase, another trigger" /></label>
                <p className="muted">Use a direct download URL or a Hugging Face file link. Some sources require access credentials.</p>
                <button disabled={!session || busy}>Download to library</button>
                {jobs.filter((job) => job.kind === "import" && job.payload.kind === "lora" && ["queued", "running", "failed"].includes(job.status)).slice(0, 5).map((job) => <p key={job.id} role="status">{String(job.payload.name)} · {job.status} · {job.error || job.stage}</p>)}
              </form>
              </details>
              <div className="library-toolbar"><input placeholder="Search LoRAs…" aria-label="Search LoRAs" value={search} onChange={(e) => setSearch(e.target.value)} /><span>{assets.filter((a) => a.kind === "lora").length} in library</span></div>
              <div className="lora-list">{assets.filter((a) => a.kind === "lora" && a.name.toLowerCase().includes(search.toLowerCase())).map((a) => <article className="lora-card" key={a.id}>
                <div className="lora-card-header"><div className="lora-icon" aria-hidden="true">✳</div><div className="lora-card-title"><h3>{a.name}</h3><small>{(a.size / 1024 ** 2).toFixed(1)} MB · safetensors</small></div><span className="lora-weight">{loraType(a) === "image" ? "Image" : "Video"} · {a.default_weight ?? 0.8} default</span></div>
                <div className="lora-facts"><div><span>TRIGGER WORDS</span><p>{a.trigger_words || "None set"}</p></div><div><span>SOURCE</span><p>{a.source_url?.startsWith("https://") ? <a href={a.source_url} target="_blank" rel="noopener noreferrer">Open download link ↗</a> : "Not saved"}</p></div></div>
                {loraAudit[a.id]?.mismatch && <p className="lora-warning" role="alert">
                  This file was {loraAudit[a.id].evidence}, but it is set to <strong>{loraAudit[a.id].stored}</strong>, so it is applied to the wrong stage.{" "}
                  <button type="button" className="text-button" disabled={busy} onClick={() => void action(async () => {
                    const response = await fetch(`/api/loras/${encodeURIComponent(a.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source_url: a.source_url || "", trigger_words: a.trigger_words || "", default_weight: a.default_weight ?? null, lora_type: loraAudit[a.id].detected }) });
                    const result = await response.json();
                    if (!response.ok) throw Error(result.error || "Could not change the LoRA type.");
                    await refresh();
                    await loadLoraAudit();
                    setMessage(`Switched to ${loraAudit[a.id].detected}.`);
                  })}>Switch to {loraAudit[a.id].detected}</button>
                </p>}
                {Boolean(loraAudit[a.id]?.captions?.count) && <details className="lora-captions"><summary>Training captions ({loraAudit[a.id].captions!.count})</summary>
                  <p className="muted">Examples of how this LoRA's training images were described. Prompts worded like these usually trigger its style most reliably.</p>
                  <ul>{loraAudit[a.id].captions!.samples.map((caption, index) => <li key={index}>{caption}</li>)}</ul>
                </details>}
                <details className="lora-edit"><summary>Edit details</summary><form key={`${a.id}:${a.source_url || ""}:${a.trigger_words || ""}:${a.default_weight}`} onSubmit={(event) => { event.preventDefault(); const values = new FormData(event.currentTarget); void action(async () => { const weight = String(values.get("default_weight") || "").trim(); const response = await fetch(`/api/loras/${encodeURIComponent(a.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: String(values.get("name") || "").trim(), source_url: String(values.get("source_url") || "").trim(), trigger_words: String(values.get("trigger_words") || ""), default_weight: weight === "" ? null : Number(weight), lora_type: String(values.get("lora_type") || "video") }) }); const result = await response.json(); if (!response.ok) throw Error(result.error || "Could not save LoRA details."); await refresh(); setMessage("LoRA details saved."); }); }}>
                  <label>Name<input name="name" maxLength={200} defaultValue={a.name} required /></label><label>Download link<input name="source_url" type="url" maxLength={8192} defaultValue={a.source_url || ""} placeholder="https://…" /></label><label>Trigger words <small>Optional · comma-separated</small><textarea name="trigger_words" rows={2} maxLength={2000} defaultValue={a.trigger_words || ""} placeholder="Leave empty if none are needed" /></label><label>For<select name="lora_type" defaultValue={loraType(a)}><option value="video">Video</option><option value="image">Image</option></select></label><label>Default weight <small>Used when newly selected</small><input name="default_weight" type="number" min={-2} max={2} step="0.05" defaultValue={a.default_weight ?? ""} placeholder="0.8" /></label><button type="submit" disabled={busy}>Save details</button></form></details>
                <div className="lora-card-actions"><button className="text-button" type="button" onClick={() => void action(async () => { await downloadAsset(a.id); })}>Download file</button><button className="text-button lora-delete" type="button" disabled={busy} onClick={() => { if (!window.confirm(`Remove “${a.name}” from your LoRA library? A recovery copy will be kept on this server.`)) return; void action(async () => { const response = await fetch(`/api/loras/${encodeURIComponent(a.id)}`, { method: "DELETE" }); const result = await response.json(); if (!response.ok) throw Error(result.error || "Could not remove LoRA."); await refresh(); setMessage("LoRA removed. A recovery copy remains on this server."); }); }}>Remove</button></div>
              </article>)}</div>
              {!assets.some((a) => a.kind === "lora" && a.name.toLowerCase().includes(search.toLowerCase())) && <p className="lora-empty">{search ? "No LoRAs match your search." : "Your library is empty. Upload a file or import a download link to get started."}</p>}
              <p className="lora-hint">Trigger words are added only to the stage where a LoRA is active. Defaults apply when you add it; existing selections stay unchanged.</p>
            </section>
          )}

          {tab === "Queue" && (
            <section className="queue">
              {jobs.length ? (
                jobs.map((j) => (
                  <article key={j.id}>
                    <span className={`status ${j.status}`}>{j.status}</span>
                    <div>
                      <h3>
                        {j.kind === "video_caption" ? "Video caption export" : j.kind === "image_edit" ? "Image edit" : j.kind === "enhance" ? "Reference enhancement" : ["render", "h3"].includes(j.kind)
                          ? "Video generation"
                          : j.kind === "profile"
                            ? "AI character profile"
                            : "Link import"}
                      </h3>
                      <p>{j.error || j.stage}</p>
                      <small>{j.id}</small>
                    </div>
                    {j.status === "complete" &&
                      ["render", "h3"].includes(j.kind) &&
                      generations.some((g) => g.job_id === j.id) && (
                        <button
                          className="secondary"
                          disabled={Boolean(asset(generations.find((g) => g.job_id === j.id)!.asset_id)?.trashed)}
                          title={asset(generations.find((g) => g.job_id === j.id)!.asset_id)?.trashed ? "Restore this video from trash first" : undefined}
                          onClick={() => {
                            setMessage("");
                            setDetail(
                              generations.find((g) => g.job_id === j.id)!,
                            );
                          }}
                        >
                          View video
                        </button>
                      )}
                    {j.status === "complete" && j.kind === "video_caption" && (
                      <button className="secondary" disabled={Boolean(asset(j.id)?.trashed)} onClick={() => void action(() => downloadAsset(j.id))}>{asset(j.id)?.trashed ? "Video is in trash" : "Download captioned video"}</button>
                    )}
                    {j.status === "failed" && j.kind !== "video_caption" && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            if (j.kind === "render")
                              await queue("retry_render", { id: j.id });
                            else await queue(j.kind, j.payload);
                            setMessage("New attempt queued.");
                          })
                        }
                      >
                        Retry
                      </button>
                    )}
                    {j.status === "queued" && (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() =>
                          void action(async () => deleteQueuedJob(j.id))
                        }
                      >
                        Delete
                      </button>
                    )}
                  </article>
                ))
              ) : (
                <div className="gallery-empty">
                  <h3>All quiet in the studio</h3>
                  <p>Your jobs will appear here as you create.</p>
                </div>
              )}
            </section>
          )}
          {tab === "AI prompts" && (
            <section className="prompt-history">
              {session && <QwenSystemPrompts provider="deepseek" />}
              {false && <>
              <div className="prompt-history-tools">
                <p>
                  DeepSeek profile requests and ComfyUI video prompts are
                  recorded here. Video prompts are assembled from saved
                  character details and the selected template without a
                  per-render DeepSeek request. Reference files are listed by
                  type, not copied into the prompt log.
                </p>
                <input
                  aria-label="Search prompt history"
                  placeholder="Search provider, model, or prompt text"
                  value={promptSearch}
                  onChange={(event) => setPromptSearch(event.target.value)}
                />
              </div>
              {promptLoading && !promptLogs.length ? (
                <div className="gallery-empty">
                  <p>Loading prompt history…</p>
                </div>
              ) : filteredPromptLogs.length ? (
                <div className="prompt-list">
                  {filteredPromptLogs.map((item) => {
                    const hasRevision =
                      item.edited_system_prompt !== null ||
                      item.edited_user_prompt !== null;
                    const systemPrompt =
                      item.edited_system_prompt ?? item.system_prompt;
                    const userPrompt =
                      item.edited_user_prompt ?? item.user_prompt;
                    const isComfy = item.provider.includes("ComfyUI");
                    const editing = editingPromptId === item.id;
                    return (
                      <article className="prompt-card" key={item.id}>
                        <div className="prompt-card-head">
                          <div>
                            <span className="prompt-provider">
                              {item.provider}
                            </span>
                            <h3>{item.purpose}</h3>
                            {item.purpose === "Video prompt writing" && (
                              <small>Previous workflow · history only</small>
                            )}
                            <small>{item.model}</small>
                          </div>
                          <time dateTime={item.created_at}>
                            {new Date(
                              item.created_at.replace(" ", "T") + "Z",
                            ).toLocaleString()}
                          </time>
                        </div>
                        <div className="prompt-meta">
                          {item.job_id && (
                            <span>Job {item.job_id.slice(0, 8)}</span>
                          )}
                          {item.attachments?.map((attachment) => (
                            <span key={attachment}>＋ {attachment}</span>
                          ))}
                        </div>
                        <details>
                          <summary>
                            {hasRevision
                              ? "View saved revision"
                              : "View prompts"}
                          </summary>
                          {editing ? (
                            <div className="prompt-editor">
                              {item.system_prompt && (
                                <label>
                                  System prompt
                                  <textarea
                                    rows={6}
                                    value={promptDraftSystem}
                                    onChange={(event) =>
                                      setPromptDraftSystem(event.target.value)
                                    }
                                  />
                                </label>
                              )}
                              {isComfy ? (
                                <>
                                  <label>
                                    Positive prompt
                                    <textarea
                                      rows={6}
                                      value={promptDraftPositive}
                                      onChange={(event) =>
                                        setPromptDraftPositive(
                                          event.target.value,
                                        )
                                      }
                                    />
                                  </label>
                                  <label>
                                    Negative prompt
                                    <textarea
                                      rows={4}
                                      value={promptDraftNegative}
                                      onChange={(event) =>
                                        setPromptDraftNegative(
                                          event.target.value,
                                        )
                                      }
                                    />
                                  </label>
                                </>
                              ) : (
                                <label>
                                  User prompt
                                  <textarea
                                    rows={7}
                                    value={promptDraftUser}
                                    onChange={(event) =>
                                      setPromptDraftUser(event.target.value)
                                    }
                                  />
                                </label>
                              )}
                              <p className="muted">
                                {isComfy
                                  ? "This edit applies when you choose Create variation on this generation."
                                  : item.purpose === "Video prompt writing"
                                    ? "This retired prompt is kept for your records."
                                    : "This edit applies to the next matching DeepSeek request."}
                              </p>
                              <div className="prompt-actions">
                                <button
                                  disabled={promptSaving}
                                  onClick={() => void savePromptRevision(item)}
                                >
                                  {promptSaving ? "Saving…" : "Save revision"}
                                </button>
                                <button
                                  className="secondary"
                                  disabled={promptSaving}
                                  onClick={() => setEditingPromptId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              {hasRevision && (
                                <span className="prompt-revision-badge">
                                  Saved revision
                                </span>
                              )}
                              {systemPrompt && (
                                <div className="prompt-text-block">
                                  <h4>
                                    {hasRevision
                                      ? "Saved system prompt"
                                      : "System prompt"}
                                  </h4>
                                  <pre>{systemPrompt}</pre>
                                </div>
                              )}
                              <div className="prompt-text-block">
                                <h4>
                                  {isComfy
                                    ? "Positive and negative prompts"
                                    : "User prompt"}
                                </h4>
                                <pre>{displayPrompt(userPrompt, isComfy)}</pre>
                              </div>
                              <div className="prompt-actions">
                                <button
                                  className="secondary"
                                  onClick={() => editPrompt(item)}
                                >
                                  Edit prompt
                                </button>
                                <button
                                  className="secondary"
                                  onClick={() =>
                                    void action(async () => {
                                      await copyText(
                                        [systemPrompt, userPrompt]
                                          .filter(Boolean)
                                          .join("\n\n"),
                                      );
                                      setMessage("Prompts copied.");
                                    })
                                  }
                                >
                                  Copy prompts
                                </button>
                                {hasRevision && (
                                  <button
                                    className="secondary"
                                    disabled={promptSaving}
                                    onClick={() =>
                                      void savePromptRevision(item, true)
                                    }
                                  >
                                    Discard revision
                                  </button>
                                )}
                              </div>
                              {hasRevision && (
                                <details className="prompt-original">
                                  <summary>Originally sent</summary>
                                  {item.system_prompt && (
                                    <pre>{item.system_prompt}</pre>
                                  )}
                                  <pre>
                                    {displayPrompt(item.user_prompt, isComfy)}
                                  </pre>
                                </details>
                              )}
                            </>
                          )}
                        </details>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="gallery-empty">
                  <h3>
                    {promptSearch ? "No matching prompts" : "No AI prompts yet"}
                  </h3>
                  <p>
                    New DeepSeek profile and ComfyUI render prompts will appear
                    here.
                  </p>
                </div>
              )}
              </>}
            </section>
          )}
          {tab === "Connections" && (
            <>
              <div className="setup-grid">
                <SettingsPanel key={session?.user.id || "guest"} />
                <ConnectionChecks signedIn={Boolean(session)} />
                {session && <PodModels />}
              </div>
            </>
          )}
        </div>
        <footer>
          CHARACTER STUDIO <span>Your characters. Your creative space.</span>
        </footer>
      </main>
      {modal && (
        <div className="modal-backdrop" onClick={close}>
          <section
            className={modal === "render" ? "modal modal-wide" : "modal"}
            role={modal === "delete-character" ? "alertdialog" : "dialog"}
            aria-modal="true"
            aria-labelledby="modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close dialog"
              disabled={busy}
              onClick={close}
            >
              ×
            </button>
            <span className="eyebrow">CHARACTER STUDIO</span>
            <h2 id="modal-title">
              {modal === "delete-character" ? "Delete character?"
                : modal === "quick"
                ? "Quick render"
                : modal === "render"
                  ? "Set the scene"
                  : modal === "edit"
                    ? "Edit character profile"
                    : modal === "image"
                      ? "A new character"
                      : modal === "video"
                        ? "Create motion template"
                        : "Import a LoRA"}
            </h2>
            {modal === "delete-character" && character && (
              <>
                <p>Delete <strong>{character.name}</strong> from Characters? Reference files and rendered videos are kept. You can still open completed videos from Queue.</p>
                <div className="profile-actions">
                  <button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
                  <button className="danger-button" type="button" disabled={busy} onClick={() => void action(async () => {
                    const response = await fetch("/api/characters/" + encodeURIComponent(character.id), { method: "DELETE" });
                    if (!response.ok) throw Error((await response.json()).error || "Could not delete character.");
                    setCharacters((items) => items.filter((item) => item.id !== character.id));
                    setSelected("");
                    setGenerationCharacter((id) => id === character.id ? "" : id);
                    setProfileJobId("");
                    setModal(null);
                    await refresh();
                    setMessage("Character deleted.");
                  })}>{busy ? "Deleting…" : "Delete character"}</button>
                </div>
              </>
            )}
            {modal === "quick" && (
              <QuickRender
                busy={busy}
                onSubmit={(f) =>
                  void action(async () => {
                    const reference = f.get("reference") as File,
                      video = f.get("motion") as File;
                    if (!reference?.size || !video?.size)
                      throw new Error("Choose an image and a motion video");
                    setProgress(0);
                    uploadRef.current = true;
                    try {
                      const image = await localUpload(reference, "image", (v) =>
                        setProgress(Math.round(v / 2)),
                      );
                      const motion = await localUpload(video, "video", (v) =>
                        setProgress(50 + Math.round(v / 2)),
                      );
                      const preset = String(f.get("preset"));
                      const settings = {
                        length_mode: String(f.get("length_mode") || "windowed"),
                        motion_id: motion.id,
                        lora_strength: 0.8,
                        mode: preset === "animate" ? "animate" : "remix",
                        control: "video",
                        aspect: "source",
                        motion_guidance: "faithful",
                        special_actions: String(f.get("special_actions") || ""),
                        template_prompt: String(f.get("template_prompt") || ""),
                        scene: String(f.get("scene") || ""),
                        camera: "Follow template",
                        seed: 42,
                        quality: String(f.get("quality") || "standard"),
                        enhancement: String(f.get("enhancement") || "off"),
                        template: "Custom",
                        start: 0,
                      };
                      await queue("profile", {
                        asset_id: image.id,
                        render_after: settings,
                      });
                      setModal(null);
                      navigate("Queue");
                      setMessage(
                        "Character profile and video generation queued.",
                      );
                    } finally {
                      setProgress(null);
                      uploadRef.current = null;
                    }
                  })
                }
              />
            )}
            {["image", "video", "lora"].includes(modal) && (
              <>
                <p>
                  {modal === "image"
                    ? "DeepSeek creates a fictional bio and separate appearance details. Replacement uses the reference photo and your saved details to preserve."
                    : modal === "lora"
                      ? "Upload MiniMax H3-compatible LoRAs in .safetensors format. Check whether each supports Ref2VA, FL2VA, or both."
                      : "Choose an MP4, MOV, or WebM. Preview it on loop, add directions, and save the recipe to your motion library."}
                </p>
                <label
                  className={`dropzone ${modal === "video" && motionPreviewUrl ? "motion-preview-dropzone" : ""} ${busy ? "disabled" : ""}`}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!busy && e.dataTransfer.files[0])
                      void action(() => upload(e.dataTransfer.files[0], modal));
                  }}
                >
                  {modal === "video" && motionPreviewUrl ? (
                    <video
                      className="motion-upload-preview"
                      src={motionPreviewUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      aria-label="Looping preview of selected motion video"
                    />
                  ) : (
                    <span>↑</span>
                  )}
                  <strong>
                    {progress !== null
                      ? `Uploading ${progress}%`
                      : modal === "video" && motionPreviewUrl
                        ? "Motion preview · click or drop to replace"
                        : "Drag & drop your file here"}
                  </strong>
                  <span>or click to browse</span>
                  <small>
                    {modal === "image"
                      ? "JPG, PNG, WebP · up to 20 MB"
                      : modal === "video"
                        ? "MP4, MOV, WebM · up to 5 GB"
                        : "Safetensors · up to 5 GB"}
                  </small>
                  <input
                    type="file"
                    disabled={busy}
                    accept={
                      modal === "image"
                        ? ".jpg,.jpeg,.png,.webp"
                        : modal === "video"
                          ? ".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
                          : ".safetensors"
                    }
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      if (file) void action(() => upload(file, modal));
                    }}
                  />
                </label>
                {modal === "image" && <MediaPicker kind="image" label="Create a character from a saved image" disabled={busy} onSelect={(item) => void action(async () => { await queue("profile", { asset_id: item.id }); setUploadNotice("Saved image selected. Character profile generation queued."); })} />}
                {uploadNotice && <p className="notice">{uploadNotice}</p>}
                {modal === "video" && (
                  <>
                    <label>
                      Template name
                      <input
                        value={motionTemplateName}
                        maxLength={120}
                        required
                        placeholder="e.g. Evening run with glance back"
                        onChange={(e) => setMotionTemplateName(e.target.value)}
                      />
                    </label>
                    <label>
                      Short description
                      <input
                        value={motionDescription}
                        maxLength={100}
                        placeholder="e.g. Quick turn and a wave"
                        onChange={(e) => setMotionDescription(e.target.value)}
                      />
                    </label>
                    <PromptField
                      label="Scene direction (optional)"
                      name="scene"
                      onApply={setMotionTemplateScene}
                      value={motionTemplateScene}
                      maxLength={2000}
                      placeholder="A city park at golden hour…"
                      onChange={(e) => setMotionTemplateScene(e.target.value)}
                    />
                    <details className="advanced-options">
                      <summary>Style guidance (optional)</summary>
                      <PromptField
                        label="Style notes"
                        name="template_prompt"
                        onApply={setMotionTemplatePrompt}
                        value={motionTemplatePrompt}
                        maxLength={4000}
                        placeholder="Leave blank for the original scene and natural lighting."
                        onChange={(e) =>
                          setMotionTemplatePrompt(e.target.value)
                        }
                      />
                    </details>
                    <PromptField
                      label="Action direction (optional)"
                      name="special_actions"
                      onApply={setMotionTemplateActions}
                      value={motionTemplateActions}
                      maxLength={1500}
                      placeholder="Look back over the shoulder and give a small wave…"
                      onChange={(e) => setMotionTemplateActions(e.target.value)}
                    />
                    {uploadedMotionId && (
                      <button
                        className="full-width"
                        disabled={
                          busy ||
                          motionTemplateSaved ||
                          !motionTemplateName.trim()
                        }
                        onClick={() =>
                          void action(async () => {
                            await saveRenderTemplate(
                              motionTemplateName.trim(),
                              {
                                motion_id: uploadedMotionId,
                                length_mode: "windowed",
                                description: motionDescription.trim(),
                                lora_strength: 0.8,
                                mode: "animate",
                                control: "video",
                                aspect: "source",
                                motion_guidance: "faithful",
                                special_actions: motionTemplateActions,
                                template_prompt: motionTemplatePrompt,
                                scene: motionTemplateScene,
                                camera: "Follow template",
                                seed: Math.floor(Math.random() * 2147483647),
                                quality: "high",
                                template: "Custom",
                                start: 0,
                              },
                            );
                            setMotionTemplateSaved(true);
                            setUploadNotice(
                              "Recipe saved in the motion library. Close this window or choose another clip to start a new template.",
                            );
                          })
                        }
                      >
                        {motionTemplateSaved
                          ? "Saved to motion library"
                          : "Save motion template"}
                      </button>
                    )}
                  </>
                )}
                {progress !== null && <progress value={progress} max={100} />}
                <div className="divider">OR IMPORT FROM A LINK</div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void action(async () => {
                      await queue("import", {
                        url: f.get("url"),
                        kind: modal,
                        name: f.get("name"),
                      });
                      setModal(null);
                      navigate("Queue");
                      setMessage(
                        "Download queued. The worker will validate and import the file.",
                      );
                    });
                  }}
                >
                  <label>
                    File name
                    <input
                      name="name"
                      required
                      maxLength={120}
                      placeholder={
                        modal === "lora"
                          ? "My character LoRA"
                          : "Reference name"
                      }
                    />
                  </label>
                  <label>
                    Direct HTTPS download link
                    <input
                      name="url"
                      type="url"
                      required
                      placeholder="https://…"
                    />
                  </label>
                  <small className="muted">
                    Use a direct file link or a Hugging Face file link, including signed download links.
                    Social platform pages are not supported.
                  </small>
                  <button className="full-width" disabled={busy}>
                    Import from link
                  </button>
                </form>
              </>
            )}
            {modal === "render" && character && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void action(async () => {
                    const settings = renderSettingsFromForm(f, character.id);
                    await queue("render", settings);
                    setModal(null);
                    navigate("Queue");
                    setMessage("Generation queued.");
                  });
                }}
              >
                <div className="generation-preview">
                  <figure>
                    <img
                      src={asset(character.asset_id)?.url}
                      alt={`${character.name} character reference`}
                    />
                    <figcaption>
                      <span>01</span> Character reference
                    </figcaption>
                  </figure>
                  <figure>
                    {asset(selectedMotionId)?.url ? (
                      <video
                        key={selectedMotionId}
                        src={asset(selectedMotionId)?.url}
                        autoPlay
                        loop
                        muted
                        playsInline
                        aria-label="Looping preview of motion template"
                        onLoadedMetadata={(e) =>
                          setMotionDimensions({
                            width: e.currentTarget.videoWidth,
                            height: e.currentTarget.videoHeight,
                            duration: e.currentTarget.duration,
                          })
                        }
                      />
                    ) : (
                      <div className="generation-preview-empty">
                        {motions.length
                          ? "Choose a motion template below"
                          : "Add an upload or example in the Motion library first."}
                      </div>
                    )}
                    <figcaption>
                      <span>02</span> Motion template · loops as the source
                      reference
                    </figcaption>
                  </figure>
                </div>
                {motionDimensions && (
                  <p className="muted source-quality-note">
                    Template source: {motionDimensions.width} ×{" "}
                    {motionDimensions.height} px.
                    {Math.max(motionDimensions.width, motionDimensions.height) <
                      832 ||
                    Math.min(motionDimensions.width, motionDimensions.height) <
                      480
                      ? " This is a low-resolution source; generation cannot recover detail it does not contain."
                      : " Pixel size is adequate; sharpness and compression still matter."}
                  </p>
                )}
                <LengthPicker
                  duration={motionDimensions?.duration}
                  start={renderStart}
                  value={lengthMode}
                  onChange={setLengthMode}
                />
                <p className="muted">
                  Replacement uses the reference photo and follows the template
                  movement and lighting. Character details to preserve:{" "}
                  {character.preserve_details ||
                    "None added. Add glasses, markings, or other essentials in Edit character profile."}
                </p>
                <details className="advanced-options">
                  <summary>Template and render style</summary>
                  {motionTemplates.length > 0 && (
                    <label>
                      Load saved template
                      <select
                        value={pendingTemplateId}
                        onChange={(e) => {
                          setPendingTemplateId(e.target.value);
                        }}
                      >
                        <option value="">Start with current settings</option>
                        {motionTemplates.map((item) => (
                          <option value={item.id} key={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Render style
                    <select
                      name="mode"
                      value={engine}
                      onChange={(e) => {
                        setEngine(e.target.value);
                        if (e.target.value === "animate") {
                          const form = e.currentTarget.form!;
                          (
                            form.elements.namedItem(
                              "control",
                            ) as HTMLSelectElement
                          ).value = "video";
                          (
                            form.elements.namedItem(
                              "motion_guidance",
                            ) as HTMLSelectElement
                          ).value = "faithful";
                        }
                      }}
                    >
                      <option value="animate">
                        Replace subject · preserve scene
                      </option>
                      <option value="remix">
                        Guided remix · change the scene
                      </option>
                    </select>
                  </label>
                  <p className="muted">
                    Replacement follows the source performance. Use Guided Remix
                    when you want to change the action or background.
                  </p>
                </details>
                <label>
                  Motion reference
                  <select
                    name="motion"
                    required
                    value={selectedMotionId}
                    onChange={(e) => {
                      setMotionDimensions(null);
                      setSelectedMotionId(e.target.value);
                    }}
                  >
                    <option value="" disabled>
                      Select a video
                    </option>
                    {motions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <PromptField
                  label="Scene direction (optional)"
                  name="scene"
                  defaultValue={starter?.scene || ""}
                  maxLength={2000}
                  placeholder="A rooftop at golden hour, soft cinematic light…"
                />
                <PromptField
                  label="Action direction (optional)"
                  name="special_actions"
                  maxLength={1500}
                  placeholder="While running, briefly look back and give a small wave…"
                />
                <label>
                  Quality
                  <select name="quality" defaultValue="high">
                    <option value="standard">Standard</option>
                    <option value="draft">Draft · faster</option>
                    <option value="high">High detail · recommended</option>
                  </select>
                </label>
                <details className="advanced-options">
                  <summary>More options</summary>
                  <label>
                    Action template
                    <select
                      name="template"
                      defaultValue={starter?.template || "Custom"}
                    >
                      {["Dance", "Walk", "Run", "Gesture", "Custom"].map(
                        (x) => (
                          <option key={x}>{x}</option>
                        ),
                      )}
                    </select>
                  </label>
                  <label>
                    Motion input type
                    <select
                      name="control"
                      disabled={engine !== "remix"}
                      defaultValue={starter?.control || "video"}
                    >
                      <option value="video">
                        Original video · extract pose
                      </option>
                      <option value="pose">
                        Preprocessed pose · Fun Control only
                      </option>
                    </select>
                  </label>
                  <PromptField
                    label="Style guidance"
                    name="template_prompt"
                    maxLength={4000}
                    placeholder="Leave blank for the original scene and natural lighting."
                  />
                  <div className="form-row">
                    <label>
                      Framing
                      <select name="aspect" defaultValue="source">
                        <option value="source">Match motion video</option>
                        <option value="square">Square</option>
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>
                    <label>
                      Movement guidance
                      <select
                        name="motion_guidance"
                        disabled={engine !== "remix"}
                        defaultValue="faithful"
                      >
                        <option value="faithful">
                          Follow reference closely
                        </option>
                        <option value="relaxed">
                          Relax upper body · experimental
                        </option>
                      </select>
                    </label>
                  </div>
                  <p className="muted">
                    Keep this section at its defaults for the most grounded
                    result. Larger action changes may reduce motion fidelity.
                  </p>
                  <div className="form-row">
                    <label>
                      Camera
                      <select
                        name="camera"
                        defaultValue={starter?.camera || "Follow template"}
                      >
                        {[
                          "Follow template",
                          "Static",
                          "Slow dolly",
                          "Tracking",
                        ].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Optional output upscale
                    <select name="enhancement" defaultValue="off">
                      <option value="off">Off · keep generated detail</option>
                      <option value="lanczos2">
                        2× Lanczos, capped at 1080p · CPU only
                      </option>
                    </select>
                  </label>
                  <p className="muted">
                    The optional upscale increases pixel dimensions locally
                    after rendering. It uses no extra RunPod GPU time and does
                    not invent missing detail.
                  </p>
                  <div className="form-row">
                    <label>
                      Extra LoRA for this render
                      <select name="lora">
                        <option value="">Use workflow stack</option>
                        {assets
                          .filter((a) => a.kind === "lora")
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label>
                      LoRA weight
                      <input
                        name="strength"
                        type="number"
                        min={-2}
                        max={2}
                        step={0.05}
                        defaultValue={0.8}
                      />
                    </label>
                  </div>
                  <div className="form-row">
                    <label>
                      Seed
                      <input
                        name="seed"
                        type="number"
                        min={0}
                        max={2147483647}
                        defaultValue={starter?.seed ?? renderSeed}
                        required
                      />
                    </label>
                    <label>
                      Clip start (seconds)
                      <input
                        name="start"
                        max={
                          motionDimensions?.duration
                            ? Math.max(0, motionDimensions.duration - 0.000001)
                            : undefined
                        }
                        onChange={(e) =>
                          setRenderStart(
                            Math.max(0, e.target.valueAsNumber || 0),
                          )
                        }
                        type="number"
                        min={0}
                        step={0.1}
                        defaultValue={0}
                      />
                    </label>
                  </div>
                  <p className="muted">
                    Leave the seed unchanged to reproduce this render. Extra
                    LoRAs are experimental and may change identity or color.
                  </p>
                </details>
                <button
                  disabled={
                    busy ||
                    !selectedMotionId ||
                    Boolean(
                      motionDimensions?.duration &&
                      renderStart >= motionDimensions.duration,
                    )
                  }
                  className="full-width"
                >
                  ✧ Queue generation
                </button>
              </form>
            )}
            {modal === "edit" && character && profileJobId && (
              <section
                className="job-feedback"
                role="status"
                aria-live="polite"
              >
                <h3>
                  {profileJob?.status === "complete"
                    ? "Profile updated"
                    : ["failed", "cancelled"].includes(profileJob?.status || "")
                      ? "Profile update failed"
                      : "Updating character description"}
                </h3>
                {(!profileJob ||
                  ["queued", "running"].includes(profileJob.status)) && (
                  <progress aria-label="Regenerating character description" />
                )}
                <p>
                  {profileJob?.error ||
                    profileJob?.stage ||
                    "Queued for the coordinator"}
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setProfileJobId("");
                    if (
                      profileJob?.status !== "complete" &&
                      !["failed", "cancelled"].includes(
                        profileJob?.status || "",
                      )
                    ) {
                      setModal(null);
                      navigate("Queue");
                    }
                  }}
                >
                  {profileJob?.status === "complete" ||
                  ["failed", "cancelled"].includes(profileJob?.status || "")
                    ? "Back to profile"
                    : "View queue"}
                </button>
              </section>
            )}
            {modal === "edit" && character && !profileJobId && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void action(async () => {
                    const response = await fetch(
                      "/api/characters/" + character.id,
                      {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          name: f.get("name"),
                          bio: f.get("bio"),
                          username: f.get("username"),
                          physical_description: f.get("physical_description"),
                          hair_color: f.get("hair_color"),
                          eye_color: f.get("eye_color"),
                          clothing: f.get("clothing"),
                          distinctive_features: f.get("distinctive_features"),
                          visual_prompt: f.get("visual_prompt"),
                          preserve_details: f.get("preserve_details"),
                        }),
                      },
                    );
                    if (!response.ok)
                      throw Error((await response.json()).error);
                    await refresh();
                    setModal(null);
                    setMessage("Character profile saved.");
                  });
                }}
              >
                <label>
                  Name
                  <input
                    name="name"
                    defaultValue={character.name}
                    maxLength={100}
                    required
                  />
                </label>
                <label>
                  Biography
                  <textarea
                    name="bio"
                    defaultValue={character.bio}
                    maxLength={2000}
                    required
                  />
                </label>
                <label>
                  Physical description
                  <textarea
                    name="physical_description"
                    defaultValue={
                      character.physical_description || character.appearance
                    }
                    maxLength={1200}
                  />
                </label>
                <label>
                  Optional details to emphasize in generation
                  <textarea
                    name="preserve_details"
                    rows={3}
                    maxLength={500}
                    defaultValue={character.preserve_details || ""}
                    placeholder={
                      "Thin round silver glasses.\nSmall scar above the left eyebrow."
                    }
                  />
                </label>
                <p className="muted">
                  Add a few visible traits such as glasses. Enable these in Generation or Cinema when needed.
                </p>
                <details className="advanced-options">
                  <summary>More profile details</summary>
                  <label>
                    Username
                    <input
                      name="username"
                      defaultValue={character.username}
                      maxLength={30}
                      pattern="[a-zA-Z0-9_]*"
                      placeholder="character_handle"
                    />
                  </label>
                  <div className="form-row">
                    <label>
                      Hair color
                      <input
                        name="hair_color"
                        defaultValue={character.hair_color}
                        maxLength={120}
                      />
                    </label>
                    <label>
                      Eye color
                      <input
                        name="eye_color"
                        defaultValue={character.eye_color}
                        maxLength={120}
                      />
                    </label>
                  </div>
                  <label>
                    Clothing
                    <textarea
                      name="clothing"
                      defaultValue={character.clothing}
                      maxLength={800}
                    />
                  </label>
                  <label>
                    Distinctive features
                    <textarea
                      name="distinctive_features"
                      defaultValue={character.distinctive_features}
                      maxLength={500}
                    />
                  </label>
                  <label>
                    Additional visual prompt
                    <textarea
                      name="visual_prompt"
                      defaultValue={character.visual_prompt}
                      maxLength={3000}
                    />
                  </label>
                </details>
                <button disabled={busy} className="full-width">
                  Save profile
                </button>
                <details className="profile-regeneration" open={profileFeedback ? true : undefined}>
                  <summary>Regenerate with AI</summary>
                  <p className="muted">Regenerating also creates a new display name.</p>
                  <label>
                    What should the AI improve? (Optional)
                    <textarea value={profileFeedback} maxLength={1500} rows={3}
                      disabled={busy} onChange={(event) => setProfileFeedback(event.target.value)}
                      placeholder="Make the bio more playful, rename her Mara, and describe the glasses more precisely." />
                  </label>
                  <button type="button" className="secondary" disabled={busy} onClick={() => void action(async () => {
                    const job = await queue("profile", {
                      asset_id: character.asset_id,
                      character_id: character.id,
                      feedback: profileFeedback.trim() || undefined,
                    });
                    setProfileJobId(job.id);
                  })}>Regenerate profile</button>
                </details>
              </form>
            )}
            {busy && (
              <div className="operation-status" role="status">
                <progress
                  aria-label="Operation progress"
                  {...(progress === null ? {} : { value: progress, max: 100 })}
                />
                {progress !== null
                  ? "Uploading " + progress + "%"
                  : modal === "render"
                    ? "Queuing video..."
                    : modal === "edit"
                      ? "Updating profile..."
                      : "Saving changes..."}
              </div>
            )}
            {message && (
              <p role="alert" className="form-error">
                {message}
              </p>
            )}
          </section>
        </div>
      )}
      {detail && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!busy) setDetail(null);
          }}
        >
          <section
            className="modal detail"
            role="dialog"
            aria-modal="true"
            aria-label="Generation details"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close"
              aria-label="Close details"
              disabled={busy}
              onClick={() => setDetail(null)}
            >
              ×
            </button>
            {asset(detail.asset_id)?.url && <VideoCaptionEditor
              source={asset(detail.asset_id)?.url}
              assetId={detail.asset_id}
              description={detail.prompt}
            />}
            <h2>{detail.caption}</h2>
            <details className="generation-settings">
              <summary>Render prompt</summary>
              <p>{detail.prompt}</p>
            </details>
            <form
              key={detail.id}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void action(async () => {
                  await queue("extend", {
                    generation_id: detail.id,
                    method: fields.get("method"),
                    direction: fields.get("direction"),
                  });
                  setDetail(null);
                  navigate("Queue");
                  setMessage("Video extension queued.");
                });
              }}
            >
              <h3>Extend this video</h3>
              <label>
                Next five seconds
                <select name="method" defaultValue="imagine">
                  <option
                    value="template"
                    disabled={Boolean(
                      detail.settings.source_exhausted ||
                      detail.settings.extension_kind === "imagine",
                    )}
                  >
                    Follow remaining template footage
                  </option>
                  <option value="imagine">
                    Continue past the template · last frame
                  </option>
                </select>
              </label>
              <label>
                Direction (optional)
                <textarea
                  name="direction"
                  maxLength={1500}
                  rows={2}
                  placeholder="She glances back, then keeps walking."
                />
              </label>
              <p className="muted">
                To lengthen a finished clip, Wan 5B uses its last frame and your
                direction to generate five new seconds. It saves a longer copy.
                The optional model installer is in Connections.
              </p>
              <button disabled={busy}>
                {busy ? "Working…" : "Queue extension"}
              </button>
            </form>
            <details className="generation-settings">
              <summary>Generation settings</summary>
              <pre>{JSON.stringify(detail.settings, null, 2)}</pre>
            </details>
            {message && <p role="status">{message}</p>}
            <button
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await downloadAsset(detail.asset_id);
                })
              }
            >
              Download video
            </button>
            <button
              className="secondary"
              onClick={() =>
                void action(async () => {
                  const response = await fetch(
                    `/api/workflows/${detail.id}`,
                    {},
                  );
                  if (!response.ok) throw new Error("Workflow unavailable");
                  const url = URL.createObjectURL(await response.blob());
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "character-studio-workflow.api.json";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 10000);
                })
              }
            >
              Download workflow
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await queue("render", {
                    ...detail.settings,
                    variation_of: detail.id,
                    seed: Math.floor(Math.random() * 2147483647),
                  });
                  setDetail(null);
                  navigate("Queue");
                  setMessage("Variation queued.");
                })
              }
            >
              Create variation
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
