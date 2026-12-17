"""Generate candidate faces for Lingo's interviewer with Stable Diffusion XL (open source).

Usage:  tools/.venv-gen/Scripts/python tools/make_face.py [count] [first_seed]
Writes tools/faces/face_<seed>.jpg. The person in these pictures does not exist.
"""

import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).parent
os.environ.setdefault("HF_HOME", str(HERE / "hf-cache"))  # keep the big model files on F:

import torch  # noqa: E402
from diffusers import AutoencoderKL, StableDiffusionXLPipeline  # noqa: E402

# GTX 16xx cards return NaNs (black images) from cuDNN half-precision convolutions.
torch.backends.cudnn.enabled = False

PROMPT = (
    "webcam photo, friendly professional job interviewer, head and shoulders centred, "
    "facing the camera, looking into the lens, lips closed, soft smile, eyes open, neat hair, "
    "navy blazer, white shirt, blurred bright office, window light, realistic skin, 35mm photo"
)
NEGATIVE = (
    "cartoon, illustration, anime, 3d render, painting, drawing, cgi, plastic skin, "
    "open mouth, teeth, glasses, sunglasses, hat, hands, microphone, headphones, text, watermark, logo, "
    "head turned, profile, tilted head, looking away, closed eyes, deformed, blurry face, extra limbs"
)


def main() -> None:
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    seed0 = int(sys.argv[2]) if len(sys.argv) > 2 else 1000
    out = HERE / "faces"
    out.mkdir(exist_ok=True)

    # The fp16-fix VAE avoids black images in half precision.
    vae = AutoencoderKL.from_pretrained("madebyollin/sdxl-vae-fp16-fix", torch_dtype=torch.float16)
    pipe = StableDiffusionXLPipeline.from_pretrained(
        "stabilityai/stable-diffusion-xl-base-1.0",
        vae=vae,
        torch_dtype=torch.float16,
        variant="fp16",
        use_safetensors=True,
    )
    pipe.enable_model_cpu_offload()  # fits in 6 GB by moving parts on and off the GPU

    for seed in range(seed0, seed0 + count):
        t = time.time()
        image = pipe(
            PROMPT,
            negative_prompt=NEGATIVE,
            width=1344,
            height=768,
            num_inference_steps=30,
            guidance_scale=6.0,
            generator=torch.Generator("cpu").manual_seed(seed),
        ).images[0]
        lo, hi = image.convert("L").getextrema()
        path = out / f"face_{seed}.jpg"
        image.save(path, quality=92)
        print(f"{path.name}  {time.time() - t:.0f}s  brightness {lo}-{hi}", flush=True)


if __name__ == "__main__":
    main()
