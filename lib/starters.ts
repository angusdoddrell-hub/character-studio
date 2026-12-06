const base =
  "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/8a665db5f05cea82ab8e77a8be70e8c71d536837/input/";
export type Starter = {
  id: string;
  name: string;
  description: string;
  source: string;
  image: string;
  video: string;
  motionName: string;
  imageName: string;
  mode: "animate" | "remix";
  control: "video" | "pose";
  scene: string;
  camera: "Static" | "Slow dolly" | "Tracking";
  seed: number;
  template: "Dance" | "Custom";
};
const animate = {
  source: "https://docs.comfy.org/tutorials/video/wan/wan2-2-animate",
  image: base + "video_wan2_2_14B_animate_reference_image.png",
  video: base + "video_wan2_2_14B_animate_original_video.mp4",
  motionName: "Starter · Animate motion",
  imageName: "Starter · Animate reference",
  mode: "animate" as const,
  control: "video" as const,
  template: "Dance" as const,
};
export const starters: Starter[] = [
  {
    ...animate,
    id: "animate-baseline",
    name: "Performance transfer",
    description: "Match the performer’s pose and expression.",
    scene:
      "A simple studio with soft even lighting. Preserve the character appearance and follow the reference performance.",
    camera: "Static",
    seed: 42,
  },
  {
    ...animate,
    id: "animate-remix",
    name: "Rooftop variation",
    description: "Try warm light and a slow dolly.",
    scene:
      "A rooftop at sunset with warm cinematic lighting and a distant city skyline.",
    camera: "Slow dolly",
    seed: 31415,
  },
  {
    id: "fun-pose",
    name: "Pose-driven remix",
    description: "Build a scene from skeletal motion.",
    source: "https://docs.comfy.org/tutorials/video/wan/wan2-2-fun-control",
    image: base + "video_wan2_2_14B_fun_control_start_image.jpg",
    video: base + "video_wan2_2_14B_fun_control_start_image_control_video.mp4",
    motionName: "Starter · Fun Control pose",
    imageName: "Starter · Fun Control reference",
    mode: "remix",
    control: "pose",
    template: "Custom",
    scene:
      "A bright outdoor setting with soft daylight. Follow the supplied pose sequence and preserve the reference character.",
    camera: "Static",
    seed: 42,
  },
];
