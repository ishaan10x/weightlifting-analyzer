"""Track a visible bumper plate using a fixed camera and 2D joint observations.
All coordinates use the viewer basis in metres. No model packages required.
"""
import cv2
import numpy as np


def _camera(points, evidence, K):
    valid = evidence[:, :, 2] > 0.55
    valid[:, 8:] = False  # Fit to the body independently of the arms.
    if valid.sum() < 24:
        return
    xyz = points[valid]
    uv = evidence[valid][:, :2].copy()
    for _ in range(3):
        ok, rot, trans = cv2.solvePnP(xyz, uv, K, None, flags=cv2.SOLVEPNP_SQPNP)
        if not ok:
            return
        R = cv2.Rodrigues(rot)[0]
        p = (xyz @ R.T + trans.ravel()) @ K.T
        if p[:, 2].min() <= 0:
            return
        err = np.linalg.norm(p[:, :2] / p[:, 2:] - uv, axis=1)
        keep = err <= max(3, np.percentile(err, 85))
        xyz, uv = xyz[keep], uv[keep]
    eye = (-R.T @ trans).ravel()
    if np.median(err) > 0.15 * K[0, 0] / trans[2, 0]:
        return
    return eye, R


def _circle(gray, prediction, radius):
    # Vote only in the local region suggested by both wrists. Count radial
    # edges around the circumference so a background line can't win by itself.
    h, w = gray.shape
    x, y = prediction
    pad = int(2.6 * radius)
    l, t = max(0, int(x) - pad), max(0, int(y) - pad)
    crop = gray[t:min(h, int(y) + pad), l:min(w, int(x) + pad)]
    if crop.size == 0 or min(crop.shape) < 2 * radius:
        return
    blur = cv2.GaussianBlur(crop, (5, 5), 1.2)
    candidates = cv2.HoughCircles(
        blur, cv2.HOUGH_GRADIENT, 1, max(5, radius * 0.35),
        param1=85, param2=max(11, radius * 0.43),
        minRadius=round(radius * 0.77), maxRadius=round(radius * 1.18))
    if candidates is None:
        return
    circles = candidates[0]
    dist = np.linalg.norm(circles[:, :2] + [l, t] - prediction, axis=1) / radius
    a = np.arange(64) * (2 * np.pi / 64)
    unit = np.stack([np.cos(a), np.sin(a)], axis=-1)
    offsets = unit[None] * circles[:, 2:, None]
    coords = circles[:, None, :2] + offsets

    def sample(delta):
        xy = (coords + delta * unit).astype('float32')
        return cv2.remap(blur, xy, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(float)

    contrast = np.abs(sample(-2.8) - sample(2.8))
    support = np.minimum(contrast / 32, 1).mean(1)
    score = support - 0.21 * dist - 0.6 * abs(circles[:, 2] / radius - 1)
    i = score.argmax()
    if score[i] > 0.43 and support[i] > 0.56 and dist[i] < 1.1:
        return circles[i, :2] + [l, t], score[i]


def track_plate(folder, frames, obs, size):
    """Return per-frame measured image centers and approximate bar centers.
    obs is in input pixels, right then left hip/knee/ankle/shoulder/elbow/wrist.
    """
    pts = np.array([[limb[k] for k in ('hip','knee','ankle','shoulder','elbow','wrist')
                     for limb in f['limbs']] for f in frames], dtype=float)
    w, h = size
    focal = np.hypot(w, h)
    K = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1]])
    obs = np.asarray(obs, dtype=float)
    camera = _camera(pts, obs, K)
    results = [None] * len(frames)
    if camera is None:
        return results
    eye, R = camera
    inv = R.T @ np.linalg.inv(K)
    # The circular detector requires a sufficiently round plate face. Keep
    # the underlying pose available when the rim is edge-on or hidden.
    if abs(eye[0]) < 1.2:
        return results
    offset = np.sign(eye[0]) * 0.80
    for i, f in enumerate(frames):
        wrists = obs[i, -2:]
        if max(wrists[:, 2]) < 0.20:
            continue
        center = pts[i, -2:].mean(axis=0)
        # Depth along the shaft is weakly observed. Regularize only this
        # component toward the trunk, especially when the wrists overlap.
        trunk_x = pts[i, [0, 1, 6, 7], 0].mean()
        center[0] += abs(R[2, 0]) * 0.75 * (trunk_x - center[0])
        uv = wrists[:, :2].mean(axis=0)
        ray = inv @ np.r_[uv, 1]
        if abs(ray[0]) < 0.52:
            continue
        target = eye + ray * ((center[0] - eye[0]) / ray[0])
        target[0] += offset
        projected = K @ R @ (target - eye)
        if projected[2] < 0.5:
            continue
        img = cv2.imread(str(folder / f"{f['index']}.jpg"), cv2.IMREAD_GRAYSCALE)
        if img is None:
            continue
        scale = img.shape[1] / w
        radius = scale * focal * 0.225 / projected[2]
        if not 10 <= radius <= min(img.shape) / 3:
            continue
        match = _circle(img, projected[:2] * scale / projected[2], radius)
        if match is None:
            continue
        xy, score = match
        ray = inv @ np.r_[xy / scale, 1]
        if abs(ray[0]) < 0.45:
            continue
        bar = eye + ray * ((center[0] + offset - eye[0]) / ray[0])
        bar[0] -= offset
        if np.linalg.norm(bar - center) > 0.65:
            continue
        results[i] = dict(pixel=xy.round(2).tolist(), center=bar.round(5).tolist(), score=round(float(score), 3))
    return _consistent(results)


def _consistent(results):
    # Reject isolated circles and local jumps inconsistent with either side.
    accepted = [None] * len(results)
    for i, match in enumerate(results):
        if not match:
            continue
        neighbors = [other for other in results[max(i-3, 0):i+4] if other]
        if len(neighbors) < 3:
            continue
        centers = np.array([a['center'] for a in neighbors])
        if np.linalg.norm(np.median(centers, axis=0) - match['center']) < 0.19:
            accepted[i] = match
    if sum(bool(a) for a in accepted) < max(6, len(results) * 0.2):
        return [None] * len(results)
    # Only bridge brief gaps with support at both ends. Preserve provenance.
    previous = None
    for i, match in enumerate(accepted):
        if match is None:
            continue
        if previous is not None and 1 < i - previous <= 4:
            start = accepted[previous]
            if np.linalg.norm(np.subtract(start['center'], match['center'])) < 0.19 * (i - previous):
                for j in range(previous + 1, i):
                    t = (j - previous) / (i - previous)
                    mixed = {k: ((1-t)*np.array(start[k]) + t*np.array(match[k])).round(5).tolist()
                             for k in ('center', 'pixel')}
                    accepted[j] = dict(**mixed, score=0, interpolated=True)
        previous = i
    return accepted
