import { createReadStream, createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import path from "node:path";
export function podHeaders(env = process.env) {
  if (!env.COMFYUI_PASSWORD)
    throw new Error("Set COMFYUI_PASSWORD on this server to match the pod");
  const url = new URL(env.COMFY_URL || "http://127.0.0.1:8189");
  if (
    url.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(url.hostname)
  )
    throw new Error("Remote pod connection must use HTTPS");
  return {
    Authorization:
      "Basic " +
      Buffer.from(`studio:${env.COMFYUI_PASSWORD}`).toString("base64"),
  };
}
export async function downloadLoraOnPod(base, file, url, onProgress, checkCancelled) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const sha = hash.digest("hex");
  const size = (await stat(file)).size;
  return downloadKnownLoraOnPod(base, { sha, size, url }, onProgress, checkCancelled);
}
export async function downloadKnownLoraOnPod(base, { sha, size, url }, onProgress, checkCancelled) {
  const headers = { ...podHeaders(), "Content-Type": "application/json" };
  let response = await fetch(`${base}/studio/assets/fetch`, {
    method: "POST", headers, body: JSON.stringify({ sha, size, url }), signal: AbortSignal.timeout(30000),
  });
  if (response.status === 404) throw Error("This pod image does not support direct LoRA downloads. Update the pod image first.");
  if (!response.ok) throw Error(`Could not start the pod LoRA download (HTTP ${response.status}).`);
  let result = await response.json();
  while (result.status === "running") {
    await checkCancelled();
    onProgress(result.bytes || 0, result.total || size);
    await new Promise((resolve) => setTimeout(resolve, 2000));
    response = await fetch(`${base}/studio/assets/fetch?sha=${sha}`, { headers: podHeaders(), signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`Could not check the pod LoRA download (HTTP ${response.status}).`);
    result = await response.json();
  }
  if (result.status !== "complete" || !result.name) throw Error(result.error || "Pod LoRA download stopped. Try again.");
  return result.name;
}
export async function pushToPod(base, file, kind) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  const sha = hash.digest("hex"),
    total = (await stat(file)).size,
    params = new URLSearchParams({
      kind,
      sha,
      ext: path.extname(file).slice(1),
    }),
    headers = podHeaders();
  let failures = 0;
  while (true) {
    const status = await fetch(`${base}/studio/assets/status?${params}`, {
      headers,
      signal: AbortSignal.timeout(30000),
    });
    if (!status.ok)
      throw new Error(
        `Pod transfer bridge returned HTTP ${status.status}; check password and image version`,
      );
    const state = await status.json();
    if (state.exists) return state.name;
    const offset = state.offset;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > total)
      throw new Error(
        "Pod has an incomplete upload; clear its .part file and retry",
      );
    const end = Math.min(total, offset + 8 * 1024 ** 2) - 1;
    try {
      const response = await fetch(
        `${base}/studio/assets?${params}&offset=${offset}&total=${total}`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(end - offset + 1),
          },
          body:
            offset === total
              ? Buffer.alloc(0)
              : createReadStream(file, { start: offset, end }),
          duplex: "half",
          signal: AbortSignal.timeout(600000),
        },
      );
      if (!response.ok)
        throw new Error(`Pod upload returned HTTP ${response.status}`);
      const result = await response.json();
      if (result.complete) return result.name;
      failures = 0;
    } catch (error) {
      if (++failures >= 3) throw error;
    }
  }
}
export async function pullOutput(base, output, destination) {
  const query = new URLSearchParams({
    filename: output.filename,
    subfolder: output.subfolder || "",
    type: "output",
  });
  const response = await fetch(`${base}/view?${query}`, {
    headers: podHeaders(),
    signal: AbortSignal.timeout(600000),
  });
  if (!response.ok || !response.body)
    throw new Error(`Pod output download returned HTTP ${response.status}`);
  let bytes = 0;
  await pipeline(
    Readable.fromWeb(response.body),
    new Transform({
      transform(chunk, _enc, cb) {
        bytes += chunk.length;
        cb(
          bytes > 5 * 1024 ** 3 ? new Error("Output exceeds 5 GB") : null,
          chunk,
        );
      },
    }),
    createWriteStream(destination),
  );
}
