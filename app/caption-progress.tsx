"use client";

import { useEffect, useState } from "react";

export default function CaptionProgress({ provider = "Qwen" }: { provider?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <div role="status" aria-live="polite" style={{ display: "grid", gap: 6, margin: "12px 0" }}>
    <strong>{provider} is processing the caption · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</strong>
    <progress aria-label="Caption request in progress" style={{ width: "100%" }} />
    <small>{provider === "Qwen" ? "Waiting for a response. The pod does not report percentage progress; Qwen runs on the pod CPU and may take a while." : "Waiting for a response. Percentage progress is not available."}</small>
  </div>;
}
