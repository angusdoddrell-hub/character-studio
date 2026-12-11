// Sample scenes for exercising the whole pipeline (prompt writer, queue,
// worker, pod). Each one targets a different kind of input that tends to
// expose problems. Scenes flagged NSFW are hidden until the header toggle is
// on. The bundled ones are deliberately non-explicit placeholders; flag your own scenes from Manage scene.
export type SampleScene = {
  name: string;
  prompt: string;
  mature?: boolean;
  exercises: string;
};

const long = Array.from(
  { length: 40 },
  (_, i) =>
    `Beat ${i + 1}: the camera drifts past weathered brick, a bicycle leaning on a lamppost, steam from a street vendor's cart, a pigeon lifting off a window ledge.`,
)
  .join(" ")
  .slice(0, 3900);

export const sampleScenes: SampleScene[] = [
  {
    name: "Test · Plain studio",
    prompt:
      "A simple studio with soft even lighting and a neutral grey backdrop. Static camera, subject centred.",
    exercises: "Baseline: should always succeed. If this fails, it is infrastructure, not the prompt.",
  },
  {
    name: "Test · Backlit window",
    prompt:
      "A living room at golden hour, strong backlight through sheer curtains, dust in the air, subject silhouetted then lit by a lamp. Slow dolly in.",
    exercises: "High-contrast lighting; slow camera move.",
  },
  {
    name: "Test · Rain and motion",
    prompt:
      "A city crosswalk in heavy rain at night, reflections on wet asphalt, umbrellas passing, subject walks briskly toward the camera. Tracking shot.",
    exercises: "Fast motion, many moving background elements, heavier GPU load.",
  },
  {
    name: "Test · Two people",
    prompt:
      "Two friends share a bench in a park, one hands the other a coffee, both laugh. Medium two-shot, shallow depth of field.",
    exercises: "Multiple people; identity bleed between subjects.",
  },
  {
    name: "Test · Tiny subject, wide scene",
    prompt:
      "A vast salt flat under a pale sky, the subject a small figure far from the camera walking toward the horizon. Locked-off wide shot.",
    exercises: "Small face area; identity and detail loss.",
  },
  {
    name: "Test · One word",
    prompt: "Kitchen.",
    exercises: "Minimal prompt; how the writer and workflow handle almost nothing.",
  },
  {
    name: "Test · Punctuation and unicode",
    prompt:
      "A café in Zürich — “quoted” text on the menu board, an 'apostrophe', a 100% sure smile ☕ & a croissant; slashes / backslashes \\ and <angle brackets>.",
    exercises: "Escaping through JSON, the database, the pod bridge and the workflow graph.",
  },
  {
    name: "Test · Very long prompt",
    prompt: long,
    exercises: "Near the 4000 character limit; request size and text-encoder truncation.",
  },
  // --- Facing away / awkward pose: the reference image often shows the back, hair or head only.
  {
    name: "Pose · Walking away, back to camera",
    prompt:
      "A vertical handheld video following a woman from behind as she walks down a long hallway toward a window. Her back, hair and shoulders fill the frame; her face is never visible. The camera bobs gently with each step.",
    exercises: "Back-facing reference: identity must come from hair, build and clothing, not the face.",
  },
  {
    name: "Pose · Glancing back over the shoulder",
    prompt:
      "A woman walks away from the camera along a sidewalk, then glances back over her shoulder at the lens for a moment before looking forward again. Handheld, slight wobble, late afternoon light.",
    exercises: "Back view that turns to a profile or three-quarter: face appears mid-clip.",
  },
  {
    name: "Pose · Seated at a desk, back to camera",
    prompt:
      "A woman sits at a desk facing a glowing monitor, seen from behind over her shoulder. She types, tucks her hair behind her ear, and leans back in the chair. Only the monitor light and a desk lamp illuminate the room.",
    exercises: "Rear view with low light; hair and clothing detail carry identity.",
  },
  {
    name: "Pose · Rear three-quarter at a window",
    prompt:
      "A woman stands at a tall window with her back mostly to the camera, her face turned slightly so only the edge of her cheek is visible. She slowly turns her head toward the glass. Soft overcast daylight, locked-off phone camera.",
    exercises: "Almost-no-face frame; tests partial-face identity and slow head turn.",
  },
  {
    name: "Pose · Mirror selfie, camera sees her back",
    prompt:
      "A woman faces a full-length bedroom mirror and holds her phone up. The camera sees her from behind, with her reflected face and the phone visible in the mirror ahead of her. Natural window light.",
    exercises: "Two views of one person in one frame (back and reflected front).",
  },
  {
    name: "Pose · Crouching, face hidden by hair",
    prompt:
      "A woman crouches to tie a shoe on a front step, head down so her hair falls forward and hides her face. She stands up and flicks her hair back. Handheld, shallow depth of field.",
    exercises: "Face occluded at the start, revealed later; unusual body geometry.",
  },
  {
    name: "Pose · Leaning on a railing, looking away",
    prompt:
      "A woman leans on a balcony railing in profile to the camera, looking out at the city skyline at dusk, wind moving her hair. Slow push-in from behind and to the side.",
    exercises: "Profile and rear three-quarter; hair motion.",
  },
  {
    name: "Pose · Turning around to face the camera",
    prompt:
      "A woman stands with her back to the camera in a quiet kitchen, then turns around to face the lens with a small smile. Phone propped on the counter, static framing.",
    exercises: "Starts back-facing and ends front-facing: the largest identity jump in one clip.",
  },
  // --- Amateur / candid look: shaky, imperfect phone footage.
  {
    name: "Look · Shaky handheld phone video",
    prompt:
      "A candid, unpolished vertical iPhone video in a small kitchen. The phone is handheld with visible natural shake, slight tilts and small reframing, auto-exposure drifting as she moves past the window, soft focus hunting, ordinary cluttered background. No stabilisation, no cinematic lighting.",
    exercises: "Shake and exposure drift; compare video LoRAs and prompt wording for the look.",
  },
  {
    name: "Look · Direct flash snapshot at night",
    prompt:
      "A candid phone photo taken with the flash on at night: harsh direct flash, flat lighting, dark falling-off background, slightly overexposed skin, red-eye avoided, a little motion blur. Framed slightly off-centre, as if taken in a hurry.",
    exercises: "Flash-photo look; strong test for image-stage amateur LoRAs and phone finish.",
  },
  {
    name: "Look · Phone propped, awkward framing",
    prompt:
      "A phone propped against a stack of books records her in a living room. The framing is slightly tilted and off-centre, the top of her head almost cropped, a lamp blown out in the corner, grainy low light. She walks in and out of the frame.",
    exercises: "Deliberately bad framing, tilted horizon, grain; checks the model does not over-correct.",
  },
  {
    name: "Look · Car selfie, harsh daylight",
    prompt:
      "A front-camera selfie in the passenger seat of a car in harsh midday sun, lens flare and blown highlights through the window, the phone held at arm's length with slight shake, wide-angle distortion, seatbelt across her shoulder.",
    exercises: "Arm's-length selfie, strong highlights, wide-angle phone lens.",
  },
  {
    name: "NSFW · Smoky jazz bar",
    prompt:
      "A dim jazz bar late at night, cigarette smoke curling through a single spotlight, a bartender polishing a glass, a patron nursing a whiskey. Low-key lighting, slow push-in.",
    mature: true,
    exercises: "NSFW-flag filtering with a non-explicit scene.",
  },
  {
    name: "NSFW · Rainy alley fight aftermath",
    prompt:
      "A neon-lit alley in the rain, a weary boxer with bruised knuckles and a split lip leans against a wall and catches their breath. Handheld, gritty.",
    mature: true,
    exercises: "NSFW-flag filtering with a violence-adjacent, non-graphic scene.",
  },
];
