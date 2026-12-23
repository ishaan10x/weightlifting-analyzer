"""Export local, frame-aligned MediaPipe estimates for the desktop viewer."""
import argparse
import json
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from scipy.ndimage import gaussian_filter1d

DATA = Path(__file__).resolve().parents[1] / "data"
# Right, left in each pair. The frame basis uses the athlete's left as +X.
NAMES = ("hip", "knee", "ankle", "toe", "shoulder", "elbow", "wrist")
IDS = [24, 23, 26, 25, 28, 27, 32, 31, 12, 11, 14, 13, 16, 15]


def stabilize(raw, fps):
    """Keep segment lengths constant and anchor translation at the feet."""
    points = np.array(raw, dtype=float)
    n = len(points)
    valid = np.isfinite(points).all(axis=(1, 2, 3))
    if valid.sum() < 3:
        raise ValueError("Too few detected poses")
    for column in points.reshape(n, -1).T:
        column[:] = np.interp(np.arange(n), np.flatnonzero(valid), column[valid])
    points = gaussian_filter1d(points, fps * 0.04, axis=0, mode="nearest")
    points *= [1, -1, -1]
    across = np.median(points[:, 4, 1] - points[:, 4, 0], axis=0)
    across[1] = 0
    if np.linalg.norm(across) < 0.05:
        raise ValueError("Could not estimate facing direction")
    across /= np.linalg.norm(across)
    up = np.array([0, 1, 0])
    points = points @ np.stack([across, up, np.cross(across, up)]).T

    def fixed(delta):
        lengths = np.linalg.norm(delta, axis=-1, keepdims=True)
        if lengths.min() < 1e-6:
            raise ValueError("Degenerate bone")
        return delta * (np.median(lengths) / lengths)

    out = np.zeros_like(points)
    out[:, 0] = points[:, 0].mean(axis=1, keepdims=True)
    out[:, 4] = out[:, 0] + fixed((points[:, 4] - points[:, 0]).mean(axis=1, keepdims=True))
    for pair in (0, 4):
        width = fixed(points[:, pair, 1] - points[:, pair, 0])
        out[:, pair, 0] -= width / 2
        out[:, pair, 1] += width / 2
    for joint in (1, 2, 3, 5, 6):
        out[:, joint] = out[:, joint-1] + fixed(points[:, joint] - points[:, joint-1])
    # Monocular estimates cannot locate the athlete on a calibrated platform.
    anchor = out[:, 2].mean(axis=1)
    anchor[:, 1] = out[:, 2, :, 1].min(axis=1) - 0.094
    return out - anchor[:, None, None], valid


def export(video):
    name = video.stem
    if not name.isascii() or not name.replace("-", "").replace("_", "").isalnum():
        raise ValueError("Use letters, digits, underscores or hyphens for the clip name")
    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not cap.isOpened() or fps <= 0:
        raise ValueError(f"Unreadable clip: {video}")
    first, last = 0, int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) - 1
    metadata = DATA / "process" / f"{name}_metadata.json"
    if metadata.exists():
        rep = json.loads(metadata.read_text())["reps"][0]
        first = max(0, rep["start_frame"] - round(fps * .35))
        last = min(last, rep["end_frame"] + round(fps * .15))
    dest = DATA / "viewer" / name
    dest.mkdir(parents=True, exist_ok=True)
    raw, frames = [], []
    try:
        with mp.solutions.pose.Pose(model_complexity=2, smooth_landmarks=False) as pose:
            for i in range(last + 1):
                ok, image = cap.read()
                if not ok:
                    raise ValueError(f"Could not read frame {i}")
                if i < first:
                    continue
                result = pose.process(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
                frame = {"index": i, "time": cap.get(cv2.CAP_PROP_POS_MSEC) / 1000}
                if result.pose_world_landmarks:
                    lm = result.pose_world_landmarks.landmark
                    raw.append(np.array([[lm[k].x, lm[k].y, lm[k].z] for k in IDS]).reshape(-1, 2, 3))
                    frame["visibility"] = np.round([lm[k].visibility for k in IDS], 3).tolist()
                else:
                    raw.append(np.full((len(NAMES), 2, 3), np.nan))
                    frame["visibility"] = None
                frames.append(frame)
                scale = min(1, 640 / image.shape[1])
                small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                if not cv2.imwrite(str(dest / f"{i}.jpg"), small, [cv2.IMWRITE_JPEG_QUALITY, 84]):
                    raise OSError("Failed to write frame")
    finally:
        cap.release()

    poses, valid = stabilize(raw, fps)
    if not np.all(np.diff([f["time"] for f in frames]) > 0):
        for frame in frames:
            frame["time"] = frame["index"] / fps
    for frame, points in zip(frames, poses):
        frame["limbs"] = [dict(zip(NAMES, side)) for side in points.round(5).transpose(1, 0, 2).tolist()]
    motion = {"version": 1, "fps": fps, "frames": frames}
    temp = dest / "motion.tmp"
    temp.write_text(json.dumps(motion, allow_nan=False))
    temp.replace(dest / "motion.json")
    print(f"{name}: {len(frames)} frames, {sum(~valid)} missing poses", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("clips", type=Path, nargs="*")
    args = parser.parse_args()
    for path in args.clips or sorted((DATA / "input").glob("*.mp4")):
        export(path)
