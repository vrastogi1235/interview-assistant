"""Eye Focus renderer: keeps the irises centred in the eyes (= looking at the lens), at full resolution.

Pipeline per frame: MediaPipe face landmarks (via the gaze-correction-cam predictor) -> smooth -> for each eye,
locally warp the iris disc to the middle of the eye opening -> feathered composite inside the eyelids only.
No neural patch is pasted back, so skin, lashes and sharpness stay exactly as the camera captured them.
"""
import math
import os

import cv2
import numpy as np

from displayers.face_predictor import EyeExtractionConfig, EyeLandmarks, FaceLandmarks

# MediaPipe face-mesh indices. "right" = subject's right eye (left side of the image).
EYES = {
    "right": dict(
        poly=[33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
        iris=468, iris_edge=[469, 470, 471, 472], corners=(33, 133), lid=(159, 145),
    ),
    "left": dict(
        poly=[263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
        iris=473, iris_edge=[474, 475, 476, 477], corners=(263, 362), lid=(386, 374),
    ),
}

# Six-point eye contours the repo's eye model was trained on (subject's left / right eye).
LEFT6 = [362, 385, 387, 263, 373, 380]
RIGHT6 = [33, 160, 158, 133, 153, 144]
SHARPEN_GAIN = 1.4   # how hard to restore detail lost by the warp (adaptive, see _lift)
LOCK_GAIN = 1.0      # extra iris-lock gain at 100% strength: the tracker under-reports fast eye moves
MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "face_landmarker.task")
MAX_LIFT_DEG = 20.0  # model angle at 100% strength: raises the lids / opens the eye towards the lens

MAX_SHIFT_X = 0.55  # max iris move, as a fraction of eye width (big enough to cancel reading sweeps)
MAX_SHIFT_Y = 0.26
DEADZONE = 0.008    # ignore sub-1%-of-eye-width differences so a still eye stays perfectly still
BLINK_CLOSED, BLINK_OPEN = 0.12, 0.20  # opening/width ratios between which the effect fades out


def _smoothstep(a: float, b: float, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


class OneEuro:
    """Speed-adaptive low-pass: heavy smoothing when still (no jitter), light when moving (no lag)."""

    def __init__(self, min_cutoff: float, beta: float, d_cutoff: float = 1.0):
        self.min_cutoff, self.beta, self.d_cutoff = min_cutoff, beta, d_cutoff
        self.x = self.dx = self.t = None

    @staticmethod
    def _alpha(cutoff, dt):
        tau = 1.0 / (2 * math.pi * cutoff)
        return 1.0 / (1.0 + tau / dt)

    def __call__(self, x: np.ndarray, t: float) -> np.ndarray:
        if self.x is None:
            self.x, self.dx, self.t = x.copy(), np.zeros_like(x), t
            return x
        dt = max(t - self.t, 1e-3)
        dx = (x - self.x) / dt
        self.dx = self.dx + self._alpha(self.d_cutoff, dt) * (dx - self.dx)
        speed = float(np.linalg.norm(self.dx))
        a = self._alpha(self.min_cutoff + self.beta * speed, dt)
        self.x = self.x + a * (x - self.x)
        self.t = t
        return self.x


class EyeLock:
    def __init__(self, predictor, gaze_corrector=None):
        self.pred = predictor
        self.gc = gaze_corrector  # the repo's neural eye model (optional)
        self.strength = 0.7       # 0..1, set live from the UI slider
        self._lm = None
        self.reset()

    def reset(self):
        # Eye contour/target: smooth hard (no jitter). The shift itself follows quickly so real saccades are hidden.
        self.f_shape = OneEuro(min_cutoff=1.2, beta=0.015)
        self.f_shift = {k: OneEuro(min_cutoff=8.0, beta=1.5) for k in EYES}  # fast: a saccade must not peek through
        self.radius = {}

    def _landmarker(self):
        """Own per-frame (IMAGE mode) landmarker: video mode smooths over time, which lags and hides fast eye moves."""
        if self._lm is None:
            mp = self.pred._mp
            opts = mp.tasks.vision.FaceLandmarkerOptions(
                base_options=mp.tasks.BaseOptions(model_asset_path=MODEL_PATH),
                running_mode=mp.tasks.vision.RunningMode.IMAGE, num_faces=1)
            self._lm = mp.tasks.vision.FaceLandmarker.create_from_options(opts)
        return self._lm

    def _landmarks(self, frame, t):
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        img = self.pred._mp.Image(image_format=self.pred._mp.ImageFormat.SRGB, data=rgb)
        res = self._landmarker().detect(img)
        if not res.face_landmarks:
            return None
        h, w = frame.shape[:2]
        return np.array([[p.x * w, p.y * h] for p in res.face_landmarks[0]], np.float32)

    def process(self, frame: np.ndarray, t: float) -> np.ndarray:
        pts = self._landmarks(frame, t)
        if pts is None or len(pts) < 478:
            self.reset()
            return frame
        shape = self.f_shape(pts, t)
        out = frame.copy()
        for name, cfg in EYES.items():
            self._lock_eye(out, frame, pts, shape, name, cfg, t)
        if self.gc is not None and self.strength > 0.02:
            self._lift(out, shape)
        return out

    def _lift(self, out, shape):
        """Neural lid/eye redirection from the repo's model, added as a *delta* onto the full-resolution pixels
        (so detail stays sharp) and faded out towards the patch edge (so no seam)."""
        def lm(idx):
            p = [(int(shape[i][0]), int(shape[i][1])) for i in idx]
            return EyeLandmarks(points=p, center=(sum(x for x, _ in p) / 6, sum(y for _, y in p) / 6))
        fd = self.pred._extract_eye_data(out, FaceLandmarks(left_eye=lm(LEFT6), right_eye=lm(RIGHT6)), EyeExtractionConfig())
        angle = [int(round(MAX_LIFT_DEG * self.strength)), 0]
        for eye, side in ((fd.left_eye, "L"), (fd.right_eye, "R")):
            if eye is None:
                continue
            t, l = eye.top_left
            h0, w0 = eye.original_size
            if t < 0 or l < 0 or t + h0 > out.shape[0] or l + w0 > out.shape[1]:
                continue
            flow, lcm = self.gc.model.infer_eye_flow(side, eye.image, eye.anchor_map, angle)
            region = out[t:t + h0, l:l + w0].astype(np.float32) / 255
            # Apply the model's warp field to the ORIGINAL full-resolution pixels (not its 48x64 output): sharp result.
            fx = cv2.resize(flow[..., 0], (w0, h0), interpolation=cv2.INTER_CUBIC)
            fy = cv2.resize(flow[..., 1], (w0, h0), interpolation=cv2.INTER_CUBIC)
            gx, gy = np.meshgrid(np.linspace(-1, 1, w0, dtype=np.float32), np.linspace(-1, 1, h0, dtype=np.float32))
            sx = ((gx + fx) + 1) * 0.5 * (w0 - 1)
            sy = ((gy + fy) + 1) * 0.5 * (h0 - 1)
            warped = cv2.remap(region, sx.astype(np.float32), sy.astype(np.float32), cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)
            w_img = cv2.resize(lcm[..., 0], (w0, h0), interpolation=cv2.INTER_CUBIC)[..., None]
            w_white = cv2.resize(lcm[..., 1], (w0, h0), interpolation=cv2.INTER_CUBIC)[..., None]
            warped = warped * w_img + w_white  # the model's light correction (blend towards white)
            warped = self._restore_detail(region, warped, h0, w0)
            mask = np.zeros((h0, w0), np.float32)
            cv2.ellipse(mask, (w0 // 2, h0 // 2), (int(w0 * 0.40), int(h0 * 0.40)), 0, 0, 360, 1.0, -1)
            mask = cv2.GaussianBlur(mask, (0, 0), max(1.5, w0 * 0.06))
            win = np.outer(np.sin(np.linspace(0, np.pi, h0)), np.sin(np.linspace(0, np.pi, w0))) ** 0.6
            mask = (mask * win)[..., None].astype(np.float32)
            out[t:t + h0, l:l + w0] = (np.clip(region * (1 - mask) + warped * mask, 0, 1) * 255).astype(np.uint8)

    @staticmethod
    def _restore_detail(region, warped, h0, w0):
        """Unsharp-mask the warped eye by exactly as much as it lost detail vs. the original (Laplacian energy)."""
        core = np.zeros((h0, w0), np.uint8)
        cv2.ellipse(core, (w0 // 2, h0 // 2), (int(w0 * 0.32), int(h0 * 0.32)), 0, 0, 360, 1, -1)
        core = core.astype(bool)
        if core.sum() < 20:
            return warped
        lap = lambda im: float(cv2.Laplacian(cv2.cvtColor(im.astype(np.float32), cv2.COLOR_BGR2GRAY), cv2.CV_32F)[core].var())
        ratio = math.sqrt(max(lap(region), 1e-9) / max(lap(warped), 1e-9))
        amount = float(np.clip(SHARPEN_GAIN * (ratio - 1.0), 0.0, 3.0))
        return warped + amount * (warped - cv2.GaussianBlur(warped, (0, 0), 1.2))

    def _lock_eye(self, out, src, raw, shape, name, cfg, t):
        poly = shape[cfg["poly"]]
        c0, c1 = shape[cfg["corners"][0]], shape[cfg["corners"][1]]
        width = float(np.linalg.norm(c1 - c0))
        if width < 20:
            return
        opening = float(np.linalg.norm(shape[cfg["lid"][0]] - shape[cfg["lid"][1]])) / width
        strength = float(_smoothstep(BLINK_CLOSED, BLINK_OPEN, opening))
        if strength <= 0:
            return

        iris = raw[cfg["iris"]]  # raw (unsmoothed) so the warp lifts the iris that is really in this frame
        r = float(np.mean(np.linalg.norm(raw[cfg["iris_edge"]] - iris, axis=1)))
        r = float(np.clip(r, 0.14 * width, 0.30 * width))
        self.radius[name] = r = 0.8 * self.radius.get(name, r) + 0.2 * r

        # Target = centre of the eye opening (iris looking straight into the lens).
        target = np.array([(c0[0] + c1[0]) / 2, (shape[cfg["lid"][0]][1] + shape[cfg["lid"][1]][1]) / 2], np.float32)
        shift = (target - iris) * (1.0 + LOCK_GAIN * self.strength)
        shift = np.array([np.clip(shift[0], -MAX_SHIFT_X * width, MAX_SHIFT_X * width),
                          np.clip(shift[1], -MAX_SHIFT_Y * width, MAX_SHIFT_Y * width)], np.float32)
        shift = self.f_shift[name](shift, t)
        if float(np.linalg.norm(shift)) / width < DEADZONE:
            return
        shift = shift * strength
        dest = iris + shift  # where the iris ends up

        # ROI around the eye.
        x0, y0 = poly.min(0) - 0.35 * width
        x1, y1 = poly.max(0) + 0.35 * width
        H, W = src.shape[:2]
        x0, y0 = max(int(x0), 0), max(int(y0), 0)
        x1, y1 = min(int(x1), W), min(int(y1), H)
        if x1 - x0 < 8 or y1 - y0 < 8:
            return
        roi = src[y0:y1, x0:x1]

        # Inverse map: output(p) = input(p - shift * w(p)); w = 1 on the destination iris, 0 away from it.
        ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        dist = np.hypot(xs - dest[0], ys - dest[1])
        w = 1.0 - _smoothstep(r * 1.45, r * 2.8, dist)
        map_x = (xs - x0 - shift[0] * w).astype(np.float32)
        map_y = (ys - y0 - shift[1] * w).astype(np.float32)
        warped = cv2.remap(roi, map_x, map_y, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)

        # Only touch pixels inside the eyelids; feather the edge so there is no visible seam.
        mask = np.zeros(roi.shape[:2], np.float32)
        cv2.fillPoly(mask, [np.round(poly - [x0, y0]).astype(np.int32)], 1.0)
        mask = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=max(1, int(width * 0.02)))
        k = max(1, int(width * 0.04)) * 2 + 1
        mask = cv2.GaussianBlur(mask, (k, k), 0)[..., None]
        out[y0:y1, x0:x1] = (roi * (1 - mask) + warped * mask).astype(np.uint8)
