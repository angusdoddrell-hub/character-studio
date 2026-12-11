import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, open, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { existsSync, readdirSync } from "node:fs";

// WinGet may install FFmpeg without adding its versioned bin directory to
// the environment inherited by background processes or the restart button.
if (process.platform === "win32" && process.env.LOCALAPPDATA) {
  const packages = join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Packages");
  try {
    const bins = readdirSync(packages, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("Gyan.FFmpeg."))
      .flatMap((entry) => {
        const root = join(packages, entry.name);
        return readdirSync(root, { withFileTypes: true }).filter((child) => child.isDirectory())
          .map((child) => join(root, child.name, "bin"));
      })
      .filter((bin) => existsSync(join(bin, "ffprobe.exe")) && existsSync(join(bin, "ffmpeg.exe")));
    if (bins.length) process.env.PATH = [...bins, process.env.PATH || ""].join(";");
  } catch {
    // Normal PATH lookup remains available when WinGet is not installed.
  }
}
const exec = promisify(execFile);
export async function validateSafetensors(file) {
  const handle = await open(file, "r");
  try {
    const size = (await handle.stat()).size;
    const prefix = Buffer.alloc(8);
    if ((await handle.read(prefix, 0, 8, 0)).bytesRead !== 8)
      throw new Error("Invalid safetensors file");
    const length = Number(prefix.readBigUInt64LE());
    if (length < 2 || length > 16 * 1024 ** 2 || length + 8 >= size)
      throw new Error("Invalid safetensors header");
    const header = Buffer.alloc(length);
    await handle.read(header, 0, length, 8);
    const metadata = JSON.parse(header.toString("utf8"));
    const tensors = Object.entries(metadata).filter(
      ([key]) => key !== "__metadata__",
    );
    if (!tensors.length) throw new Error("No tensors in LoRA");
    for (const [, tensor] of tensors) {
      if (
        !Array.isArray(tensor.shape) ||
        !Array.isArray(tensor.data_offsets) ||
        tensor.data_offsets.length !== 2 ||
        tensor.data_offsets.some((x) => !Number.isSafeInteger(x) || x < 0) ||
        tensor.data_offsets[0] > tensor.data_offsets[1] ||
        tensor.data_offsets[1] > size - 8 - length
      )
        throw new Error("Invalid tensor offsets");
    }
  } finally {
    await handle.close();
  }
}
export async function probe(file) {
  const { stdout } = await exec(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      file,
    ],
    { timeout: 30000, maxBuffer: 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

export async function burnVideoCaption(source, overlay, destination) {
  const extension = extname(source).toLowerCase();
  if (![".mp4", ".mov", ".webm"].includes(extension)) throw Error("Unsupported source video format");
  await exec("ffmpeg", [
    "-nostdin", "-y", "-v", "error",
    "-protocol_whitelist", "file,pipe", "-f", extension === ".webm" ? "matroska" : "mov", "-i", source,
    "-f", "png_pipe", "-i", overlay,
    "-filter_complex",
    "[1:v][0:v:0]scale2ref=w=iw:h=ih[band][video];[video][band]overlay=0:0,pad=ceil(iw/2)*2:ceil(ih/2)*2[out]",
    "-map", "[out]", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", destination,
  ], { timeout: 7200000, maxBuffer: 1024 * 1024, windowsHide: true });
}

export async function videoCaptionSample(source, destination) {
  await exec("ffmpeg", [
    "-nostdin", "-y", "-v", "error", "-ss", "0.4", "-i", source,
    "-map", "0:v:0", "-frames:v", "1",
    "-vf", "scale=640:640:force_original_aspect_ratio=decrease", "-q:v", "5", destination,
  ], { timeout: 30000, windowsHide: true });
  return "data:image/jpeg;base64," + (await readFile(destination)).toString("base64");
}

function wrapVideoCaption(caption, limit) {
  const lines = [];
  let line = "";
  for (const word of caption.trim().split(/\s+/u)) {
    const combined = line ? line + " " + word : word;
    if ([...combined].length <= limit) {
      line = combined;
      continue;
    }
    if (line) lines.push(line);
    const chars = [...word];
    while (chars.length > limit) lines.push(chars.splice(0, limit).join(""));
    line = chars.join("");
  }
  if (line) lines.push(line);
  return lines;
}

export async function encodeH3Video(source, destination, seconds, caption = "") {
  const output = resolve(destination);
  const dir = dirname(output);
  const input = resolve(source);
  const args = ["-nostdin", "-y", "-v", "error", "-i", input, "-t", String(seconds)];
  if (caption) {
    const stream = (await probe(input)).streams.find((item) => item.codec_type === "video");
    if (!stream) throw Error("Caption source has no video stream.");
    const { width, height } = displayDimensions(stream);
    let fontSize = Math.max(1, Math.floor(Math.min(width * 0.041, height * 0.066)));
    const wrap = () => wrapVideoCaption(caption, Math.max(1, Math.floor(width * 0.88 / (fontSize * 0.55))));
    let lines = wrap();
    while (fontSize > 1 && (lines.length * 1.28 + 1.4) * fontSize > height * 0.44) {
      fontSize = Math.max(1, Math.floor(fontSize * 0.8));
      lines = wrap();
    }
    const font = process.platform === "win32"
      ? join(process.env.WINDIR || "C:/Windows", "Fonts", "arial.ttf")
      : "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
    await copyFile(font, join(dir, "caption-font.ttf"));
    const lineHeight = Math.ceil(fontSize * 1.28);
    const padding = Math.round(fontSize * 0.7);
    const boxHeight = lines.length * lineHeight + padding * 2;
    const top = Math.round(height * 0.73 - boxHeight / 2);
    const filters = [`drawbox=x=0:y=${top}:w=iw:h=${boxHeight}:color=black@0.55:t=fill`];
    for (const [index, line] of lines.entries()) {
      const filename = `caption-line-${index}.txt`;
      await writeFile(join(dir, filename), line);
      const center = top + padding + (index + 0.5) * lineHeight;
      filters.push(`drawtext=fontfile=caption-font.ttf:textfile=${filename}:expansion=none:fontsize=${fontSize}:fontcolor=white:x=(w-tw)/2:y=${center}-th/2`);
    }
    args.push("-vf", filters.join(","));
  }
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", output);
  await exec("ffmpeg", args, { cwd: dir, timeout: 600000, windowsHide: true });
}
export function displayDimensions(stream) {
  const rotation = Number(
    stream.side_data_list?.find((s) => s.rotation != null)?.rotation ??
      stream.tags?.rotate ??
      0,
  );
  const [num, den] = String(stream.sample_aspect_ratio || "")
    .split(":")
    .map(Number);
  const width = stream.width * (num > 0 && den > 0 ? num / den : 1);
  return Math.abs(rotation % 180) === 90
    ? { width: stream.height, height: width }
    : { width, height: stream.height };
}
export async function validateReferenceImage(source) {
  if ((await stat(source)).size > 20 * 1024 ** 2)
    throw new Error("Image exceeds 20 MB");
  const info = await probe(source);
  const stream = info.streams.find((s) => s.codec_type === "video");
  if (
    !stream ||
    !["png", "mjpeg", "webp"].includes(stream.codec_name) ||
    stream.width * stream.height > 40_000_000
  )
    throw new Error("Use a PNG, JPEG, or WebP image under 40 megapixels");
}
export async function normalizeImage(source, destination, canvas) {
  await validateReferenceImage(source);
  await exec(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      source,
      "-frames:v",
      "1",
      "-vf",
      canvas
        ? `scale=${canvas.width}:${canvas.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${canvas.width}:${canvas.height}:(ow-iw)/2:(oh-ih)/2:color=0x808080,setsar=1`
        : "scale=1536:1536:force_original_aspect_ratio=decrease:flags=lanczos",
      destination,
    ],
    { timeout: 60000 },
  );
}
export async function normalizeVideo(
  source,
  destination,
  {
    start = 0,
    frames = 81,
    size = 640,
    width = size,
    height = size,
    fps = 16,
    preview = false,
  } = {},
) {
  const info = await probe(source);
  const video = info.streams.find((s) => s.codec_type === "video");
  if (
    !video ||
    !["h264", "hevc", "vp8", "vp9", "av1", "mpeg4", "prores"].includes(
      video.codec_name,
    ) ||
    video.width * video.height > 34_000_000
  )
    throw new Error("Unsupported video or dimensions");
  const duration = Number(info.format.duration);
  if (!Number.isFinite(duration) || duration <= start)
    throw new Error("Clip start must be within the video duration");
  const args = [
    "-y",
    "-v",
    "error",
    "-protocol_whitelist",
    "file,pipe",
    "-ss",
    String(start),
    "-i",
    source,
    "-an",
    "-vf",
    `fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration=0.25`,
    "-frames:v",
    String(preview ? Math.min(Math.ceil(duration * 16), 960) : frames),
    "-c:v",
    "libx264",
    "-crf",
    "16",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    destination,
  ];
  await exec("ffmpeg", args, {
    timeout: 10 * 60 * 1000,
    maxBuffer: 1024 * 1024,
  });
}
export async function trimVideo(
  source,
  destination,
  duration,
  fps = 24,
  upscale = false,
) {
  await exec(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-i",
      source,
      "-t",
      String(duration),
      "-an",
      "-vf",
      `fps=${fps}${upscale ? ",scale='min(2*iw,1920)':'min(2*ih,1080)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos" : ""}`,
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "19",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      destination,
    ],
    { timeout: 10 * 60 * 1000, maxBuffer: 1024 * 1024 },
  );
}

export async function lastFrame(source, destination) {
  await exec("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-sseof",
    "-1",
    "-i",
    source,
    "-an",
    "-update",
    "1",
    destination,
  ]);
}

// Re-encode hard cuts with uniform timing and audio, including silent clips.
export async function joinH3Segments(sources, destination) {
  if (sources.length < 2 || sources.length > 40) throw Error("A long scene needs two to forty segments.");
  const args = ["-nostdin", "-y", "-v", "error"];
  const streams = [];
  let input = 0;
  for (const source of sources) {
    const info = await probe(source);
    if (!info.streams.some((stream) => stream.codec_type === "video")) throw Error("A segment has no video stream.");
    const duration = Number(info.format.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw Error("A segment has no valid duration.");
    args.push("-i", resolve(source));
    const video = input++;
    let audio = video;
    if (!info.streams.some((stream) => stream.codec_type === "audio")) {
      args.push("-f", "lavfi", "-t", String(duration), "-i", "anullsrc=r=32000:cl=stereo");
      audio = input++;
    }
    streams.push({ video, audio });
  }
  const filters = streams.flatMap(({ video, audio }, index) => [
    `[${video}:v:0]fps=24,setsar=1,setpts=PTS-STARTPTS[v${index}]`,
    `[${audio}:a:0]aresample=32000,aformat=sample_rates=32000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${index}]`,
  ]);
  filters.push(`${streams.map((_, index) => `[v${index}][a${index}]`).join("")}concat=n=${streams.length}:v=1:a=1[outv][outa]`);
  args.push("-filter_complex", filters.join(";"), "-map", "[outv]", "-map", "[outa]", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", resolve(destination));
  await exec("ffmpeg", args, { timeout: 7200000, maxBuffer: 1024 * 1024, windowsHide: true });
}

// All parts are silent H.264 with the same presentation size and 24 fps.
export async function finishPart(
  source,
  destination,
  frames,
  skipAnchor,
  width,
  height,
) {
  const filter = [
    "fps=24",
    `trim=start_frame=${skipAnchor ? 1 : 0}`,
    "setpts=PTS-STARTPTS",
    `scale=${width}:${height}:flags=lanczos`,
    "setsar=1",
  ].join(",");
  await exec("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    source,
    "-an",
    "-vf",
    filter,
    "-frames:v",
    String(frames),
    "-r",
    "24",
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "16",
    "-pix_fmt",
    "yuv420p",
    "-video_track_timescale",
    "12288",
    destination,
  ]);
  const video = (await probe(destination)).streams.find(
    (stream) => stream.codec_type === "video",
  );
  if (Number(video?.nb_frames) !== frames)
    throw Error(
      "Incomplete rendered window: expected " +
        frames +
        " frames, received " +
        (video?.nb_frames || 0),
    );
}
export async function joinParts(list, output) {
  await exec("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-f",
    "concat",
    "-safe",
    "1",
    "-i",
    list,
    "-map",
    "0:v:0",
    "-an",
    "-c:v",
    "copy",
    "-movflags",
    "+faststart",
    output,
  ]);
}

// Centre-crops an image to the given aspect ratio at full resolution. The H3 video stage
// centre-crops a first frame to 9:16, so the swap works on exactly the part the video keeps.
export async function cropToAspect(source, destination, widthRatio, heightRatio) {
  await validateReferenceImage(source);
  await exec("ffmpeg", ["-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", source, "-frames:v", "1",
    "-vf", `crop=w='min(iw,ih*${widthRatio}/${heightRatio})':h='min(ih,iw*${heightRatio}/${widthRatio})'`, destination], { timeout: 60000 });
}

// Optional "phone finish": soften slightly (as a phone's processing does), pull back contrast and
// saturation a touch, and add fine sensor grain. Output is the same size as the input.
export async function phoneFinish(source, destination) {
  await validateReferenceImage(source);
  const filter = "[0:v]split[a][b];[a]scale=iw*0.55:ih*0.55:flags=area[s];[s][b]scale2ref=flags=bicubic[up][ref];[ref]nullsink;"
    + "[up]eq=contrast=0.94:saturation=0.9:gamma=1.03,noise=alls=6:allf=t+u,unsharp=3:3:0.4[out]";
  await exec("ffmpeg", ["-y", "-v", "error", "-protocol_whitelist", "file,pipe", "-i", source, "-frames:v", "1",
    "-filter_complex", filter, "-map", "[out]", destination], { timeout: 60000 });
}

// Handheld-phone finish for a finished video: a slight zoom, a small wander in
// position and roll made from several unrelated sine waves (so it never loops
// cleanly), a touch of softness, muted colour and fine sensor grain.
// Pure so it can be tested without ffmpeg.
export function videoPhoneFinishFilter({ width, height, zoom = 1.06, sway = 0.006, roll = 0.004, grain = 6, phase = 0 } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64) throw Error("Video size is required.");
  const even = (value) => Math.max(2, Math.ceil(value / 2) * 2);
  const scaledW = even(width * zoom), scaledH = even(height * zoom);
  // Never let the wander exceed the zoom margin, or black edges would show.
  const margin = Math.min((scaledW - width) / 2, (scaledH - height) / 2);
  const amplitude = Math.min(width * sway, margin / 2.0);
  const wobble = (a, b, c) => `(sin(${a}*(t+${phase}))+0.6*sin(${b}*(t+${phase})+1)+0.3*sin(${c}*(t+${phase})+2))`;
  return [
    `scale=${scaledW}:${scaledH}:flags=bicubic`,
    `rotate=a='${roll}*(sin(1.3*(t+${phase}))+0.5*sin(3.1*(t+${phase})+1.2)+0.25*sin(7.7*(t+${phase})+2.4))':ow=iw:oh=ih:c=black`,
    `crop=${width}:${height}:x='(iw-${width})/2+${amplitude.toFixed(2)}*${wobble(2.1, 5.3, 11.7)}':y='(ih-${height})/2+${amplitude.toFixed(2)}*${wobble(1.7, 4.9, 13.1)}'`,
    "gblur=sigma=0.6",
    "eq=contrast=0.95:saturation=0.9:gamma=1.02",
    `noise=alls=${grain}:allf=t+u`,
  ].join(",");
}

export async function videoPhoneFinish(source, destination, options = {}) {
  const info = await probe(source);
  const stream = info.streams.find((item) => item.codec_type === "video");
  if (!stream) throw Error("Phone finish source has no video stream.");
  const { width, height } = displayDimensions(stream);
  const hasAudio = info.streams.some((item) => item.codec_type === "audio");
  await exec("ffmpeg", [
    "-nostdin", "-y", "-v", "error", "-i", source,
    "-vf", videoPhoneFinishFilter({ width, height, ...options }),
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", "-c:a", "copy"] : ["-an"]),
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    destination,
  ], { timeout: 10 * 60 * 1000 });
}
