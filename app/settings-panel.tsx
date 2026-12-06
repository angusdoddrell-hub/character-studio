"use client";
import { useEffect, useState } from "react";
type Item = { value?: string; configured?: boolean };
type Meta = { secret?: boolean; restart: string };
const groups: [string, string[]][] = [
  ["DeepSeek", ["DEEPSEEK_API_KEY"]],
  ["OpenAI image generation", ["OPENAI_API_KEY"]],
  ["RunPod connection", ["COMFY_URL", "COMFYUI_PASSWORD"]],
];
const advanced: [string, string[]][] = [
  [
    "Advanced defaults",
    [
      "DEEPSEEK_MODEL",
      "MODEL_PRESET",
      "COMFY_REMOTE",
      "COMFY_ROOT",
      "WORKER_ROLE",
      "STUDIO_DB_PATH",
      "STUDIO_MEDIA_ROOT",
      "STUDIO_WORK_ROOT",
      "MEDIA_SIGNING_SECRET",
      "STUDIO_AUTH_SALT",
      "MEDIA_BACKEND",
      "CIVITAI_API_KEY",
    ],
  ],
];
const help: Record<string, string> = {
  STUDIO_PASSWORD: "Private website login. Changing it updates your password.",
  DEEPSEEK_API_KEY: "DeepSeek API key, used by the local coordinator.",
  OPENAI_API_KEY: "OpenAI API key, used for prompt-based image generation.",
  DEEPSEEK_MODEL: "Usually deepseek-flash.",
  STUDIO_AUTH_SALT: "Leave as set; changing it invalidates logins.",
  COMFY_URL:
    "Find the pod ID on your RunPod pod page. Port 8188 is added automatically.",
  COMFYUI_PASSWORD: "Must match the pod password. The same connection serves ComfyUI and Qwen.",
  MODEL_PRESET: "animate for first test; all enables Fun Control.",
  COMFY_REMOTE: "true for a remote RunPod pod.",
  COMFY_ROOT: "Usually /workspace/ComfyUI on the pod.",
  WORKER_ROLE: "all on the local coordinator.",
  STUDIO_DB_PATH: "SQLite file. Changing requires moving the database.",
  STUDIO_MEDIA_ROOT: "Folder holding uploaded media.",
  STUDIO_WORK_ROOT: "Temporary coordinator files.",
  MEDIA_SIGNING_SECRET: "Leave as set; changing expires media links.",
  MEDIA_BACKEND: "Keep local.",
  CIVITAI_API_KEY: "Optional; only for authenticated Civitai downloads.",
};
export default function SettingsPanel() {
  const [data, setData] = useState<Record<string, Item>>({}),
    [values, setValues] = useState<Record<string, string>>({}),
    [restart, setRestart] = useState<Record<string, Meta>>({}),
    [loading, setLoading] = useState(true),
    [ready, setReady] = useState(false),
    [saved, setSaved] = useState(""),
    [error, setError] = useState(""),
    [passwordMessage, setPasswordMessage] = useState(""),
    [passwordBusy, setPasswordBusy] = useState(false),
    [busy, setBusy] = useState(false);
  async function load() {
    const r = await fetch("/api/settings", { cache: "no-store" });
    const j = await r.json();
    if (!r.ok)
      throw Error(
        r.status === 401
          ? "Sign in above to view and edit your connections."
          : j.error,
      );
    setData(j.settings);
    setRestart(j.schema);
    setReady(true);
  }
  useEffect(() => {
    void load()
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setSaved("");
    setError("");
    try {
      const r = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settings: {
            ...values,
            ...(values.COMFY_URL !== undefined
              ? {
                  COMFY_URL: values.COMFY_URL.trim()
                    ? /^https?:\/\//i.test(values.COMFY_URL.trim())
                      ? values.COMFY_URL.trim()
                      : `https://${values.COMFY_URL.trim()}-8188.proxy.runpod.net`
                    : "",
                }
              : {}),
          },
        }),
      });
      const j = await r.json();
      if (!r.ok) throw Error(j.error);
      setData(j.settings);
      setValues({});
      const changed = Object.keys(values).filter(
        (key) => !(restart[key]?.secret && !values[key]),
      );
      const services = [
        ...new Set(changed.map((key) => restart[key]?.restart).filter(Boolean)),
      ];
      setSaved(
        "Settings saved." +
          (services.length
            ? " Restart required: " + services.join(", ") + "."
            : ""),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save settings");
    } finally {
      setBusy(false);
    }
  }
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formElement = e.currentTarget;
    setPasswordBusy(true);
    setPasswordMessage("");
    const form = new FormData(formElement);
    try {
      const r = await fetch("/api/account/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: form.get("currentPassword"),
          newPassword: form.get("newPassword"),
        }),
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error);
      formElement.reset();
      setPasswordMessage("Studio password changed.");
    } catch (e) {
      setPasswordMessage(
        e instanceof Error ? e.message : "Password change failed.",
      );
    } finally {
      setPasswordBusy(false);
    }
  }
  const fields = (keys: string[]) =>
    keys.map((key) => {
      const secret = restart[key]?.secret;
      return (
        <label key={key}>
          {key === "COMFY_URL"
            ? "RunPod pod ID"
            : key === "COMFYUI_PASSWORD"
              ? "RunPod access password"
              : key === "DEEPSEEK_API_KEY"
                ? "DeepSeek API key"
                : key === "OPENAI_API_KEY"
                  ? "OpenAI API key"
                  : key}
          {secret && data[key]?.configured && (
            <small>Configured · leave blank to keep</small>
          )}
          <input
            type={secret ? "password" : "text"}
            autoComplete="new-password"
            value={
              values[key] ??
              (secret
                ? ""
                : key === "COMFY_URL"
                  ? (data[key]?.value || "").replace(
                      /^https:\/\/([a-z0-9]+)-8188\.proxy\.runpod\.net\/?$/i,
                      "$1",
                    )
                  : data[key]?.value || "")
            }
            placeholder={
              secret
                ? data[key]?.configured
                  ? "•••••••• (saved)"
                  : "Enter secret"
                : data[key]?.value || ""
            }
            disabled={!ready || loading || busy}
            onChange={(e) => {
              setSaved("");
              const value = e.target.value;
              setValues((current) => {
                const next = { ...current };
                if (
                  value ===
                  (secret
                    ? ""
                    : key === "COMFY_URL"
                      ? (data[key]?.value || "").replace(
                          /^https:\/\/([a-z0-9]+)-8188\.proxy\.runpod\.net\/?$/i,
                          "$1",
                        )
                      : data[key]?.value || "")
                )
                  delete next[key];
                else next[key] = value;
                return next;
              });
            }}
          />
          <small>
            {help[key]}
            {restart[key]?.restart && ` · Restart: ${restart[key].restart}`}
          </small>
        </label>
      );
    });
  return (
    <article className="settings-panel">
      <h2>Connection settings</h2>
      <p>
        Enter your DeepSeek and OpenAI keys and RunPod connection here. Leave a
        saved secret blank to keep it.
      </p>
      {loading && <progress aria-label="Loading settings" />}
      {ready && (
        <form onSubmit={save}>
          {groups.map(([title, keys]) => (
            <section key={title}>
              <h3>{title}</h3>
              {fields(keys)}
            </section>
          ))}
          <details>
            <summary>Advanced settings</summary>
            {advanced.map(([title, keys]) => (
              <section key={title}>
                <h3>{title}</h3>
                {fields(keys)}
              </section>
            ))}
          </details>
          <button disabled={loading || busy || !Object.keys(values).length}>
            {busy ? "Saving…" : "Save settings"}
          </button>
          {saved && (
            <p className="save-feedback" role="status">
              {saved} <a href="#connection-status">Go to connection status</a>
            </p>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {ready && (
        <details className="password-settings">
          <summary>Change studio sign-in password</summary>
          <p>
            Changes your website login only; your RunPod password is separate.
          </p>
          {passwordMessage && <p role="status">{passwordMessage}</p>}
          <form onSubmit={changePassword}>
            <label>
              Current password
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              New password
              <input
                name="newPassword"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
              <small>At least 8 characters.</small>
            </label>
            <button disabled={passwordBusy}>
              {passwordBusy ? "Changing…" : "Change password"}
            </button>
          </form>
        </details>
      )}
    </article>
  );
}
