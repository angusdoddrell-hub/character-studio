"use client";

import { useEffect, useState } from "react";
import styles from "./h3-studio.module.css";

type Memory = { used: number; total: number };
type Sample = { vram: Memory | null; ram: Memory | null };
const gib = (bytes: number) => (bytes / 1024 ** 3).toFixed(1);

export default function PodResources() {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [notice, setNotice] = useState("Checking the pod…");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/pod-resources", { signal: controller.signal, cache: "no-store" });
        const sample = await response.json();
        if (!response.ok) throw Error(sample.error || "Pod readings unavailable.");
        if (controller.signal.aborted) return;
        setSamples((previous) => [...previous.slice(-29), sample]);
        setNotice("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setSamples([]);
        setNotice((error as Error).message);
      }
      timer = setTimeout(refresh, 6000);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  return <section className={styles.card}>
    <h2>Pod resources</h2>
    {notice ? <p role="status">{notice}</p> : <>
      <p>Memory snapshots from the last 3 minutes.</p>
      {(["vram", "ram"] as const).map((key) => {
        const value = samples.at(-1)?.[key];
        const label = key === "vram" ? "GPU memory" : "System RAM";
        return <div className={styles.metric} key={key}>
          <div className={styles.progressHeader}><strong>{label}</strong><span>{value ? `${gib(value.used)} / ${gib(value.total)} GiB` : "Unavailable"}</span></div>
          {value && <div className={styles.chart} aria-hidden="true">{samples.map((sample, i) => {
            const reading = sample[key];
            return <i key={i} style={{ height: reading ? `${reading.used / reading.total * 100}%` : 0 }} />;
          })}</div>}
        </div>;
      })}
    </>}
  </section>;
}
