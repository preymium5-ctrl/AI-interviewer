"""Find the eyes, brows, mouth, chin and head outline in a face photo (MediaPipe, open source).

Usage:  tools/.venv-gen/Scripts/python tools/face_points.py <photo.jpg> <out.json> [preview.jpg]
The JSON is what the browser uses to animate the photo.
"""

import json
import sys
from pathlib import Path

import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision
from PIL import Image, ImageDraw

MODEL = Path(__file__).parent / "face_landmarker.task"

# MediaPipe face-mesh point numbers.
P = {
    "mouth_left": 61, "mouth_right": 291, "lip_top": 0, "lip_inner_top": 13,
    "lip_inner_bottom": 14, "lip_bottom": 17, "chin": 152, "nose_tip": 1, "forehead": 10,
    "cheek_left": 234, "cheek_right": 454,
    "eyeL_outer": 33, "eyeL_inner": 133, "eyeL_top": 159, "eyeL_bottom": 145,
    "eyeR_inner": 362, "eyeR_outer": 263, "eyeR_top": 386, "eyeR_bottom": 374,
    "browL": 105, "browR": 334,
    "jaw_left": 172, "jaw_right": 397,
}


def main() -> None:
    photo, out = Path(sys.argv[1]), Path(sys.argv[2])
    preview = Path(sys.argv[3]) if len(sys.argv) > 3 else None

    options = vision.FaceLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(MODEL)), num_faces=1
    )
    with vision.FaceLandmarker.create_from_options(options) as finder:
        result = finder.detect(mp.Image.create_from_file(str(photo)))
    if not result.face_landmarks:
        sys.exit("No face found in the photo.")

    img = Image.open(photo)
    w, h = img.size
    lm = result.face_landmarks[0]
    pts = {name: [round(lm[i].x * w, 1), round(lm[i].y * h, 1)] for name, i in P.items()}
    data = {"width": w, "height": h, "points": pts}
    out.write_text(json.dumps(data, indent=1))
    print(json.dumps(data))

    if preview:
        d = ImageDraw.Draw(img)
        for x, y in pts.values():
            d.ellipse([x - 3, y - 3, x + 3, y + 3], outline=(0, 255, 0), width=2)
        img.save(preview, quality=90)


if __name__ == "__main__":
    main()
