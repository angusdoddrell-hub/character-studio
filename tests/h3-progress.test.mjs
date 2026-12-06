import test from "node:test";
import assert from "node:assert/strict";
import { applyRenderEvent, renderNodes } from "../worker/h3-progress.mjs";
import { h3Resolution } from "../lib/h3-resolution.mjs";

test("live progress counts cached and executed nodes without counting disconnected loaders", () => {
  const graph = {
    "1": { class_type: "UNETLoader", inputs: {} },
    "2": { class_type: "VAELoader", inputs: {} },
    "3": { class_type: "KSampler", inputs: { model: ["1", 0] } },
    "4": { class_type: "SaveImage", inputs: { images: ["3", 0] } },
  };
  const nodes = renderNodes(graph, "still");
  assert.equal(Object.keys(nodes).length, 3);
  let pass = { total: 3, done: [] };
  const send = (type, data, time) => { pass = applyRenderEvent(pass, nodes, type, data, time); };
  send("execution_cached", { nodes: ["1", "2"] });
  send("executing", { node: "3" });
  send("progress", { node: "3", value: 1, max: 8 }, 1000);
  send("progress", { node: "3", value: 3, max: 8 }, 3000);
  assert.deepEqual(pass.done, ["1"]);
  assert.equal(pass.nodeType, "KSampler");
  assert.deepEqual(pass.step, { node: "3", value: 3, total: 8, firstValue: 1, firstAt: 1000, at: 3000 });
  send("progress_state", { nodes: { "3": { state: "finished" }, "4": { state: "running" } } });
  assert.equal(pass.nodeType, "SaveImage");
  assert.equal(pass.step, null);
  send("execution_success", {});
  assert.equal(pass.done.length, 3);
});

test("opening frame override preserves the video size and legacy render presets", () => {
  const shot = { quality: "high", still_resolution: "standard" };
  assert.deepEqual(h3Resolution(shot, "still"), { width: 288, height: 512 });
  assert.deepEqual(h3Resolution(shot, "video"), { width: 576, height: 1024 });
  assert.deepEqual(h3Resolution({ quality: "high" }, "still"), h3Resolution(shot, "video"));
});
