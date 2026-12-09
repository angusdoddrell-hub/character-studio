// Immutable files used in the tested experimental reference-image workflow.
export const replacementAdapters = [
  { sha: '6f18e1c2eccb14b37322607730f26b16bf1169b56cd098ea006cffaec43d1e39', size: 1725921392, url: 'https://huggingface.co/Kijai/MiniMax-H3-experimental/resolve/43680538b2fc75274b1852b41b1e9cc7956b5dfb/loras/MiniMax-H3-Ref2VA-Acc-8Step_pruned_comfy.safetensors' },
  { sha: '68e081db52a09a69e77f109eef45f18661b1f0555af9bc3728a40a8da7c6c75d', size: 298273792, url: 'https://huggingface.co/aptech0081/h3_ref_char_replace_v1/resolve/aa985b7e0d9838e2fa71f98229df6ac22ec82ce9/h3_ref_char_replace_v1.3.safetensors' },
];

export function replacementPrompt({ count, scene, direction, identity }) {
  const pictures = Array.from({ length: count }, (_, i) => `<Picture ${i + 1}>`).join(' and ');
  const role = scene
    ? `<Video 1> is the source scene. Preserve its location, background, lighting, camera angle, framing, pose, and other people. <Subject 1> is the character shown in ${pictures}. Replace only the woman in <Video 1> with <Subject 1>; use the character references for identity and appearance only. Do not copy the setting, pose, camera angle or composition from the character reference pictures. Follow <Video 1> for the complete scene and body placement.`
    : `<Subject 1> is the character shown in ${pictures}. Create a natural, photorealistic image of <Subject 1>, preserving their facial identity, hair and visible appearance. Use the requested setting and pose rather than the backgrounds or poses of the reference pictures.`;
  return ['ero_swap', role, direction && `Requested direction: ${direction}`, identity && `Character details: ${identity}`].filter(Boolean).join('\n');
}

export function applyReplacementGraph(graph, { scene, width, height }) {
  const conditioning = Object.values(graph).find(n => n?.class_type === 'MiniMaxH3ReferenceToVideo');
  const sampler = Object.values(graph).find(n => n?.class_type === 'KSampler');
  const output = Object.values(graph).find(n => n?.class_type === 'ImageFromBatch');
  if (!conditioning?.inputs || !sampler?.inputs || !output?.inputs) throw Error('Incompatible H3 replacement graph');
  conditioning.inputs.length = 39;
  conditioning.inputs.ref_image_size = 'max';
  sampler.inputs.steps = 8;
  output.inputs.batch_index = 34;
  if (scene) {
    graph.studio_scene_image = { class_type: 'LoadImage', inputs: { image: scene } };
    graph.studio_scene_scaled = { class_type: 'ImageScale', inputs: { image: ['studio_scene_image', 0], upscale_method: 'lanczos', width, height, crop: 'center' } };
    graph.studio_scene_video = { class_type: 'RepeatImageBatch', inputs: { image: ['studio_scene_scaled', 0], amount: 51 } };
    conditioning.inputs['ref_videos.ref_video_0'] = ['studio_scene_video', 0];
  }
  return graph;
}
