"""Estimate visible bumper-plate colors and approximate sleeve thickness."""

import cv2
import numpy as np


_RADIUS = .225
_SPACING = 1.60
_DEFAULT_WIDTH = .095
_MIN_FRAMES = 6
# Hue groups are only used to find repeated colors. Returned colors are sampled.
_HUE_BOUNDS = [9, 22, 37, 86, 104, 139, 170]
_DARK, _GRAY, _RED = 0, 1, 2
_X = np.linspace(-1.45, 1.45, 59)
_Y = np.r_[np.linspace(-.53, -.24, 8), np.linspace(.24, .53, 8)]


def _sample(image, points):
    x, y = np.moveaxis(np.float32(points), -1, 0)
    return cv2.remap(image, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def _labels(pixels):
    hsv = cv2.cvtColor(np.ascontiguousarray(pixels.reshape(-1, 1, 3)), cv2.COLOR_BGR2HSV)
    hue, saturation, value = np.moveaxis(hsv.reshape(*pixels.shape[:-1], 3), -1, 0)
    chroma = value.astype(float) * saturation / 255
    groups = np.searchsorted(_HUE_BOUNDS, hue) % len(_HUE_BOUNDS) + _RED
    labels = np.where((chroma >= 22) & (saturation >= 79), groups,
                      np.where(value < 77, _DARK, np.where(value < 171, _GRAY, -1)))
    return labels


def _color(pixels):
    rgb = np.median(pixels, axis=0)[::-1]
    return '#' + ''.join(f'{int(round(value)):02x}' for value in rgb)


def _disk_pixels(image, xy):
    """Check circular boundary support before sampling the outer face annulus."""
    limit = min(image.shape[:2]) // 3
    radii = np.arange(10, limit, 1.5)
    if not len(radii):
        return
    angles = np.arange(72) * (2*np.pi/72)
    directions = np.stack([np.cos(angles), np.sin(angles)], axis=-1)
    rings = xy + radii[:, None, None] * directions
    bound = (rings > 3).all(axis=2) & (rings < np.array(image.shape[1::-1])-4).all(axis=2)
    inner = _sample(image, rings - 2.4*directions)
    outer = _sample(image, rings + 2.4*directions)
    contrast = np.linalg.norm(inner.astype(float)-outer, axis=2)
    edges = np.minimum(contrast/38, 1) * bound
    support = .75*edges.mean(axis=1) + .25*edges.reshape(len(radii), 4, -1).mean(axis=2).min(axis=1)
    best = support.max()
    if best < .56:
        return
    # A hub can be as circular as the plate itself. Prefer the outer
    # contour only when it has comparable support across the whole ring.
    radius = radii[support >= best - .025][-1]
    annulus = xy + radius*np.array([.50, .62, .74, .83])[:, None, None]*directions
    return _sample(image, annulus).reshape(-1, 3)


def _pair_strips(image, centers):
    difference = centers[1] - centers[0]
    span = np.linalg.norm(difference)
    if span < 53:
        return
    axis = difference / span
    up = np.array([-axis[1], axis[0]])
    # Projected spacing gives a conservative scale even when the shaft is oblique.
    radius = _RADIUS/_SPACING*span
    base = radius * (_X[None, :, None]*axis + _Y[:, None, None]*up)
    primary, secondary = centers
    strips = np.stack([primary + base, secondary - base])
    h, w = image.shape[:2]
    if (strips < 1).any() or (strips > [w-2, h-2]).any():
        return
    return _sample(image, strips.reshape(-1, len(_X), 2)).reshape(2, len(_Y), len(_X), 3)


def _runs(mask):
    bounds = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    return zip(bounds[::2], bounds[1::2])


def _bands(strips):
    labels = _labels(strips)
    # Both sides of the shaft need independent support for a color column.
    upper, lower = np.split(labels, 2, axis=2)
    bands = [[], []]
    for side in range(2):
        for group in range(_RED + len(_HUE_BOUNDS)):
            support = np.minimum(
                (upper[:, side] == group).mean(axis=(0, 1)),
                (lower[:, side] == group).mean(axis=(0, 1)),
            )
            for start, end in _runs(support >= .56):
                if end-start < 4 or (_X[start] > .92 or _X[end-1] < -.92):
                    continue
                # An uninterrupted run spanning the whole crop is background.
                if end-start > len(_X) * .9:
                    continue
                area = labels[:, side, :, start:end] == group
                pixels = strips[:, side, :, start:end][area]
                bands[side].append((group, start, end, np.mean(support[start:end]), pixels))
    return bands


def _pair_appearance(strips):
    bands = _bands(strips)
    primary, other = bands
    if not primary:
        return
    # The near sleeve usually shows the outward face; the far sleeve
    # corroborates chromatic bands without requiring identical visibility.
    central = [b for b in primary if _X[b[1]] <= .40 and _X[b[2]-1] >= -.40]
    if not central:
        return
    main = max(central, key=lambda b: (b[2]-b[1])*b[3])
    if main[0] == _GRAY and not any(b[0] == _GRAY and _X[b[1]] < .30 and _X[b[2]-1] > -.30
                                    for b in other):
        return
    selected = [main]
    for band in primary:
        group, start, end, support, _ = band
        if group == main[0] or group < _RED or support < .62:
            continue
        if min(abs(end-main[1]), abs(start-main[2])) > 7:
            continue
        if any(candidate[0] == group for candidate in other):
            selected.append(band)
    # At most two visually distinct groups remain trustworthy in a preview.
    selected = sorted(selected, key=lambda b: (b[2]-b[1])*b[3], reverse=True)[:2]
    selected.sort(key=lambda b: -b[1])  # Positive x points inward.
    colors, widths = [], []
    unit_width = _RADIUS * (_X[1]-_X[0])
    for group, start, end, _, pixels in selected:
        colors.append(_color(pixels))
        width = _DEFAULT_WIDTH
        measured_width = end - start
        if group != main[0]:
            width = unit_width * measured_width
        elif len(selected) == 1:
            opposite = [b for b in other if b[0] == group and _X[b[1]] < .3 and _X[b[2]-1] > -.3]
            if opposite:
                other_width = max(b[2]-b[1] for b in opposite)
                # Agreement across sleeves supports a near-edge-on estimate.
                if .70 <= other_width/measured_width <= 1.4:
                    width = unit_width * (measured_width+other_width)/2
        widths.append(round(float(np.clip(round(width/.02)*.02, .04, .24)), 2))
    return colors, widths, np.mean([b[3] for b in selected])


def _face_appearance(faces):
    labels = _labels(faces)
    counts = np.array([(labels == i).mean(axis=1) for i in range(_RED + len(_HUE_BOUNDS))])
    support = np.median(counts, axis=1)
    group = support.argmax()
    if support[group] < .55:
        return
    return [_color(faces[labels == group])], [_DEFAULT_WIDTH], support[group]


def estimate_plates(folder, frames):
    """Return representative inner-to-outer colors and rough group widths.

    Measure sampled frames with real plate observations. Adjacent indistinct
    discs remain one group, and weights are never inferred from paint.
    """
    measured = [
        f for f in frames if (plate := f.get('plate')) and not plate.get('interpolated')
        and plate.get('score', 0) >= .48
    ]
    if len(measured) < _MIN_FRAMES:
        return
    indices = np.linspace(0, len(measured)-1, min(len(measured), 32), dtype=int)
    pairs, faces, pair_scores, face_scores = [], [], [], []
    for i in indices:
        f = measured[i]
        plate = f['plate']
        image = cv2.imread(str(folder / f"{f['index']}.jpg"))
        if image is None:
            continue
        xy = np.asarray(plate['pixel'], dtype=float)
        if not np.isfinite(xy).all():
            continue
        secondary = plate.get('secondaryPixel')
        if secondary is not None:
            centers = np.array([xy, secondary], dtype=float)
            strips = _pair_strips(image, centers) if np.isfinite(centers).all() else None
            if strips is not None:
                pairs.append(strips)
                pair_scores.append(plate['score'])
        elif plate.get('source') in (None, 'plate-circle'):
            pixels = _disk_pixels(image, xy)
            if pixels is not None:
                faces.append(pixels)
                face_scores.append(plate['score'])
    for samples, scores, estimate in ((pairs, pair_scores, _pair_appearance),
                                       (faces, face_scores, _face_appearance)):
        if len(samples) >= _MIN_FRAMES:
            result = estimate(np.stack(samples))
            if result is not None:
                colors, widths, support = result
                return dict(colors=colors, widths=widths, score=round(float(
                    np.clip(np.sqrt(support*np.median(scores)), 0, 1)), 2))
