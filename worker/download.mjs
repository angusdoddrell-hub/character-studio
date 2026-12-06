import https from "node:https";
import dns from "node:dns/promises";
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import ipaddr from "ipaddr.js";

export function publicAddress(address) {
  try {
    let ip = ipaddr.parse(address);
    if (ip.kind() === "ipv6" && ip.isIPv4MappedAddress())
      ip = ip.toIPv4Address();
    return ip.range() === "unicast";
  } catch {
    return false;
  }
}
async function lookupOverHttps(host) {
  // Only the hostname is sent to the public resolver, never the download URL or credentials.
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", host);
  url.searchParams.set("type", "A");
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { Accept: "application/dns-json" }, timeout: 10000 }, (response) => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { data += chunk; if (data.length > 65536) response.destroy(new Error("DNS response too large")); });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          if (response.statusCode !== 200 || parsed.Status !== 0) throw Error("Public DNS lookup failed");
          const addresses = (parsed.Answer || []).filter((answer) => answer.type === 1).map((answer) => ({ address: answer.data, family: 4 }));
          if (!addresses.length) throw Error("Public DNS returned no IPv4 addresses");
          resolve(addresses);
        } catch (error) { reject(error); }
      });
    });
    request.on("timeout", () => request.destroy(new Error("Public DNS timed out")));
    request.on("error", reject);
  });
}
export async function resolvePublic(raw, lookup = dns.lookup, fallback) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  )
    throw new Error(
      "Only HTTPS links on port 443 without embedded credentials are supported",
    );
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses;
  try { addresses = await lookup(host, { all: true, verbatim: true }); }
  catch (error) {
    if ((lookup !== dns.lookup && !fallback) || !["ENOTFOUND", "EAI_AGAIN"].includes(error.code)) throw error;
    try { addresses = await (fallback || lookupOverHttps)(host); }
    catch { throw new Error(`Could not resolve the download host ${host}. Check the server's DNS or internet connection.`); }
  }
  if (!addresses.length || addresses.some((a) => !publicAddress(a.address)))
    throw new Error(
      "Private, reserved, and internal network destinations are blocked",
    );
  return { url, address: addresses[0] };
}
export function normalizeDownloadUrl(raw) {
  const url = new URL(raw);
  // Hugging Face's file viewer is HTML even when the URL ends in .safetensors.
  // Its resolve endpoint serves the underlying file and keeps any query intact.
  if (url.hostname.toLowerCase() === "huggingface.co")
    url.pathname = url.pathname.replace(/^\/(?:datasets\/|spaces\/)?[^/]+\/[^/]+\/blob\//, (prefix) => prefix.replace(/\/blob\/$/, "/resolve/"));
  return url.href;
}
export async function download(raw, destination, maxBytes = 5 * 1024 ** 3) {
  raw = normalizeDownloadUrl(raw);
  const deadline = Date.now() + 30 * 60 * 1000;
  try {
    for (let redirects = 0; redirects <= 5; redirects++) {
      const { url, address } = await resolvePublic(raw);
      // Pin the validated DNS answer at connection time; TLS still checks the original host.
      const response = await new Promise((resolve, reject) => {
        const request = https.get(
          url,
          {
            lookup: (_host, options, callback) =>
              options.all
                ? callback(null, [address])
                : callback(null, address.address, address.family),
            headers: downloadHeaders(url),
          },
          resolve,
        );
        request.setTimeout(30000, () =>
          request.destroy(new Error("Download timed out")),
        );
        request.on("error", reject);
      });
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        const next = response.headers.location;
        response.destroy();
        if (!next) throw new Error("Invalid redirect");
        raw = new URL(next, url).href;
        continue;
      }
      if (response.statusCode !== 200) {
        response.destroy();
        if (
          url.hostname === "civitai.com" &&
          [401, 403].includes(response.statusCode)
        )
          throw new Error(
            "Civitai requires download access. Set CIVITAI_API_KEY on the server or upload the downloaded .safetensors file.",
          );
        throw new Error(`Download returned HTTP ${response.statusCode}`);
      }
      if (Number(response.headers["content-length"]) > maxBytes) {
        response.destroy();
        throw new Error("File exceeds the size limit");
      }
      let bytes = 0;
      const limit = new Transform({
        transform(chunk, _encoding, cb) {
          bytes += chunk.length;
          if (bytes > maxBytes || Date.now() > deadline)
            cb(new Error("Download exceeded size or time limit"));
          else cb(null, chunk);
        },
      });
      await pipeline(
        response,
        limit,
        createWriteStream(destination, { flags: "w" }),
      );
      if (bytes === 0) throw new Error("Downloaded file is empty");
      return bytes;
    }
    throw new Error("Too many redirects");
  } catch (error) {
    await rm(destination, { force: true });
    throw error;
  }
}
export function downloadHeaders(url, token = process.env.CIVITAI_API_KEY) {
  return {
    "User-Agent": "CharacterStudio/1.1",
    "Accept-Encoding": "identity",
    ...(url.hostname === "civitai.com" && token
      ? { Authorization: `Bearer ${token}` }
      : {}),
  };
}
