"""Track a visible bumper plate using a fixed camera and 2D joint observations.
All coordinates use the viewer basis in metres. No model packages required.
"""
from itertools import product

import cv2
import numpy as np


def _camera(points, evidence, K):
    valid = (evidence[:, :, 2] > 0.55) & np.isfinite(evidence).all(axis=2)
    valid &= np.isfinite(points).all(axis=2)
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
        if len(xyz) < 6:
            return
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


def _project(points, eye, R, K):
    q = (np.asarray(points) - eye) @ R.T @ K.T
    return q[..., :2] / q[..., 2:]


def _rim_outline(center, eye, R, K, thickness, plate_scale, basis):
    """Project the silhouette of a bumper plate as a short solid cylinder."""
    angles = np.arange(48) * (2 * np.pi / 48)
    ring = np.stack([np.zeros_like(angles), .225*np.cos(angles),
                     .225*np.sin(angles)], axis=1)
    offsets = np.array([[-thickness/2, 0, 0], [thickness/2, 0, 0]])
    points = center + ((ring[None] + offsets[:, None]) * plate_scale) @ basis.T
    outline = _project(points.reshape(-1, 3), eye, R, K)
    hull = cv2.convexHull(outline.astype(np.float32)).reshape(-1, 2)
    # Sample the closed outline in equal arc-length steps, retaining normals.
    ends = np.roll(hull, -1, axis=0)
    edges = ends - hull
    lengths = np.linalg.norm(edges, axis=1)
    keep = lengths > 1e-3
    hull, edges, lengths = hull[keep], edges[keep], lengths[keep]
    cumulative = np.r_[0, lengths.cumsum()]
    along = np.linspace(0, cumulative[-1], 80, endpoint=False)
    i = np.searchsorted(cumulative[1:], along, side='right')
    points = hull[i] + edges[i] * ((along-cumulative[i]) / lengths[i])[:, None]
    tangents = edges[i] / lengths[i, None]
    normals = tangents[:, [1, 0]] * [1, -1]
    return points, normals


def _rim(gray, center, eye, R, K, radius, basis):
    """Find image evidence for the rim, including when its face is edge-on.

    Score the contrast across the entire projected silhouette. In particular,
    the short ends must have edge support as well as the two long edges;
    a line in the background or a thin bar shaft is insufficient.
    """
    h, w = gray.shape
    prediction = _project(center, eye, R, K)
    pad = int(radius * 3)
    l, t = max(0, int(prediction[0])-pad), max(0, int(prediction[1])-pad)
    right, bottom = min(w, int(prediction[0])+pad), min(h, int(prediction[1])+pad)
    if right <= l or bottom <= t:
        return []
    crop = gray[t:bottom, l:right]
    if crop.size == 0 or min(crop.shape) < radius:
        return []
    blur = cv2.GaussianBlur(crop, (3, 3), .8)
    grid = np.arange(-1.2*radius, 1.2*radius+1, max(1., .09*radius))
    shifts = np.stack(np.meshgrid(grid, grid), axis=-1).reshape(-1, 2)
    shifts = shifts[np.linalg.norm(shifts, axis=1) < 1.35*radius]
    penalty = .14 * np.linalg.norm(shifts, axis=1) / radius
    candidates = []
    delta = np.clip(.085*radius, 1.7, 3.5)
    # Plates vary in thickness and several plates can be mounted together.
    for plate_scale, thickness in product((1., .82, 1.17), (.055, .095, .155, .23)):
        outline, normals = _rim_outline(center, eye, R, K, thickness, plate_scale, basis)
        coords = outline[None] + shifts[:, None] - [l, t]
        valid = (coords[..., 0] > delta) & (coords[..., 0] < crop.shape[1]-1-delta)
        valid &= (coords[..., 1] > delta) & (coords[..., 1] < crop.shape[0]-1-delta)

        def sample(sign):
            xy = (coords + sign*delta*normals).astype(np.float32)
            return cv2.remap(blur, xy, None, cv2.INTER_LINEAR,
                             borderMode=cv2.BORDER_REPLICATE).astype(np.float32)

        diff = sample(1) - sample(-1)
        contrast = np.minimum(np.abs(diff) / 35, 1) * valid
        support = contrast.mean(1)
        # Each major normal direction must contribute, even if the end of
        # an edge-on disc accounts for only a small fraction of the outline.
        sectors = [normals[:, axis] * sign > .6 for axis in (0, 1) for sign in (-1, 1)]
        if not all(mask.any() for mask in sectors):
            continue
        balanced = np.stack([contrast[:, mask].mean(1) for mask in sectors]).min(0)
        coherence = np.abs((np.sign(diff)*contrast).mean(1)) / support.clip(1e-6)
        score = .72*support + .28*balanced - penalty - .12*abs(plate_scale-1)
        good = np.flatnonzero((support > .59) & (balanced > .37) &
                              (score > .49) & (coherence > .36))
        for i in good[np.argsort(score[good])[-6:]]:
            candidates.append((prediction + shifts[i], float(score[i])))
    # Keep several distinct hypotheses for matching opposite ends of the bar.
    matches = []
    for xy, score in sorted(candidates, key=lambda candidate: -candidate[1]):
        if all(np.linalg.norm(xy - previous[0]) > .23*radius for previous in matches):
            matches.append((xy, score))
        if len(matches) == 4:
            break
    return matches


def _pair_bar(first, second, offsets, center, eye, R, K):
    """Fit one midpoint to two measured rays and a plausible plate spacing.

    Sleeve loading and body-derived camera scale both vary. Let the
    half-spacing change slightly, anchoring the unobserved depth to the
    athlete instead of forcing a fixed spacing at an implausible depth.
    """
    inv = R.T @ np.linalg.inv(K)
    matrices, targets = [], []
    directions = offsets / .80
    for xy, direction in zip((first, second), directions):
        ray = inv @ np.r_[xy, 1]
        ray /= np.linalg.norm(ray)
        orthogonal = np.eye(3) - np.outer(ray, ray)
        matrices.append(np.column_stack([orthogonal, orthogonal @ direction]))
        targets.append(orthogonal @ eye)
    depth = .45 * R[2:3]
    matrices.extend([np.column_stack([depth, [0]]), [[0, 0, 0, .25]]])
    targets.extend([depth @ center, [.25*.80]])
    fit = np.linalg.lstsq(np.concatenate(matrices), np.concatenate(targets), rcond=None)[0]
    bar, half_spacing = fit[:3], fit[3]
    displacement = R @ (bar - center)
    if not .58 <= half_spacing <= 1.08:
        return
    if np.linalg.norm(displacement[:2]) > .50 or abs(displacement[2]) > .40:
        return
    expected = _project(bar + half_spacing*directions, eye, R, K)
    error = np.linalg.norm(expected - np.stack([first, second]), axis=1).max()
    return bar, error


def _shaft_basis(center, wrists, eye, R, K, radius):
    """Small apparent shaft-angle corrections from two confident wrists.

    A pre-estimated body orientation can differ slightly from the bar.
    In well-separated views, the line through both wrist observations
    constrains the shaft's screen direction, while the rims measure its position.
    """
    basis = np.eye(3)
    if not np.isfinite(wrists).all() or wrists[:, 2].min() < .5:
        return basis
    observed = wrists[1, :2] - wrists[0, :2]
    ends = _project(center + [[-.8, 0, 0], [.8, 0, 0]], eye, R, K)
    projected = ends[1] - ends[0]
    if min(np.linalg.norm(projected), np.linalg.norm(observed)) < 2*radius:
        return basis
    a, b = projected / np.linalg.norm(projected), observed / np.linalg.norm(observed)
    angle = np.arctan2(a[0]*b[1] - a[1]*b[0], np.dot(a, b))
    if abs(angle) > .35:
        return basis
    c, s = np.cos(angle), np.sin(angle)
    return R.T @ np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]]) @ R


def _single_bar(xy, offset, center, eye, R, K):
    ray = R.T @ np.linalg.solve(K, np.r_[xy, 1])
    if abs(ray[0]) / np.linalg.norm(ray) < .52:
        return
    bar = eye + ray * ((center[0] + offset[0] - eye[0]) / ray[0]) - offset
    if np.linalg.norm(bar - center) <= .65:
        return bar


def _observation(xy, bar, score, source, secondary=None):
    match = dict(pixel=xy.round(2).tolist(), center=bar.round(5).tolist(),
                 score=round(float(score), 3), source=source)
    if secondary is not None:
        match['secondaryPixel'] = secondary.round(2).tolist()
    return match


def track_plate(folder, frames, obs, size):
    """Return measured image centers and approximate bar centers.

    obs is in input pixels, right then left hip/knee/ankle/shoulder/elbow/wrist.
    Both image centers, if available, use the resized preview coordinates.
    """
    pts = np.array([[limb[k] for k in ('hip','knee','ankle','shoulder','elbow','wrist')
                     for limb in f['limbs']] for f in frames], dtype=float)
    w, h = size
    focal = np.hypot(w, h)
    K = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1]])
    obs = np.asarray(obs, dtype=float)
    results = [None] * len(frames)
    if not len(frames):
        return results
    camera = _camera(pts, obs, K)
    if camera is None:
        return results
    eye, R = camera
    inv = R.T @ np.linalg.inv(K)
    for i, f in enumerate(frames):
        wrists = obs[i, -2:]
        valid = np.isfinite(wrists).all(axis=1) & (wrists[:, 2] >= .2)
        if not valid.any() or not np.isfinite(pts[i]).all():
            continue
        center = pts[i, -2:].mean(axis=0)
        # Across the shaft is the least constrained component from a side
        # camera. Regularize it toward the athlete's trunk.
        trunk_x = pts[i, [0, 1, 6, 7], 0].mean()
        center[0] += abs(R[2, 0]) * .75 * (trunk_x - center[0])
        # Use joint observations only to seed the search, not as measurements
        # of the bar. Translate the pixel discrepancy into the camera plane.
        predicted_wrists = _project(pts[i, -2:][valid], eye, R, K)
        delta = (wrists[valid, :2] - predicted_wrists).mean(axis=0)
        depth = R[2] @ (center - eye)
        if depth < .5:
            continue
        target = center + inv[:, :2] @ delta * depth
        side = 1. if eye[0] > center[0] else -1.
        offsets = (side*.80, -side*.80)
        ends = target + np.array([[o, 0, 0] for o in offsets])
        img = cv2.imread(str(folder / f"{f['index']}.jpg"), cv2.IMREAD_GRAYSCALE)
        if img is None:
            continue
        scale = img.shape[1] / w
        preview_K = K.copy()
        preview_K[:2] *= scale
        depths = (ends - eye) @ R[2]
        if depths.min() < .5:
            continue
        radii = scale * focal * .225 / depths
        if not 10 <= radii[0] <= min(img.shape) / 3:
            continue
        angle = abs((ends[0]-eye)[0]) / np.linalg.norm(ends[0]-eye)
        projected = _project(ends, eye, R, preview_K)
        # Retain the established circular detector for a nearly round face.
        if angle > .82:
            ray = inv @ np.r_[wrists[valid, :2].mean(axis=0), 1]
            if abs(ray[0]) > .52 and valid.all():
                target = eye + ray * ((center[0] - eye[0]) / ray[0])
                ends[0] = target + [offsets[0], 0, 0]
                d = R[2] @ (ends[0] - eye)
                if d > .5:
                    projected[0] = _project(ends[0], eye, R, preview_K)
                    radii[0] = scale * focal * .225 / d
            match = _circle(img, projected[0], radii[0])
            if match is not None:
                xy, score = match
                bar = _single_bar(xy, np.array([offsets[0], 0, 0]), center, eye, R, preview_K)
                if bar is not None:
                    results[i] = _observation(xy, bar, score, 'plate-circle')
                    continue
        basis = np.eye(3)
        if angle <= .82:
            basis = _shaft_basis(target, wrists, eye, R, K, radii[0]/scale)
            ends = target + np.array(offsets)[:, None] * basis[:, 0]
            projected = _project(ends, eye, R, preview_K)
        separation = np.linalg.norm(projected[0] - projected[1])
        # Overlapping plates cannot provide independent evidence. For
        # clearly separated ends, seek two silhouettes with one shared
        # spatial bar midpoint, including in front and rear views.
        first = _rim(img, ends[0], eye, R, preview_K, radii[0], basis)
        if not first:
            continue
        pairs = []
        if valid.all() and separation > 2.2*max(radii) and 10 <= radii[1] <= min(img.shape)/3:
            second = _rim(img, ends[1], eye, R, preview_K, radii[1], basis)
            for xy, score in first:
                for xy2, score2 in second:
                    fit = _pair_bar(xy, xy2, np.array(offsets)[:, None] * basis[:, 0],
                                    center, eye, R, preview_K)
                    if fit is None:
                        continue
                    bar, error = fit
                    if error < .29*min(radii):
                        quality = min(score, score2) - .3*error/min(radii)
                        if quality > .43:
                            pairs.append((quality, xy, xy2, bar))
        if pairs:
            score, xy, xy2, bar = max(pairs, key=lambda pair: pair[0])
            results[i] = _observation(xy, bar, score, 'plate-pair', xy2)
        elif angle > .59:
            xy, score = first[0]
            bar = _single_bar(xy, offsets[0]*basis[:, 0], center, eye, R, preview_K)
            if bar is not None and score > .57:
                results[i] = _observation(xy, bar, score, 'plate-rim')
    return recover_pairs(folder, frames, pts, _consistent(results), eye, R, K, w)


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
                    if 'secondaryPixel' in start and 'secondaryPixel' in match:
                        mixed['secondaryPixel'] = ((1-t)*np.array(start['secondaryPixel']) +
                                                   t*np.array(match['secondaryPixel'])).round(5).tolist()
                    accepted[j] = dict(**mixed, score=0, interpolated=True)
        previous = i
    return accepted


def recover_pairs(folder, frames, points, results, eye, rotation, k, width):
    """Reacquire two visible plates between validated detections.

    A fast pull can blur the rims without hiding the plate faces. Search
    the current pixels using both bounding frames as appearance references.
    Never extrapolate into an unobserved release or a missing end of a take.
    """
    def image(i):
        return cv2.imread(str(folder / f"{frames[i]['index']}.jpg"), cv2.IMREAD_COLOR)

    def match(img, template, center, radius):
        h, w = img.shape[:2]
        x, y = np.rint(center).astype(int)
        dx, dy = template.shape[1]//2, template.shape[0]//2
        reach = round(1.65*radius)
        l, t = max(0, x-reach-dx), max(0, y-reach-dy)
        crop = img[t:min(y+reach+dy+1, h), l:min(x+reach+dx+1, w)]
        if crop.shape[0] < template.shape[0] or crop.shape[1] < template.shape[1]:
            return None
        quality = cv2.matchTemplate(crop, template, cv2.TM_CCOEFF_NORMED)
        _, score, _, loc = cv2.minMaxLoc(quality)
        return np.array([l+dx+loc[0], t+dy+loc[1]]), score

    anchors = [i for i, p in enumerate(results) if p and not p.get('interpolated')]
    for a, b in zip(anchors, anchors[1:]):
        if not 4 < b-a <= 18 or frames[b].get('time', b/30)-frames[a].get('time', a/30) > .61:
            continue
        pair = [results[a], results[b]]
        if not all('secondaryPixel' in p for p in pair):
            continue
        xy = np.array([[p['pixel'], p['secondaryPixel']] for p in pair])
        if (xy[0, 0]-xy[0, 1]) @ (xy[1, 0]-xy[1, 1]) < 0:
            continue
        refs = [image(a), image(b)]
        if any(img is None for img in refs) or refs[0].shape != refs[1].shape:
            continue
        intrinsics = k.copy()
        intrinsics[:2] *= refs[0].shape[1]/width
        centers = np.array([p['center'] for p in pair])
        depth = (centers.mean(0)-eye) @ rotation[2]
        if depth < .5:
            continue
        radius = intrinsics[0, 0]*.225/depth
        if radius < 10:
            continue
        dx, dy = round(.50*radius), round(.86*radius)
        templates = []
        for img, ends in zip(refs, xy):
            for x, y in np.rint(ends).astype(int):
                if x < dx or y < dy:
                    break
                patch = img[y-dy:y+dy+1, x-dx:x+dx+1]
                if patch.shape[:2] == (2*dy+1, 2*dx+1) and patch.std((0, 1)).max() > 10:
                    templates.append(patch)
        if len(templates) != 4:
            continue
        axis = np.array([[.8, 0., 0.], [-.8, 0., 0.]])
        projected = _project(centers[0]+axis, eye, rotation, intrinsics)
        if (projected[0]-projected[1]) @ (xy[0, 0]-xy[0, 1]) < 0:
            axis = -axis
        for i in range(a+1, b):
            img = image(i)
            if img is None or img.shape != refs[0].shape:
                continue
            u = (i-a)/(b-a)
            expected = xy[0]*(1-u)+xy[1]*u
            hits = [match(img, patch, expected[j%2], radius) for j, patch in enumerate(templates)]
            if any(hit is None or hit[1] < .52 for hit in hits):
                continue
            coords = np.array([hit[0] for hit in hits]).reshape(2, 2, 2)
            if np.linalg.norm(coords[0]-coords[1], axis=1).max() > .37*radius:
                continue
            ends = coords.mean(0)
            if np.linalg.norm(np.diff(ends-expected, axis=0)) > .45*radius:
                continue
            fit = _pair_bar(*ends, axis, points[i, 10:].mean(0), eye, rotation, intrinsics)
            if fit is None or fit[1] > .30*radius:
                continue
            score = min(.80, min(hit[1] for hit in hits))
            results[i] = _observation(ends[0], fit[0], score, 'plate-template', ends[1])
    return results
