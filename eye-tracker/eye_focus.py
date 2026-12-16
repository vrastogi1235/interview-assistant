"""Eye Focus engine for Interview Assistant: gaze-correction-cam (WangWilly) face tracking + full-resolution iris lock.

Streams the corrected camera feed to stdout as [4-byte big-endian length][JPEG] frames; Interview Assistant shows them
in its Eye Focus tab. Everything else (TF/MediaPipe logs, the engine's own logger) goes to stderr.
"""
import os
import struct
import sys
import time

# Keep stdout clean for frames: grab the binary pipe, then point sys.stdout at stderr.
_OUT = sys.stdout.buffer
sys.stdout = sys.stderr

# The default Windows backend (MSMF) opens some webcams but returns no frames; DirectShow is reliable.
os.environ["OPENCV_VIDEOIO_PRIORITY_MSMF"] = "0"

import cv2  # noqa: E402

from displayers.face_predictor import create_face_predictor  # noqa: E402
from eye_lock import EyeLock  # noqa: E402
from model_managers.gaze_corrector_v1 import GazeCorrector  # noqa: E402

CAMERA_ID = int(sys.argv[1]) if len(sys.argv) > 1 else 0
CAPTURE_SIZE = (1280, 720)  # more pixels on the eyes = a sharper result
PREVIEW_WIDTH = 640
FRAME_INTERVAL = 1 / 20  # preview fps cap
STRENGTH_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "strength.txt")  # 0-100, written by Interview Assistant


def read_strength(default: float) -> float:
    try:
        with open(STRENGTH_FILE) as f:
            return min(max(float(f.read().strip()), 0.0), 100.0) / 100
    except (OSError, ValueError):
        return default


def main() -> int:
    cap = cv2.VideoCapture(CAMERA_ID)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, CAPTURE_SIZE[0])
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, CAPTURE_SIZE[1])
    cap.set(cv2.CAP_PROP_FPS, 30)
    ok, _ = cap.read() if cap.isOpened() else (False, None)
    if not ok:
        print(f"No video from camera {CAMERA_ID} (is another app using it?)", file=sys.stderr)
        return 1

    lock = EyeLock(create_face_predictor("mediapipe"), GazeCorrector(config_path="./model_managers/gaze_corrector_v1_01.yaml"))
    lock.strength = read_strength(lock.strength)
    last_poll = 0.0
    start = time.monotonic()
    last = 0.0
    while True:
        ok, frame = cap.read()
        if not ok:
            print("Camera stopped sending frames", file=sys.stderr)
            return 1
        now = time.monotonic()
        if now - last_poll > 1.0:
            lock.strength, last_poll = read_strength(lock.strength), now
        out = lock.process(frame, now - start)
        if now - last < FRAME_INTERVAL:
            continue
        last = now
        h = int(out.shape[0] * PREVIEW_WIDTH / out.shape[1])
        small = cv2.resize(out, (PREVIEW_WIDTH, h), interpolation=cv2.INTER_AREA)
        _, jpg = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 82])
        try:
            _OUT.write(struct.pack(">I", len(jpg)) + jpg.tobytes())
            _OUT.flush()
        except (BrokenPipeError, OSError):
            return 0  # Interview Assistant closed the pipe


if __name__ == "__main__":
    sys.exit(main())
