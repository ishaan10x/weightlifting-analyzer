"""Optional image-space refinement for a stationary camera and uniform frames.

The input is a sequence of poses in metres. Observations contain source x, y
and detector score. The order is right then left for each of hip, knee,
ankle, shoulder, elbow and wrist. No camera angle or activity is supplied.
"""
import cv2
import numpy as np
from scipy.optimize import minimize

# Allow the module to run from the isolated worker or as scripts.pose_fit.
if __package__:
    from .track_plate import _camera
else:
    from track_plate import _camera

JOINTS = ('hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist')
EDGES = [(0, 1), (6, 7)] + [
    (a+i, b+i) for a, b in ((0, 6), (0, 2), (2, 4), (6, 8), (8, 10)) for i in (0, 1)
]


def _solve(points, evidence, size):
    """Refine camera-space points with soft bone, image and temporal terms."""
    uv = evidence[:, :, :2] - np.asarray(size) * .5
    w = np.clip((evidence[:, :, 2:3] - .25) / .5, 0, 1)**2
    total = w.sum(1, keepdims=True).clip(1e-6)

    def relative(x):
        return x - (w*x).sum(1, keepdims=True) / total

    def centered(x):
        return x - x.mean(1, keepdims=True)

    # Profile out a free 2D translation per frame and estimate one focal
    # length. A wrist common to both sides should not dominate this fit.
    slope = relative(points[:, :, :2] / points[:, :, 2:3])
    f = (w*slope*relative(uv)).sum() / (w*slope**2).sum().clip(1e-8)
    if not .3*max(size) <= f <= 4*max(size):
        return None
    ray = uv / f
    a, b = np.array(EDGES).T
    lengths = np.median(np.linalg.norm(points[:, a]-points[:, b], axis=-1), axis=0)

    def objective(flat):
        p = flat.reshape(points.shape)
        grad = p-points
        loss = .5*np.sum(grad**2)

        # Limit the influence of large reprojection errors and fast reversals.
        delta = relative(p[:, :, :2] - p[:, :, 2:3]*ray)
        factor = np.sqrt(1+(delta**2).sum(2, keepdims=True)/.06**2)
        loss += 3*.06**2*np.sum(w*(factor-1))
        g = 3*w*delta/factor
        g -= w*g.sum(axis=1, keepdims=True)/total
        grad[:, :, :2] += g
        grad[:, :, 2] -= (g*ray).sum(axis=2)

        diff = p[:, a]-p[:, b]
        d = np.linalg.norm(diff, axis=-1).clip(1e-8)
        error = d-lengths
        loss += 6*np.sum(error**2)
        force = 12*diff*(error/d)[..., None]
        np.add.at(grad, (slice(None), a), force)
        np.add.at(grad, (slice(None), b), -force)

        accel = centered(np.diff(p, 2, axis=0))
        scale = np.sqrt(1+(accel**2).sum(2, keepdims=True)/.04**2)
        loss += 2*.04**2*np.sum(scale-1)
        g = centered(2*accel/scale)
        grad[:-2] += g
        grad[1:-1] -= 2*g
        grad[2:] += g
        return loss, grad.ravel()

    result = minimize(objective, points.ravel(), jac=True, method='L-BFGS-B',
                      options={'maxiter': 220, 'ftol': 1e-10})
    if not result.success or not np.isfinite(result.x).all():
        return None
    return result.x.reshape(points.shape)


def refine_pose(points, evidence, size):
    """Return optional fitted world positions without changing the raw data."""
    p = np.asarray(points, dtype=float)
    obs = np.asarray(evidence, dtype=float)
    if p.ndim != 3 or p.shape[1:] != (12, 3) or obs.shape != p.shape:
        raise ValueError('Expected matching frames of twelve joints')
    if len(p) < 6 or not np.isfinite(p).all() or not np.isfinite(obs).all():
        return None
    w, h = size
    f = np.hypot(w, h)
    if not np.isfinite(f) or min(w, h) <= 0:
        return None
    K = np.array([[f, 0, w/2], [0, f, h/2], [0, 0, 1]])
    try:
        camera = _camera(p, obs, K)
    except (cv2.error, np.linalg.LinAlgError):
        return None
    if camera is None:
        return None
    eye, R = camera
    initial = (p-eye) @ R.T
    if initial[:, :, 2].min() < .25:
        return None
    refined = _solve(initial, obs, size)
    if refined is None:
        return None
    delta = (refined-initial) @ R
    # Preserve the original root translation, including any jumps.
    delta -= delta[:, :2].mean(1, keepdims=True)
    return p+delta


def fit_limbs(frames, obs, size):
    """Build optional viewer limbs. Translate each unobserved toe with its ankle."""
    pts = np.array([[l[k] for k in JOINTS for l in f['limbs']] for f in frames])
    corrected = refine_pose(pts, obs, size)
    if corrected is None:
        return None
    result = []
    for frame, old, new in zip(frames, pts, corrected):
        limbs = []
        for i in range(2):
            toe = frame['limbs'][i]['toe'] + (new[4+i] - old[4+i])
            limb = dict(zip(JOINTS, new[i::2].round(5).tolist()))
            limb['toe'] = toe.round(5).tolist()
            limbs.append(limb)
        result.append(limbs)
    return result
