async function api(url: string, init: RequestInit = {}) {
  const response = await fetch(url, {
    ...init,
    credentials: "same-origin",
    headers: init.headers,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Media request failed");
  return result;
}
export async function mediaLinks(ids: string[], download = false) {
  if (!ids.length) return [];
  return api("/api/media/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids, download }),
  });
}
export async function localUpload(
  file: File,
  kind: string,
  progress: (n: number) => void,
  displayName?: string,
) {
  const { id } = await api("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: displayName?.trim() || file.name,
      size: file.size,
      kind,
    }),
  });
  let offset = 0,
    failures = 0;
  while (offset < file.size) {
    try {
      const result = await api(`/api/uploads/${id}?offset=${offset}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, offset + 8 * 1024 * 1024),
      });
      offset = result.offset;
      failures = 0;
      progress((offset / file.size) * 100);
    } catch (e) {
      if (++failures > 5) throw e;
      const status = await api(`/api/uploads/${id}`);
      offset = status.offset;
    }
  }
  return api(`/api/uploads/${id}`, { method: "POST" });
}

export async function downloadAsset(id: string) {
  const [file] = await mediaLinks([id], true);
  if (!file)
    throw Error("Download unavailable. Refresh the library and try again.");
  const a = document.createElement("a");
  a.href = file.url;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}
