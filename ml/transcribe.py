# /// script
# requires-python = ">=3.10,<3.13"
# dependencies = ["faster-whisper>=1.0", "numpy"]
# ///
"""
Word-level speech transcription sidecar (local, free, CPU).

Run via `uv run --script ml/transcribe.py ...` — uv reads the inline
dependency block above and executes in a cached, isolated env.

Progress is reported on stderr as one JSON object per line:
    {"progress": 42.1}
The transcript is written as JSON to --out (never stdout, which libraries
may pollute):
    {"language": "en", "durationSec": 12.3,
     "segments": [{"text", "start", "end",
                   "words": [{"text", "start", "end", "confidence"}]}]}
"""
import argparse
import json
import os
import sys
import time


def emit(obj):
    sys.stderr.write(json.dumps(obj) + "\n")
    sys.stderr.flush()


def load_wav_16k_mono(path):
    """Read the 16kHz mono s16le wav the Node side extracts with ffmpeg.

    Decoding it ourselves (instead of letting faster-whisper call PyAV)
    sidesteps PyAV API drift — newer `av` releases removed arguments that
    faster-whisper's decode_audio still passes.
    """
    import wave
    import numpy as np

    with wave.open(path, "rb") as wf:
        if wf.getframerate() != 16000 or wf.getnchannels() != 1 or wf.getsampwidth() != 2:
            raise SystemExit(
                f"expected 16kHz mono 16-bit wav, got {wf.getframerate()}Hz "
                f"{wf.getnchannels()}ch {wf.getsampwidth() * 8}-bit"
            )
        frames = wf.readframes(wf.getnframes())
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--audio", help="16kHz mono 16-bit PCM wav")
    p.add_argument("--out", help="path to write transcript JSON")
    p.add_argument("--model", default="small")
    p.add_argument("--compute-type", default="int8")
    p.add_argument("--language", default=None)
    p.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    p.add_argument("--beam-size", type=int, default=1)
    p.add_argument("--warmup", action="store_true", help="only download/load the model, then exit")
    args = p.parse_args()

    from faster_whisper import WhisperModel

    t0 = time.time()
    emit({"stage": "loading_model", "model": args.model})
    model = WhisperModel(
        args.model,
        device="cpu",
        compute_type=args.compute_type,
        cpu_threads=args.threads,
    )
    emit({"stage": "model_loaded", "seconds": round(time.time() - t0, 2)})
    if args.warmup:
        return

    if not args.audio or not args.out:
        p.error("--audio and --out are required unless --warmup")

    # beam_size=1 (greedy): ~2x faster than beam 5 on CPU with negligible
    # word-error difference for clear speech; VAD + word timestamps matter
    # more for clipping than the last % of WER. Override with --beam-size.
    audio = load_wav_16k_mono(args.audio)
    segments_iter, info = model.transcribe(
        audio,
        language=args.language or None,
        beam_size=args.beam_size,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
        condition_on_previous_text=False,  # avoids repetition loops on long audio
    )
    duration = float(info.duration or 0.0)
    emit({"stage": "transcribing", "language": info.language, "durationSec": duration})

    segments = []
    last_pct = -1.0
    for seg in segments_iter:
        words = []
        for w in seg.words or []:
            text = w.word.strip()
            if not text:
                continue
            words.append({
                "text": text,
                "start": round(float(w.start), 3),
                "end": round(float(w.end), 3),
                "confidence": round(float(w.probability), 3),
            })
        if words:
            segments.append({
                "text": seg.text.strip(),
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "words": words,
            })
        if duration > 0:
            pct = min(100.0, seg.end / duration * 100.0)
            if pct - last_pct >= 1.0:
                last_pct = pct
                emit({"progress": round(pct, 1)})

    out = {"language": info.language, "durationSec": duration, "segments": segments}
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    os.replace(tmp, args.out)
    emit({"progress": 100.0, "seconds": round(time.time() - t0, 2)})


if __name__ == "__main__":
    main()
