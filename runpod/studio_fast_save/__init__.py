import json
import os
from fractions import Fraction

import av
import folder_paths
import torch
from comfy_api.latest import ComfyExtension, io, ui


class StudioFastSaveVideo(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="StudioFastSaveVideo",
            display_name="Save Video (fast H.264)",
            category="image/video",
            inputs=[
                io.Video.Input("video"),
                io.String.Input("filename_prefix", default="studio/ComfyUI"),
            ],
            outputs=[],
            hidden=[io.Hidden.prompt, io.Hidden.extra_pnginfo],
            is_output_node=True,
        )

    @classmethod
    def execute(cls, video, filename_prefix):
        width, height = video.get_dimensions()
        folder, filename, counter, subfolder, _ = folder_paths.get_save_image_path(
            filename_prefix, folder_paths.get_output_directory(), width, height
        )
        output_name = f"{filename}_{counter:05}_.mp4"
        output_path = os.path.join(folder, output_name)
        components = video.get_components()
        images = components.images
        frame_rate = Fraction(round(float(components.frame_rate) * 1000), 1000)
        metadata = {}
        if cls.hidden.extra_pnginfo is not None:
            metadata.update(cls.hidden.extra_pnginfo)
        if cls.hidden.prompt is not None:
            metadata["prompt"] = cls.hidden.prompt

        with av.open(
            output_path, mode="w", options={"movflags": "use_metadata_tags"}
        ) as output:
            for key, value in metadata.items():
                output.metadata[key] = (
                    value if isinstance(value, str) else json.dumps(value)
                )
            stream = output.add_stream("h264", rate=frame_rate)
            stream.width = width
            stream.height = height
            stream.pix_fmt = "yuv420p"
            stream.options = {
                "preset": "veryfast",
                "crf": "16",
                "tune": "zerolatency",
                "threads": "2",
            }
            for image in images:
                pixels = (image[..., :3] * 255).clamp(0, 255).to(
                    device=torch.device("cpu"), dtype=torch.uint8
                ).numpy()
                frame = av.VideoFrame.from_ndarray(pixels, format="rgb24")
                frame = frame.reformat(format="yuv420p")
                for packet in stream.encode(frame):
                    output.mux(packet)
            for packet in stream.encode(None):
                output.mux(packet)

        return io.NodeOutput(
            ui=ui.PreviewVideo(
                [ui.SavedResult(output_name, subfolder, ui.FolderType.output)]
            )
        )


class StudioFastSaveExtension(ComfyExtension):
    async def get_node_list(self):
        return [StudioFastSaveVideo]


async def comfy_entrypoint():
    return StudioFastSaveExtension()
