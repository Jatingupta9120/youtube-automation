# Render assets

Used by the reel renderer (`packages/providers/src/render`).

| File | Source | License |
|---|---|---|
| `fonts/Montserrat-Black.ttf`, `-ExtraBold.ttf`, `-SemiBold.ttf` | github.com/JulietaUla/Montserrat | SIL OFL 1.1 (`fonts/OFL-Montserrat.txt`) |
| `fonts/NotoSansDevanagari-Bold.ttf` | github.com/notofonts/devanagari | SIL OFL 1.1 (`fonts/OFL-NotoSansDevanagari.txt`) |
| `models/face_detection_yunet_2023mar.onnx` | github.com/opencv/opencv_zoo (YuNet) | MIT |

The YuNet model is ~230 KB and committed. If it goes missing, `ml/track_subjects.py`
downloads it again on first use and verifies its SHA-256
(`8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`).

Caption scripts other than Latin/Cyrillic and Devanagari rely on libass's fontconfig
fallback to system fonts. Install e.g. `fonts-noto-core` / `fonts-noto-cjk` on the worker host for those.
