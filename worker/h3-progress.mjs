export function renderNodes(graph, phase) {
  const nodes = {};
  function visit(id) {
    if (Object.hasOwn(nodes, id) || !Object.hasOwn(graph, id)) return;
    const node = graph[id];
    nodes[id] = node.class_type;
    for (const link of Object.values(node.inputs ?? {})) {
      if (Array.isArray(link) && typeof link[0] === "string" && Number.isInteger(link[1])) visit(link[0]);
    }
  }
  const output = phase === "still" ? "SaveImage" : "SaveVideo";
  for (const [id, node] of Object.entries(graph)) if (node.class_type === output) visit(id);
  return nodes;
}

export function applyRenderEvent(pass, nodes, type, data, now = Date.now()) {
  const isNode = (id) => id != null && Object.hasOwn(nodes, id);
  const done = new Set(pass.done);
  let node = pass.node;
  let nodeStartedAt = pass.nodeStartedAt;
  const nodeTimings = [...(pass.nodeTimings ?? [])];
  let step = pass.step;
  if (type === "execution_cached") {
    for (const id of data.nodes ?? []) if (isNode(id)) done.add(String(id));
  } else if (type === "executing" && isNode(data.node)) {
    if (node && node !== String(data.node)) done.add(node);
    node = String(data.node);
  } else if (type === "progress_state") {
    for (const [id, info] of Object.entries(data.nodes ?? {})) {
      if (!isNode(id)) continue;
      if (info.state === "finished") done.add(id);
      if (info.state === "running") node = id;
    }
    if (done.has(node)) node = null;
  } else if (type === "progress" && isNode(data.node)) {
    node = String(data.node);
    if (Number.isFinite(data.value) && Number.isFinite(data.max) && data.value >= 0 && data.value <= data.max && data.max > 0) {
      const first = step?.node === node && data.value >= step.value ? step : null;
      step = { node, value: data.value, total: data.max, firstValue: first?.firstValue ?? data.value, firstAt: first?.firstAt ?? now, at: now };
    }
  } else if (type === "execution_success") {
    for (const id of Object.keys(nodes)) done.add(id);
    node = null;
  } else if (!["execution_start", "execution_error", "execution_interrupted"].includes(type)) {
    return pass;
  }
  if (step?.node !== node) step = null;
  if (node !== pass.node) {
    if (pass.node && pass.nodeStartedAt) nodeTimings.push({ node: pass.node, type: nodes[pass.node], started_at: pass.nodeStartedAt, ended_at: now });
    nodeStartedAt = node ? now : null;
  }
  return { ...pass, done: [...done], node, nodeType: nodes[node] ?? null, nodeStartedAt, nodeTimings: nodeTimings.slice(-100), step, connected: true };
}

export function watchRenderProgress(base, headers, clientId, onMessage, onDisconnect) {
  const url = new URL(`${base}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("clientId", clientId);
  let socket, retry, stopped = false;
  let ready;
  const started = new Promise((resolve) => { ready = resolve; });
  const timeout = setTimeout(ready, 2500);
  function connect() {
    try { socket = new WebSocket(url, { headers }); }
    catch { ready(); return; }
    socket.addEventListener("open", () => { clearTimeout(timeout); ready(); });
    socket.addEventListener("message", ({ data }) => {
      if (stopped || typeof data !== "string") return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (event?.data?.prompt_id) onMessage(event);
    });
    socket.addEventListener("close", () => {
      ready();
      if (!stopped) {
        onDisconnect();
        retry = setTimeout(connect, 5000);
      }
    });
  }
  connect();
  return { started, close() { stopped = true; clearTimeout(timeout); clearTimeout(retry); ready(); socket?.close(); } };
}
