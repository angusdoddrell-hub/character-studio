import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyReplacementGraph, replacementPrompt } from '../worker/h3-scene-replacement.mjs';
import { chooseReferenceViews } from '../lib/reference-views.mjs';

test('replacement uses the scene as video and retains the sampled final frame', () => {
  const graph = { a: {class_type:'MiniMaxH3ReferenceToVideo',inputs:{}}, b:{class_type:'KSampler',inputs:{}}, c:{class_type:'ImageFromBatch',inputs:{}} };
  applyReplacementGraph(graph, { scene:'scene.png', width:576, height:1024 });
  assert.deepEqual(graph.a.inputs['ref_videos.ref_video_0'], ['studio_scene_video',0]);
  assert.equal(graph.studio_scene_image.inputs.image, 'scene.png');
  assert.equal(graph.a.inputs.length,39);
  assert.equal(graph.c.inputs.batch_index,34);
  assert.equal(graph.b.inputs.steps,8);
});

test('the tested default uses a front and three-quarter reference in order', () => {
  const refs = ['original', 'back', 'three-quarter', 'side'];
  const labels = [{ asset_id:'original', view:'front' }, { asset_id:'back', view:'back' }, { asset_id:'three-quarter', view:'three_quarter' }];
  assert.deepEqual(chooseReferenceViews(refs, labels, 'identity_pair').ids, ['original', 'three-quarter']);
  assert.deepEqual(chooseReferenceViews(['only'], [], 'identity_pair').ids, ['only']);
});

test('an empty replacement direction reproduces the tested prompt without extras', () => {
  const prompt = replacementPrompt({ count:2, scene:true, direction:'', identity:'' });
  assert.match(prompt, /^ero_swap\n<Video 1> is the source scene\./);
  assert.match(prompt, /<Picture 1> and <Picture 2>/);
  assert.match(prompt, /Do not copy the setting, pose, camera angle or composition/);
  assert.doesNotMatch(prompt, /Requested direction:|Character details:|Follow the reference images/);
});

test('no scene leaves video conditioning absent and retains requested direction', () => {
  const graph = { a:{class_type:'MiniMaxH3ReferenceToVideo',inputs:{}}, b:{class_type:'KSampler',inputs:{}}, c:{class_type:'ImageFromBatch',inputs:{}} };
  applyReplacementGraph(graph, { width:576, height:1024 });
  assert.equal(graph.a.inputs['ref_videos.ref_video_0'], undefined);
  const prompt = replacementPrompt({ count:2, scene:false, direction:'Walking on a beach' });
  assert.match(prompt, /<Picture 1> and <Picture 2>/);
  assert.match(prompt, /Walking on a beach/);
  assert.doesNotMatch(prompt, /<Video 1>/);
});
