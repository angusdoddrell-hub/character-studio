import test from "node:test";
import assert from "node:assert/strict";
import { fitSceneTiming } from "../worker/h3-prompt.mjs";

test("a saved scene prompt written for 5 seconds is stretched to the shot length", () => {
  const text = fitSceneTiming("A candid 5-second selfie video. 0–2 seconds: she smiles. 2–5 seconds: she waves.", 10);
  assert.match(text, /10-second selfie/);
  assert.match(text, /0–4 seconds: she smiles/);
  assert.match(text, /4–10 seconds: she waves/);
});

test("a scene prompt without timing is untouched", () => {
  assert.equal(fitSceneTiming("She drinks water.", 12), "She drinks water.");
});
