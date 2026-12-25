"""Fixed-camera occlusion estimates, separate from detector confidence."""
import cv2
import numpy as np

if __package__:
    from .track_plate import _camera, _project
else:
    from track_plate import _camera, _project

JOINTS = ('hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist')
VISIBILITY = [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13]
CAPSULES = [(a + side, b + side, r) for a, b, r in (
    (0, 2, .060), (2, 4, .042), (6, 8, .043), (8, 10, .034)) for side in (0, 1)]


def _closest(point, start, end):
    delta = end - start
    u = np.dot(point-start, delta) / max(np.dot(delta, delta), 1e-10)
    return start + np.clip(u, 0, 1) * delta


def _blocks(ray, distance, start, end, radius, margin):
    # Camera at the origin. Find the closest point on the capsule axis
    # perpendicular to the joint ray, then verify that it is in front.
    a = start - np.dot(start, ray)*ray
    b = end - np.dot(end, ray)*ray
    delta = b-a
    length = np.dot(delta, delta)
    fraction = (np.clip(-np.dot(a, delta)/length, 0, 1) if length > 1e-10
                else float(np.dot(end-start, ray) < 0))
    axis = start + fraction*(end-start)
    depth = np.dot(axis, ray)
    return (radius < depth < distance-radius-margin and
            np.linalg.norm(axis-depth*ray) < radius)


def _plates(frame, eye):
    plate = frame.get('plate')
    if not isinstance(plate, dict) or plate.get('interpolated'):
        return []
    if plate.get('source') not in ('plate-circle', 'plate-rim', 'plate-pair', 'plate-template'):
        return []
    try:
        score = float(plate['score'])
        center = np.asarray(plate['center'], dtype=float)
        pixel = np.asarray(plate['pixel'], dtype=float)
        secondary = np.asarray(plate.get('secondaryPixel'), dtype=float)
    except (KeyError, TypeError, ValueError):
        return []
    if (not .60 <= score <= 1 or center.shape != (3,) or pixel.shape != (2,) or
            not np.isfinite(center).all() or not np.isfinite(pixel).all()):
        return []
    # The viewer basis places the shaft along x. Single detections locate
    # the camera-side plate; never infer a second blocker from one detection.
    near = .8 if eye[0] > center[0] else -.8
    paired = plate['source'] in ('plate-pair', 'plate-template') and secondary.shape == (2,) and np.isfinite(secondary).all()
    offsets = (near, -near) if paired else (near,)
    return [center-eye + [x, 0, 0] for x in offsets]


def _disc_blocks(ray, distance, center, margin):
    if abs(ray[0]) < .4:  # edge-on outlines are too thin to trust
        return False
    depth = center[0] / ray[0]
    return 0 < depth < distance-margin and np.linalg.norm(depth*ray-center) < .18


def _debounce(masks, times):
    for j in VISIBILITY:
        start = 0
        while start < len(masks):
            if masks[start] is None or not masks[start][j]:
                start += 1
                continue
            end = start + 1
            while (end < len(masks) and masks[end] is not None and masks[end][j] and
                   0 < times[end]-times[end-1] <= .15):
                end += 1
            if end-start < 3 or times[end-1]-times[start] < .045:
                for i in range(start, end):
                    masks[i][j] = False
            start = end
    return masks


def occlusion_flags(frames, obs, size):
    """Return 14 bools per frame, or None if camera or pose evidence is unknown.

    Observations use original pixels and twelve interleaved right/left joints
    as in track_plate. Toe slots are always false. Inputs are never modified.
    """
    masks = [None]*len(frames)
    if len(frames) < 3:
        return masks
    try:
        points = np.asarray([[l[k] for k in JOINTS for l in f['limbs']] for f in frames], dtype=float)
        obs = np.asarray(obs, dtype=float)
        w, h = size
        focal = np.hypot(w, h)
        if points.shape != (len(frames), 12, 3) or obs.shape != points.shape:
            return masks
        if not np.isfinite(focal) or min(w, h) <= 0:
            return masks
        K = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1]])
        camera = _camera(points, obs, K)
    except (KeyError, TypeError, ValueError, cv2.error, np.linalg.LinAlgError):
        return masks
    if camera is None:
        return masks
    eye, R = camera
    valid = points[np.isfinite(points).all(axis=(1, 2))]
    if not len(valid):
        return masks
    torso = np.linalg.norm(valid[:, 6:8].mean(1)-valid[:, :2].mean(1), axis=1)
    legs = np.linalg.norm(valid[:, :2]-valid[:, 2:4], axis=2)
    shins = np.linalg.norm(valid[:, 2:4]-valid[:, 4:6], axis=2)
    scale = (np.median(torso)+np.median(legs)+np.median(shins))/1.32
    if not .35 <= scale <= 2:
        return masks
    for i, (frame, p, evidence) in enumerate(zip(frames, points, obs)):
        good = np.isfinite(evidence).all(axis=1) & (evidence[:, 2] >= .5)
        if (not np.isfinite(p).all() or frame.get('visibility', True) is None or good[:8].sum() < 4):
            continue
        relative = p-eye
        depth = relative @ R[2]
        if min(depth) < .4:
            continue
        pixels = _project(p, eye, R, K)
        error = np.linalg.norm(pixels-evidence[:, :2], axis=1) * depth / focal
        if np.median(error[:8][good[:8]]) > .10*scale:
            continue
        distance = np.linalg.norm(relative, axis=1)
        hips, shoulders = relative[:2].mean(0), relative[6:8].mean(0)
        trunk_radius = np.clip(.34*np.linalg.norm(p[6]-p[7]), .085*scale, .135*scale)
        trunk_supported = good[[0, 1, 6, 7]].sum() >= 3
        capsules = [(a, b, r*scale) for a, b, r in CAPSULES if
                    np.isfinite(evidence[[a, b]]).all() and
                    min(evidence[a, 2], evidence[b, 2]) >= .35 and (good[a] or good[b])]
        plates = _plates(frame, eye)
        mask = [False]*14
        for j, ray in enumerate(relative/distance[:, None]):
            x, y = pixels[j]
            if not (0 <= x < w and 0 <= y < h) or (good[j] and error[j] > .10*scale):
                continue
            blocked = False
            for a, b, radius in capsules:
                if j in (a, b) or not _blocks(ray, distance[j], relative[a], relative[b], radius, .055*scale):
                    continue
                if good[j] and good[a] and good[b]:
                    xy = evidence[j, :2]
                    line = _closest(xy, evidence[a, :2], evidence[b, :2])
                    if np.linalg.norm(xy-line) > 1.3*radius*focal/min(depth[a], depth[b]):
                        continue
                blocked = True
                break
            if not blocked and trunk_supported and j not in (0, 1, 6, 7):
                blocked = _blocks(ray, distance[j], hips, shoulders, trunk_radius, .075*scale)
                if blocked and good[j] and good[[0, 1, 6, 7]].all():
                    xy = evidence[j, :2]
                    line = _closest(xy, evidence[:2, :2].mean(0), evidence[6:8, :2].mean(0))
                    blocked = np.linalg.norm(xy-line) <= 1.3*trunk_radius*focal/min(depth[[0, 1, 6, 7]])
            mask[VISIBILITY[j]] = bool(blocked or any(
                _disc_blocks(ray, distance[j], center, .09*scale) for center in plates))
        masks[i] = mask
    times = [f.get('time', i/30) for i, f in enumerate(frames)]
    return _debounce(masks, times)
