"use client";
import { useState } from "react";
export default function ConnectionChecks({ signedIn }: { signedIn: boolean }) {
  const [checks, setChecks] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [restarting, setRestarting] = useState(false),
    [message, setMessage] = useState("");
  async function check() {
    setMessage("");
    setChecks([]);
    setBusy(true);
    try {
      const response = await fetch("/api/connections");
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.checks))
        throw Error(result.error || "Connection check failed.");
      setChecks(result.checks);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Connection check failed.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function restartCoordinator() {
    setRestarting(true);
    setMessage("");
    try {
      const response = await fetch("/api/worker/restart", { method: "POST" });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Could not restart coordinator.");

      await new Promise((resolve) => setTimeout(resolve, 1800));
      await check();
      setMessage(
        (previous) => previous || result.message || "Coordinator restarted.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not restart coordinator.",
      );
    } finally {
      setRestarting(false);
    }
  }
  return (
    <article className="readiness" id="connection-status" tabIndex={-1}>
      <h2>Connection status</h2>
      <p>Check the local database, media storage and workers.</p>
      <div className="connection-actions">
        <button
          disabled={!signedIn || busy || restarting}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : "Check connections"}
        </button>
        <button
          disabled={!signedIn || busy || restarting}
          onClick={() => void restartCoordinator()}
        >
          {restarting ? "Restarting…" : "Restart coordinator"}
        </button>
      </div>
      <p className="muted">
        Reloads the local coordinator with the RunPod address and password saved
        in Settings. This control is unavailable while a render is active.
      </p>
      {message && <p role="status">{message}</p>}
      {checks.map((c) => (
        <p key={c.name}>
          <strong>
            {c.ok ? "✓" : "○"} {c.name}
          </strong>
          <br />
          {c.detail}
        </p>
      ))}
      <p>
        The studio keeps your library on this server. Rendering transfers the
        selected inputs to your pod.
      </p>
    </article>
  );
}
