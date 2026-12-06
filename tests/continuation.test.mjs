import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  rm,
  copyFile,
  readFile,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { probe } from "../worker/media.mjs";
import { buildRenderCopy } from "../worker/render-prompt.mjs";

test("replacement sends only the chosen details and directions", () => {
  const character = {
    name: "A",
    preserve_details: "Round silver glasses.",
    appearance: "Invented dance description",
    bio: "Fictional dancer",
  };
  const copy = buildRenderCopy(character, {
    mode: "animate",
    template: "Dance",
  });
  assert.match(copy.prompt, /silver glasses/);
  assert.doesNotMatch(copy.prompt, /dance/i);
});

let ffmpeg = true;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
} catch {
  ffmpeg = false;
}
test(
  "worker joins full templates and both extensions at 24 fps without duplicating anchors",
  { skip: !ffmpeg && "requires FFmpeg", timeout: 120000 },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "studio-continuation-"));
    const owner = randomUUID(),
      character = randomUUID(),
      image = randomUUID(),
      motion = randomUUID();
    const project = path.resolve(".");
    const env = {
      ...process.env,
      STUDIO_PASSWORD: "test-only",
      STUDIO_MEDIA_ROOT: path.join(root, "media"),
      STUDIO_DB_PATH: path.join(root, "studio.db"),
      STUDIO_WORK_ROOT: path.join(root, "work"),
      COMFY_ROOT: root,
      COMFY_REMOTE: "false",
      MODEL_PRESET: "animate",
      WORKER_ROLE: "gpu",
    };
    process.env.STUDIO_DB_PATH = env.STUDIO_DB_PATH;
    const { db, insert, enqueue, get, retryRender } =
      await import("../lib/local-db.mjs");
    const files = path.join(env.STUDIO_MEDIA_ROOT, owner);
    await mkdir(files, { recursive: true });
    await mkdir(path.join(root, "output"));
    const src = path.join(files, motion + ".mp4");
    function ff(args) {
      execFileSync("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        ...args,
      ]);
    }
    ff([
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=96x64:rate=24",
      "-frames:v",
      "294",
      src,
    ]);
    ff(["-i", src, "-frames:v", "1", path.join(files, image + ".png")]);
    for (const [id, ext, kind] of [
      [motion, "mp4", "video"],
      [image, "png", "image"],
    ])
      insert("assets", {
        id,
        user_id: owner,
        name: id,
        kind,
        path: owner + "/" + id + "." + ext,
        size: 1,
      });
    insert("characters", {
      id: character,
      user_id: owner,
      asset_id: image,
      name: "Test",
      bio: "",
      appearance: "",
      visual_prompt: "",
      preserve_details: "Round silver glasses.",
    });
    const payload = {
      mode: "animate",
      character_id: character,
      motion_id: motion,
      quality: "draft",
      aspect: "source",
      seed: 42,
      start: 0,
      template: "Custom",
    };
    const schemas = {
      ...JSON.parse(await readFile("research/object-info.json")),
      ...JSON.parse(await readFile("research/replacement-node-schemas.json")),
    };
    for (const weight of [
      "Wan2_2-Animate-14B_fp8_e4m3fn_scaled_KJ.safetensors",
      "wan2.2_ti2v_5B_fp16.safetensors",
    ])
      schemas.UNETLoader.input.required.unet_name[0].push(weight);
    schemas.VAELoader.input.required.vae_name[0].push("wan2.2_vae.safetensors");
    for (const [node, field, value] of [
      ["CLIPLoader", "clip_name", "umt5_xxl_fp8_e4m3fn_scaled.safetensors"],
      ["VAELoader", "vae_name", "wan_2.1_vae.safetensors"],
      ["CLIPVisionLoader", "clip_name", "clip_vision_h.safetensors"],
      [
        "LoraLoaderModelOnly",
        "lora_name",
        "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors",
      ],
      ["OnnxDetectionModelLoader", "vitpose_model", "vitpose-l-wholebody.onnx"],
      ["OnnxDetectionModelLoader", "yolo_model", "yolov10m.onnx"],
    ])
      schemas[node].input.required[field][0].push(value);
    const { saveWorkflowSettings } =
      await import("../lib/workflow-settings.mjs");
    const adapter = randomUUID();
    const header = Buffer.from(
      JSON.stringify({
        weight: { dtype: "F32", shape: [1], data_offsets: [0, 4] },
      }),
    );
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(header.length));
    const file = Buffer.concat([length, header, Buffer.alloc(4)]);
    const { MODELS } = await import("../worker/workflows.mjs");
    await mkdir(path.join(root, "builtin-loras"));
    await writeFile(path.join(root, "builtin-loras", MODELS.relight), file);
    schemas.LoraLoaderModelOnly.input.required.lora_name[0].push("studio/" + MODELS.relight);
    await writeFile(path.join(files, adapter + ".safetensors"), file);
    insert("assets", {
      id: adapter,
      user_id: owner,
      name: "Test adapter",
      kind: "lora",
      path: owner + "/" + adapter + ".safetensors",
      size: file.length,
    });
    schemas.LoraLoaderModelOnly.input.required.lora_name[0].push(
      "studio/" + adapter + ".safetensors",
    );
    const adapters = [
      { id: "lightx2v", weight: 0.65 },
      { id: adapter, weight: -0.25 },
    ];
    assert.throws(
      () => saveWorkflowSettings(randomUUID(), "animate-draft", 0, adapters),
      /unavailable/,
    );
    let editedDuringPreparation = false;
    const graphs = [];
    const server = createServer(async (req, res) => {
      try {
        let value;
        if (req.url.startsWith("/object_info/")) {
          const type = decodeURIComponent(req.url.slice("/object_info/".length));
          if (!editedDuringPreparation) {
            saveWorkflowSettings(owner, "animate-draft", 0, adapters);
            editedDuringPreparation = true;
          }
          value = schemas[type] ? { [type]: schemas[type] } : {};
        } else if (req.url === "/prompt") {
          const body = [];
          for await (const item of req) body.push(item);
          const graph = Object.values(JSON.parse(Buffer.concat(body)).prompt);
          graphs.push(graph);
          if (graphs.length === 1) {
            assert.ok(saveWorkflowSettings(owner, "animate-draft", 1, []));
            assert.equal(
              saveWorkflowSettings(owner, "animate-draft", 1, adapters),
              null,
            );
          }
          const video = graph.find((n) => n.class_type === "LoadVideo");
          if (video)
            await copyFile(
              path.join(root, "input", video.inputs.file),
              path.join(root, "output", "mock.mp4"),
            );
          else {
            const still = graph.find((n) => n.class_type === "LoadImage");
            ff([
              "-loop",
              "1",
              "-framerate",
              "24",
              "-i",
              path.join(root, "input", still.inputs.image),
              "-frames:v",
              "121",
              "-pix_fmt",
              "yuv420p",
              path.join(root, "output", "mock.mp4"),
            ]);
          }
          value = { prompt_id: "mock" };
        } else if (req.url === "/history/mock")
          value = {
            mock: {
              status:
                graphs.length === 2
                  ? { status_str: "error" }
                  : { completed: true },
              outputs: {
                output: { videos: [{ filename: "mock.mp4", type: "output" }] },
              },
            },
          };
        else throw Error(req.url);
        res.end(JSON.stringify(value));
      } catch (error) {
        res.writeHead(500);
        res.end(String(error));
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    env.COMFY_URL = "http://127.0.0.1:" + server.address().port;
    const child = spawn(
      process.execPath,
      [path.join(project, "worker/index.mjs")],
      { cwd: root, env, stdio: "ignore" },
    );
    t.after(async () => {
      const closed = once(child, "close");
      child.kill("SIGKILL");
      await closed;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      db.close();
      await rm(root, { recursive: true, force: true });
    });
    async function render(extra, frames) {
      const id = randomUUID();
      enqueue(owner, "render", { ...payload, ...extra }, id);
      for (let i = 0; i < 400; i++) {
        const job = get("jobs", { id });
        if (
          job.status === "failed" &&
          graphs.length === 2 &&
          extra.length_mode === "full"
        ) {
          assert.equal(job.result.next_part, 1);
          retryRender(owner, id);
          continue;
        }
        assert.notEqual(job.status, "failed", job.error);
        if (job.status === "complete") {
          const output = (await probe(path.join(files, id + ".mp4")))
            .streams[0];
          assert.equal(Number(output.nb_frames), frames);
          assert.equal(output.avg_frame_rate, "24/1");
          return id;
        }
        await sleep(150);
      }
      assert.fail("Worker timed out");
    }
    await render({ length_mode: "full" }, 294);
    assert.equal(graphs.length, 5);
    for (const graph of graphs.slice(1))
      assert.ok(
        graph.find((n) => n.class_type === "WanAnimateToVideo").inputs
          .continue_motion,
      );
    for (const graph of graphs)
      assert.deepEqual(
        graph
          .filter((n) => n.class_type === "LoraLoaderModelOnly")
          .map((n) => n.inputs.strength_model),
        [0.65, -0.25],
      );
    const preview = await render({ length_mode: "preview" }, 240);
    assert.ok(
      !graphs.at(-1).some((n) => n.class_type === "LoraLoaderModelOnly"),
    );
    saveWorkflowSettings(owner, "extend-5s", 0, [{ id: adapter, weight: 0.3 }]);
    const guided = await render(
      { extend_from: preview, extension_kind: "template" },
      294,
    );
    assert.equal(
      get("generations", { id: guided }).settings.source_exhausted,
      true,
    );
    await render(
      {
        extend_from: guided,
        extension_kind: "imagine",
        motion_id: randomUUID(),
      },
      414,
    );
    assert.equal(
      graphs.at(-1).find((n) => n.class_type === "LoraLoaderModelOnly").inputs
        .strength_model,
      0.3,
    );
    assert.ok(
      graphs.at(-1).some((n) => n.class_type === "Wan22ImageToVideoLatent"),
    );
    saveWorkflowSettings(owner, "animate-high", 0, [{id:"wan-animate-relight",weight:0.5}]);
    await render({ quality: "high", start: 12 }, 6);
    const lighting = graphs.at(-1).find(n => n.class_type === "LoraLoaderModelOnly");
    assert.equal(lighting.inputs.lora_name, "studio/" + MODELS.relight);
    assert.equal(lighting.inputs.strength_model, 0.5);
    assert.deepEqual(await readFile(path.join(root, "models", "loras", lighting.inputs.lora_name)), file);
    await render({quality:"high", length_mode:"check"}, 48);
    const beforeWindows = graphs.length;
    await render({quality:"high", length_mode:"windowed"}, 240);
    assert.equal(graphs.length - beforeWindows, 3);
    for (const graph of graphs.slice(beforeWindows)) {
      const condition = graph.find(n => n.class_type === "WanAnimateToVideo");
      assert.equal(condition.inputs.length, 81);
      assert.equal(condition.inputs.width, 832);
    }
  },
);
