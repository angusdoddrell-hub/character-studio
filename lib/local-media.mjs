import path from "node:path";
import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  stat,
  open,
  truncate,
  rename,
  rm,
} from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
export const mediaRoot = () =>
  path.resolve(
    /* turbopackIgnore: true */ process.env.STUDIO_MEDIA_ROOT || "data/media",
  );
export function mediaPath(key) {
  if (
    !/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(png|jpg|jpeg|webp|mp4|webm|mov|safetensors)$/.test(
      key,
    )
  )
    throw new Error("Invalid media path");
  return path.join(/* turbopackIgnore: true */ mediaRoot(), ...key.split("/"));
}
function uploadPath(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid upload ID");
  return path.join(mediaRoot(), ".uploads", id);
}
export async function beginUpload(owner, metadata) {
  const id = randomUUID(),
    ext = metadata.name.split(".").pop().toLowerCase();
  const allowed = {
    image: ["png", "jpg", "jpeg", "webp"],
    video: ["mp4", "webm", "mov"],
    lora: ["safetensors"],
  };
  if (!allowed[metadata.kind]?.includes(ext))
    throw new Error("Unsupported file extension");
  if (
    metadata.size < 1 ||
    metadata.size > (metadata.kind === "image" ? 20 * 1024 ** 2 : 5 * 1024 ** 3)
  )
    throw new Error("File exceeds size limit");
  await mkdir(path.join(mediaRoot(), ".uploads"), { recursive: true });
  const info = {
    ...metadata,
    id,
    owner,
    path: `${owner}/${id}.${ext}`,
    created: Date.now(),
  };
  await writeFile(uploadPath(id) + ".json", JSON.stringify(info), {
    flag: "wx",
  });
  await writeFile(uploadPath(id) + ".part", "", { flag: "wx" });
  return info;
}
export async function uploadInfo(id, owner) {
  const info = JSON.parse(await readFile(uploadPath(id) + ".json", "utf8"));
  if (info.owner !== owner || Date.now() - info.created > 86400000)
    throw new Error("Upload unavailable or expired");
  return info;
}
export async function uploadOffset(id, owner) {
  await uploadInfo(id, owner);
  try {
    return (await stat(uploadPath(id) + ".part")).size;
  } catch {
    return -1;
  }
}
export async function appendUpload(id, owner, offset, body) {
  const info = await uploadInfo(id, owner),
    base = uploadPath(id);
  let lock;
  try {
    lock = await open(base + ".lock", "wx");
  } catch {
    throw new Error("Upload busy; retry");
  }
  try {
    const current = (await stat(base + ".part")).size;
    if (offset !== current) throw new Error("Upload offset changed; retry");
    let received = 0;
    try {
      await pipeline(
        Readable.fromWeb(body),
        new Transform({
          transform(chunk, _enc, cb) {
            received += chunk.length;
            cb(
              received > 8 * 1024 ** 2 || current + received > info.size
                ? new Error("Chunk exceeds size limit")
                : null,
              chunk,
            );
          },
        }),
        createWriteStream(base + ".part", { flags: "a" }),
      );
    } catch (e) {
      await truncate(base + ".part", current);
      throw e;
    }
    return current + received;
  } finally {
    await lock.close();
    await rm(base + ".lock", { force: true });
  }
}
export async function finishUpload(id, owner) {
  const info = await uploadInfo(id, owner),
    file = mediaPath(info.path);
  await mkdir(path.dirname(file), { recursive: true });
  try {
    const size = (await stat(uploadPath(id) + ".part")).size;
    if (size !== info.size) throw new Error("Upload is incomplete");
    await rename(uploadPath(id) + ".part", file);
  } catch (e) {
    if (e.code !== "ENOENT" || (await stat(file)).size !== info.size) throw e;
  }
  return info;
}
function secret() {
  const key =
    process.env.MEDIA_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Media signing secret missing");
  return key;
}
export function signMedia(id, expires) {
  return createHmac("sha256", secret())
    .update(`${id}:${expires}`)
    .digest("hex");
}
export function verifyMedia(id, expires, signature) {
  if (
    !/^\d+$/.test(String(expires)) ||
    Number(expires) < Date.now() ||
    Number(expires) > Date.now() + 3600000 ||
    !/^[a-f0-9]{64}$/.test(signature || "")
  )
    return false;
  return timingSafeEqual(
    Buffer.from(signMedia(id, expires), "hex"),
    Buffer.from(signature, "hex"),
  );
}
export function byteRange(header, size) {
  if (!header) return { start: 0, end: size - 1, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) throw new Error("Invalid range");
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  )
    throw new Error("Invalid range");
  return { start, end, status: 206 };
}
