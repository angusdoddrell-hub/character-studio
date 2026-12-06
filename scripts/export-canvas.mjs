// Convert the shipped API recipes to editable ComfyUI canvases using the tested pod's node schemas.
import { readFile, writeFile, readdir } from "node:fs/promises";
const schemas = JSON.parse(await readFile("research/object-info.json", "utf8"));
Object.assign(schemas, JSON.parse(await readFile("research/replacement-node-schemas.json", "utf8")));
for (const filename of (await readdir("public/workflows")).filter((f) =>
  f.endsWith(".api.json"),
)) {
  const graph = JSON.parse(
      await readFile("public/workflows/" + filename, "utf8"),
    ),
    links = [],
    nodes = [];
  const levels = new Map();
  function depth(id) {
    if (levels.has(id)) return levels.get(id);
    const d =
      1 +
      Math.max(
        -1,
        ...Object.values(graph[id].inputs)
          .filter(Array.isArray)
          .map((v) => depth(v[0])),
      );
    levels.set(id, d);
    return d;
  }
  const columns = new Map();
  for (const [id, node] of Object.entries(graph)) {
    const schema = schemas[node.class_type];
    if (!schema) throw Error(`Missing schema ${node.class_type}`);
    const all = { ...schema.input?.required, ...schema.input?.optional },
      widgets = [],
      inputs = [];
    for (const [name, spec] of Object.entries(all)) {
      const value = node.inputs[name],
        kind = spec[0],
        options = spec[1] || {},
        isWidget =
          (Array.isArray(kind) ||
            ["INT", "FLOAT", "STRING", "BOOLEAN"].includes(kind)) &&
          !options.forceInput;
      if (!isWidget || Array.isArray(value))
        inputs.push({
          name,
          type: Array.isArray(kind) ? "COMBO" : kind,
          link: null,
          ...(isWidget ? { widget: { name } } : {}),
        });
      if (isWidget) {
        widgets.push(
          value !== undefined && !Array.isArray(value)
            ? value
            : (options.default ??
                (Array.isArray(kind) ? kind[0] : kind === "STRING" ? "" : 0)),
        );
        if (options.control_after_generate) widgets.push("fixed");
      }
    }
    if (["LoadImage", "LoadVideo"].includes(node.class_type))
      widgets.push("image");
    const column = depth(id),
      row = columns.get(column) || 0;
    columns.set(column, row + 1);
    nodes.push({
      id: Number(id),
      type: node.class_type,
      pos: [column * 380, row * 380],
      size: [330, Math.max(160, 90 + widgets.length * 26)],
      flags: {},
      order: nodes.length,
      mode: 0,
      inputs,
      outputs: (schema.output || []).map((type, i) => ({
        name: schema.output_name?.[i] || type,
        type,
        links: [],
        slot_index: i,
      })),
      properties: { "Node name for S&R": node.class_type },
      widgets_values: widgets,
    });
  }
  for (const [id, node] of Object.entries(graph))
    for (const [name, value] of Object.entries(node.inputs))
      if (Array.isArray(value)) {
        const source = nodes.find((n) => n.id === Number(value[0])),
          dest = nodes.find((n) => n.id === Number(id)),
          inputIndex = dest.inputs.findIndex((i) => i.name === name),
          output = source.outputs[value[1]];
        if (inputIndex < 0 || !output) throw Error("Broken canvas link");
        const linkId = links.length + 1;
        dest.inputs[inputIndex].link = linkId;
        output.links.push(linkId);
        links.push([
          linkId,
          source.id,
          value[1],
          dest.id,
          inputIndex,
          output.type,
        ]);
      }
  await writeFile(
    "public/workflows/" + filename.replace(".api.json", ".canvas.json"),
    JSON.stringify(
      {
        last_node_id: Math.max(...nodes.map((n) => n.id)),
        last_link_id: links.length,
        nodes,
        links,
        groups: [],
        config: {},
        extra: { ds: { scale: 0.5, offset: [40, 40] } },
        version: 0.4,
      },
      null,
      2,
    ),
  );
}
console.log(
  "Exported editable ComfyUI canvas templates from installed node schemas",
);
