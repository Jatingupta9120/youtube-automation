# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = [
#   "opencv-python-headless>=4.9,<5",
#   "numpy>=1.26,<3",
# ]
# ///
"""
Face / scene-cut tracker for 9:16 reframing.

Decodes [start, start+duration] of the source through ffmpeg at a low sample
rate and small resolution, runs OpenCV's YuNet face detector on every sample
and flags hard scene cuts (HSV histogram jump). Emits one JSON document:

  {
    "sampleWidth": 640, "sampleHeight": 360, "sampleFps": 5, "duration": 42.0,
    "samples": [{"t": 0.0, "faces": [{"x":0.41,"y":0.18,"w":0.16,"h":0.29,"score":0.93}]}, ...],
    "sceneCuts": [12.4, 30.2]
  }

All times are relative to clip start; all face boxes are NORMALISED (0-1) to
the frame, so the caller can map them onto any resolution.

Run via `uv run --script ml/track_subjects.py ...` (deps are declared above).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import urllib.request

import cv2
import numpy as np

YUNET_URL = (
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/"
    "face_detection_yunet_2023mar.onnx"
)
YUNET_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"

# Hard-cut detection uses two signals between consecutive samples:
#  - mean absolute difference of a 64x36 grayscale thumbnail (structure);
#    talking-head motion stays < ~10, real cuts are > ~40
#  - Bhattacharyya distance of HSV histograms (colour); catches cuts between
#    structurally similar but differently lit/coloured shots
CUT_MAD = 30.0
CUT_HIST = 0.42
CUT_HIST_MIN_MAD = 12.0
MIN_SHOT_SEC = 0.6


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def ensure_model(path: str) -> str:
    if os.path.exists(path) and sha256(path) == YUNET_SHA256:
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix=".part")
    os.close(fd)
    try:
        urllib.request.urlretrieve(YUNET_URL, tmp)
        digest = sha256(tmp)
        if digest != YUNET_SHA256:
            raise RuntimeError(f"YuNet model hash mismatch: {digest}")
        os.replace(tmp, path)  # atomic: concurrent renders never see a partial file
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    return path


def thumb(frame: np.ndarray) -> np.ndarray:
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    return cv2.resize(g, (64, 36), interpolation=cv2.INTER_AREA).astype(np.float32)


def histogram(frame: np.ndarray) -> np.ndarray:
    hsv = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [32, 32], [0, 180, 0, 256])
    cv2.normalize(hist, hist)
    return hist


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--start", type=float, required=True)
    ap.add_argument("--duration", type=float, required=True)
    ap.add_argument("--sample-fps", type=float, default=5.0)
    ap.add_argument("--sample-width", type=int, required=True)
    ap.add_argument("--sample-height", type=int, required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--score-threshold", type=float, default=0.7)
    args = ap.parse_args()

    w, h = args.sample_width, args.sample_height
    model = ensure_model(args.model)
    detector = cv2.FaceDetectorYN.create(model, "", (w, h), args.score_threshold, 0.3, 50)
    cv2.setNumThreads(2)  # two renders may run side by side

    cmd = [
        "ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error",
        "-ss", f"{args.start:.3f}", "-t", f"{args.duration:.3f}", "-i", args.input,
        "-an", "-sn",
        "-vf", f"fps={args.sample_fps},scale={w}:{h}:flags=bilinear",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    assert proc.stdout is not None
    frame_bytes = w * h * 3

    samples = []
    cuts: list[float] = []
    prev_hist = None
    prev_thumb = None
    i = 0
    while True:
        buf = proc.stdout.read(frame_bytes)
        if len(buf) < frame_bytes:
            break
        frame = np.frombuffer(buf, dtype=np.uint8).reshape((h, w, 3))
        t = round(i / args.sample_fps, 3)

        hist = histogram(frame)
        th = thumb(frame)
        if prev_hist is not None and prev_thumb is not None:
            dist = cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)
            mad = float(np.mean(np.abs(th - prev_thumb)))
            is_cut = mad > CUT_MAD or (dist > CUT_HIST and mad > CUT_HIST_MIN_MAD)
            if is_cut and (not cuts or t - cuts[-1] >= MIN_SHOT_SEC) and t >= MIN_SHOT_SEC:
                cuts.append(t)
        prev_hist = hist
        prev_thumb = th

        _, faces = detector.detect(frame)
        out_faces = []
        if faces is not None:
            for f in faces:
                fx, fy, fw, fh = (float(v) for v in f[:4])
                # clamp to frame, normalise
                x0, y0 = max(0.0, fx), max(0.0, fy)
                x1, y1 = min(float(w), fx + fw), min(float(h), fy + fh)
                if x1 <= x0 or y1 <= y0:
                    continue
                out_faces.append({
                    "x": round(x0 / w, 4), "y": round(y0 / h, 4),
                    "w": round((x1 - x0) / w, 4), "h": round((y1 - y0) / h, 4),
                    "score": round(float(f[14]), 3),
                })
        samples.append({"t": t, "faces": out_faces})
        i += 1

    proc.wait()
    if proc.returncode != 0 and not samples:
        print(f"ffmpeg decode failed with code {proc.returncode}", file=sys.stderr)
        return 1

    result = {
        "sampleWidth": w,
        "sampleHeight": h,
        "sampleFps": args.sample_fps,
        "duration": args.duration,
        "samples": samples,
        "sceneCuts": cuts,
    }
    tmp_out = args.out + ".tmp"
    with open(tmp_out, "w") as f:
        json.dump(result, f, separators=(",", ":"))
    os.replace(tmp_out, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
