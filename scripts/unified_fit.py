"""Joint, fixed-camera reconstruction of a full stationary-camera take.

The viewer coordinate system is right-handed, Y up. Metres are inherited
from the upstream body estimate. A single view cannot recover absolute scale.
Only the optional local worker needs torch. No weights or asset files here.
"""
import cv2
import numpy as np
from scipy.optimize import minimize

if __package__:
    from .pose_fit import JOINTS
    from .track_plate import _camera
else:
    from pose_fit import JOINTS
    from track_plate import _camera


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-8)


def _directions(p):
    hip, knee, ankle, shoulder, elbow, wrist = np.split(p, 6, axis=1)
    return np.concatenate((np.diff(hip, axis=1), np.diff(shoulder, axis=1),
                           (shoulder-hip).mean(1, keepdims=True), knee-hip,
                           ankle-knee, elbow-shoulder, wrist-elbow), axis=1)


def _match_sides(p, obs, hidden, camera, size):
    """Align labels to the projected lateral axis during a non-turning lift.

    A detector can confidently reverse labels during turnover. Abstain
    where the view foreshortens the lateral axis. No symmetry is imposed.
    """
    eye, r = camera
    axis = r[:2, 0]
    swaps = np.zeros((len(p), 6), dtype=bool)
    body_swaps = swaps.copy()
    if np.linalg.norm(axis) < .42:
        return p, obs, hidden, swaps, body_swaps
    mid = p.reshape(len(p), 6, 2, 3).mean(2)
    cam = (mid-eye) @ r.T
    z = cam[:, :, 2:3].clip(.3)
    projected = np.hypot(*size) * (axis - cam[:, :, :2] * r[2, 0]/z) / z
    diff = obs[:, 1::2, :2]-obs[:, ::2, :2]
    signed = (diff*projected).sum(-1) / (projected**2).sum(-1).clip(1)
    span = p[:, 1::2, 0] - p[:, ::2, 0]
    threshold = np.maximum(.035, np.median(span, axis=0)*.24)
    for group in (slice(0, 3), slice(3, 6)):
        reverse = signed[:, group] < -threshold[group]
        swaps[:, group] = reverse & ((reverse.sum(1) >= 2)[:, None] |
                                      (span[:, group] < -threshold[group]))
        body_swaps[:, group] = span[:, group] < -threshold[group]

    def exchange(array, mask):
        pairs = array.copy().reshape((len(p), 6, 2)+array.shape[2:])
        pairs[mask] = pairs[mask][:, ::-1]
        return pairs.reshape(array.shape)

    initial = exchange(p, body_swaps)
    # A reversed estimate can rotate through a 90 degree turn. Replace only
    # this unreliable initialization, retaining the measured image residuals.
    for j in (0, 3):
        bad = span[:, j] < threshold[j]
        ok = np.flatnonzero(~bad)
        if len(ok) < 3 or not bad.any():
            continue
        part = initial[:, 2*j:2*j+6]
        for k in range(6):
            for d in range(3):
                part[bad, k, d] = np.interp(np.flatnonzero(bad), ok, part[ok, k, d])
    return initial, exchange(obs, swaps), exchange(hidden, body_swaps), swaps, body_swaps


def _plates(frames, p, eye, rotation, k, scale):
    # Keep the two endpoints assigned to their projected sides, including
    # the front view where small depth errors can swap "near" and "far".
    center = p[:, 10:].mean(1)
    pixels = np.zeros((len(p), 2, 2))
    support = np.zeros((len(p), 2))
    for i, frame in enumerate(frames):
        plate = frame.get('plate')
        if not plate:
            continue
        center[i] = plate['center']
        if plate.get('interpolated'):
            continue
        ends = center[i] + np.array([[-.8, 0, 0], [.8, 0, 0]])
        prediction = (ends-eye) @ rotation.T @ k.T
        prediction = prediction[:, :2] / prediction[:, 2:]
        xy = np.array([plate[key] for key in ('pixel', 'secondaryPixel') if key in plate]) * scale
        costs = [np.linalg.norm(xy - prediction[::step][:len(xy)]) for step in (1, -1)]
        match = [0, 1] if costs[0] <= costs[1] else [1, 0]
        for j, uv in zip(match, xy):
            pixels[i, j] = uv
            support[i, j] = np.clip((plate['score']-.35) / .35, .15, 1)
    interpolated = np.array([bool((f.get('plate') or {}).get('interpolated')) for f in frames])
    return center, pixels, support, interpolated


def _bridge_contact(observed, interpolated, free, support, times):
    """Retain a weak grip prior only within a short, bracketed plate gap.

    Never turn an interpolated plate into a camera measurement. A visible
    release vetoes the bridge for that hand, including its hidden frames.
    """
    result = observed.copy()
    anchors = np.flatnonzero(~interpolated)
    for left, right in zip(anchors, anchors[1:]):
        if not 1 < right-left <= 4 or times[right]-times[left] > .15:
            continue
        middle = slice(left+1, right)
        held = np.minimum(observed[left], observed[right])
        if held.max() < .45:
            continue
        released = np.any(free[middle] > .25, axis=0)
        # At least one visibly supported hand must remain near the shaft.
        confirmed = (support[middle] > .25) & (free[middle] < .1) & (held > .35)
        if not confirmed.any(axis=1).all():
            continue
        result[middle] = np.where((held > .35) & ~released, .55*held, 0.)
    return result


def _stance(points, obs, visibility, times, camera, focal):
    """Find ankle support through whole-body estimator drift.

    A sustained dwell in both ankle tracks on a level platform can mean
    both feet are planted even if global root drift lifted the entire pose.
    Short windows, gaps and foot repositioning should not create a pin.
    """
    feet = points[:, 4:6]
    eye, rotation = camera
    depth = ((feet - eye) @ rotation.T)[:, :, 2].clip(.3)
    ankle_uv = obs[:, 4:6, :2] / focal
    planted = np.zeros((len(times), 2))
    for i, time in enumerate(times):
        start = max(times[0], min(time-.115, times[-1]-.23))
        a, b = np.searchsorted(times, [start-1e-5, start+.23])
        if b-a < 4 or times[b-1]-times[a] < .16 or np.diff(times[a:b]).max() > .08:
            continue
        xyz = feet[a:b]
        # A common drift should not change the relative height of the feet.
        if (np.max(xyz[:, :, 1]) > .30 or np.abs(xyz[:, 0, 1]-xyz[:, 1, 1]).mean() > .09):
            continue
        spread = np.linalg.norm(np.ptp(xyz, axis=0), axis=1)
        stable = np.clip((.11-spread)/.07, 0, 1)
        seen = visibility[a:b, 4:6] > .25
        for j in range(2):
            if seen[:, j].sum() >= (b-a)*.6:
                uv = ankle_uv[a:b, j][seen[:, j]]
                extent = np.linalg.norm(np.ptp(uv, axis=0))*depth[i, j]
                stable[j] = np.clip((.095-extent)/.06, 0, 1)
        planted[i] = stable * stable.min()
    return planted


def _solve(p, obs, visibility, size, camera, bars, times):
    import torch

    def t(x):
        return torch.as_tensor(x, dtype=torch.float64)

    n = len(p)
    eye, rotation = camera
    focal = np.hypot(*size)
    raw_root = p[:, :2].mean(1, keepdims=True)
    prior = t(p-raw_root)
    root_prior = t(raw_root)
    vectors = _directions(p)
    lengths = np.median(np.linalg.norm(vectors, axis=-1), axis=0)
    if np.min(lengths) < .04 or np.max(lengths) > 1.2:
        return None
    # Fix bilateral lengths across all frames. Estimate each length once,
    # so a hidden arm cannot shorten independently to satisfy an observation.
    for j in range(3, 11, 2):
        lengths[j:j+2] = lengths[j:j+2].mean()
    lengths = t(lengths[:, None])
    # One shared correction per anatomical segment, tied across sides.
    # Keep a strong scale prior to avoid trading body size for camera depth.
    segments = [0, 1, 2, 3, 3, 4, 4, 5, 5, 6, 6]
    shape_scale = np.sqrt(n)*lengths[[0, 1, 2, 3, 5, 7, 9], 0]
    directions = t(_unit(vectors))
    # A side-on view of a joint reveals its bend. Looking edge-on at
    # its plane makes flexion ambiguous, regardless of the camera azimuth.
    # Freeze these weights before solving to prevent gaming the penalty.
    hinges = []
    for j, joint, strength in ((3, 2, .026), (7, 8, .010)):
        a, b = directions[:, j:j+2], directions[:, j+2:j+4]
        normal = torch.linalg.cross(a, b, dim=-1)
        ray = t(_unit(p[:, joint:joint+2]-eye))
        axis = torch.nn.functional.normalize(normal, dim=-1, eps=.12)
        ambiguity = 1-(axis*ray).sum(-1).square().clamp(0, 1)
        hinges.append((j, (a*b).sum(-1), normal, strength*ambiguity))

    bar0, pixels, confidence, interpolated = bars
    images = t((np.concatenate([obs[:, :, :2], pixels], 1) - np.asarray(size)/2) / focal)
    weights = t(np.column_stack([visibility*5., confidence*11.]))
    bar_prior = t(bar0)
    plate_weight = t(confidence.max(1))
    offsets = t([[-.8, 0, 0], [.8, 0, 0]])
    dt = np.diff(times)
    rate = t(np.clip(1 / (30*dt), .2, 3)[:, None, None])

    # Infer contact only during plausible holds. Never use a missing
    # detection or a released bar to pull an arm back to the shaft.
    wrists = p[:, 10:12]
    gap = np.linalg.norm(wrists[:, :, 1:]-bar0[:, None, 1:], axis=-1)
    span = np.abs(wrists[:, :, 0] - bar0[:, None, 0])
    # A tracked wrist close to the camera projection of the shaft is
    # independent support for contact when monocular depth is ambiguous.
    endpoints = bar0[:, None] + np.array([[-.68, 0, 0], [.68, 0, 0]])
    cam = (endpoints-eye) @ rotation.T
    uv = cam[:, :, :2]/cam[:, :, 2:].clip(.1)
    seg = uv[:, 1]-uv[:, 0]
    offset = (obs[:, 10:, :2]-np.asarray(size)/2)/focal - uv[:, :1]
    along = (offset*seg[:, None]).sum(-1)/(seg**2).sum(-1)[:, None].clip(1e-8)
    projected_gap = np.linalg.norm(offset-along.clip(0, 1)[:, :, None]*seg[:, None], axis=-1)
    projected_gap *= cam[:, :, 2].mean(1)[:, None]
    support = visibility[:, 10:]
    visual = np.clip((.20-projected_gap)/.10, 0, 1) * support
    plausible = np.clip((.40-gap)/.19, 0, 1)
    anchor = np.maximum(visual, plausible)
    hold = anchor.max(1)*np.clip(confidence.max(1)*1.7, 0, 1)
    hold *= np.clip((span.mean(1)-.10)/.14, 0, 1)
    free = np.clip((projected_gap-.16)/.17, 0, 1)*support
    observed = hold[:, None] * (1-free) * np.maximum(anchor, 1-support)
    contact = t(_bridge_contact(observed, interpolated, free, support, times))
    usable = (hold > .35)[:, None] & (visibility[:, 10:] > .2)
    width = np.clip(np.median(span[usable]), .25, .66) if usable.any() else .5
    grip = t([-width, width])
    # Detect planted intervals from *input* ankle motion. No zero velocity
    # constraint in flight, through stance changes, or across a time gap.
    feet = p[:, 4:6]
    plant = np.clip((.15-feet[:, :, 1])/.04, 0, 1)
    dwell = _stance(p, obs, visibility, times, camera, focal)
    plant = np.maximum(plant, dwell)
    speed = np.linalg.norm(np.diff(feet, axis=0), axis=-1)/dt[:, None]
    still = t(np.minimum(plant[:-1], plant[1:]) * np.clip((.5-speed)/.35, 0, 1)
              * (dt[:, None] < .08))
    grounded = t(2*plant + 12*dwell)
    plate_ground = t(confidence.max(1)*np.clip((.34-bar0[:, 1])/.07, 0, 1))

    def robust(v, radius):
        return radius**2 * ((1+(v/radius).square().sum(-1)).sqrt()-1)

    # Camera increments share the objective with every frame. Scale global
    # variables by observation count so L-BFGS can resolve both time scales.
    r0 = t(rotation)
    t0 = t(-rotation @ eye)
    def unpack(x):
        body = x[:-14].view(n, 13, 3)
        root = root_prior + body[:, :1] / 3
        d = torch.nn.functional.normalize(directions + body[:, 1:12] / lengths, dim=-1)
        # Limit segment changes even if all visible cues disagree.
        shape = .10 * torch.tanh(x[-14:-7] / (.10*shape_scale))
        parts = d * lengths * (1+shape[segments, None])
        hip = root + parts[:, :1]*t([[-.5], [.5]])
        shoulder = root + parts[:, 2:3] + parts[:, 1:2]*t([[-.5], [.5]])
        knee = hip + parts[:, 3:5]
        ankle = knee + parts[:, 5:7]
        elbow = shoulder + parts[:, 7:9]
        wrist = elbow + parts[:, 9:11]
        joints = torch.cat((hip, knee, ankle, shoulder, elbow, wrist), 1)
        bar = bar_prior + body[:, 12]
        c = x[-7:] / np.sqrt(12*n)
        a, b, h = c[:3].unbind()
        zero = a*0
        skew = torch.stack((zero,-h,b,h,zero,-a,-b,a,zero)).view(3,3)
        r = torch.matrix_exp(skew) @ r0
        trans = t0+c[3:6]
        zoom = (c[6]/1.5).exp()
        return joints, root, bar, r, trans, zoom, d

    def objective(array):
        x = t(array).requires_grad_()
        joints, root, bar, r, trans, zoom, directions_now = unpack(x)
        ends = bar[:, None] + offsets
        xyz = torch.cat((joints, ends), 1) @ r.T + trans
        # Point-to-camera-ray residuals in metres with bounded influence.
        residual = xyz[:, :, :2]*zoom - xyz[:, :, 2:]*images
        loss = (weights*robust(residual, .055)).sum()
        loss += .35*(joints-root-prior).square().sum()
        loss += .17*(root-root_prior).square().sum()
        loss += .14*(bar-bar_prior).square().sum()
        loss += .08*x[-7:].square().sum()
        scaled = x[-14:-7]
        loss += .85*scaled.square().sum()
        loss += 2.*(scaled[2:5].sum()).square()
        # Soft anatomical stops on excessive flexion, plus a bend-plane
        # prior that resists reversing a knee while still allowing lockout.
        for j, initial, normal, weight in hinges:
            limit = -.965 if j == 3 else -.94
            a, b = directions_now[:, j:j+2], directions_now[:, j+2:j+4]
            cosine = (a*b).sum(-1)
            loss += .3*torch.relu(limit-cosine).square().sum()
            loss += (weight*(cosine-initial).square()).sum()
            if j == 3:
                bend = torch.linalg.cross(a, b, dim=-1)
                loss += .12*torch.relu(-(bend*normal).sum(-1)).square().sum()

        # A wrist is offset from the bar by the palm. Allow that distance
        # and a soft lateral grip prior instead of enforcing a locked elbow.
        hand = joints[:, 10:12]-bar[:, None]
        dist = torch.linalg.vector_norm(hand[:, :, 1:], dim=-1)
        loss += (contact*(13*torch.relu(dist-.04).square()
                          + .55*(hand[:, :, 0]-grip).square())).sum()
        ankle = joints[:, 4:6]
        loss += (grounded*(ankle[:, :, 1]-.094).square()).sum()
        loss += 14*torch.relu(.074-ankle[:, :, 1]).square().sum()
        loss += 12*(still*ankle.diff(dim=0).square().sum(-1)).sum()
        loss += 4*(plate_ground*(bar[:, 1]-.225).square()).sum()
        loss += 10*(plate_weight*torch.relu(.215-bar[:, 1]).square()).sum()
        coords = torch.cat((joints, bar[:, None]), 1)
        acceleration = (coords.diff(dim=0)*rate).diff(dim=0)
        loss += 3*robust(acceleration, .035).sum()
        loss.backward()
        return loss.item(), x.grad.numpy()

    with torch.enable_grad():
        result = minimize(
            objective, np.zeros(39*n+14), jac=True, method='L-BFGS-B',
            options={'maxiter': 150, 'ftol': 1e-9, 'gtol': 1e-5})
    if not np.isfinite(result.fun) or not np.isfinite(result.x).all() or result.status not in (0, 1):
        return None
    pts, _, bar, r, trans, zoom, _ = unpack(t(result.x))
    if (pts @ r.T + trans)[:, :, 2].min() < .3 or not .55 < zoom < 1.8:
        return None
    # Normalized image projection of any point on the level floor (X, Z, 1).
    w, h = size
    f = float(zoom)*focal
    k = np.array([[f/w, 0, .5], [0, f/h, .5], [0, 0, 1.]])
    grid = k @ np.column_stack((r.numpy()[:, [0, 2]], trans.numpy()))
    return pts.numpy(), bar.numpy(), grid


def optimize_sequence(frames, obs, size, preview_width, *, stationary_lift=True):
    """Return a separate reconstruction. Missing evidence never fabricates a track."""
    if (len(frames) < 8 or not np.isfinite([*size, preview_width]).all()
            or min(size) <= 0 or preview_width <= 0):
        return None
    points = np.array([[l[k] for k in JOINTS for l in f['limbs']] for f in frames], dtype=float)
    obs = np.asarray(obs, dtype=float)
    times = np.array([f['time'] for f in frames])
    if (points.shape != (len(frames), 12, 3) or obs.shape != points.shape or not np.isfinite(points).all() or not np.isfinite(obs).all()
            or not np.isfinite(times).all() or np.any(np.diff(times) <= 0)):
        return None
    hidden = np.array([f.get('occluded') or [False]*14 for f in frames], dtype=bool)
    hidden = np.delete(hidden, [6, 7], axis=1)
    evidence = obs.copy()
    evidence[:, :, 2][hidden] *= .12
    w, h = size
    focal = np.hypot(w, h)
    k = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1.]])
    try:
        camera = _camera(points, evidence, k)
    except (cv2.error, np.linalg.LinAlgError):
        return None
    if camera is None or not np.isfinite(camera[0]).all() or not np.isfinite(camera[1]).all():
        return None
    original = points
    swaps = body_swaps = np.zeros((len(points), 6), dtype=bool)
    if stationary_lift:
        points, obs, hidden, swaps, body_swaps = _match_sides(points, obs, hidden, camera, size)
        evidence = obs.copy()
        evidence[:, :, 2][hidden] *= .12
    visibility = np.clip((evidence[:, :, 2]-.23)/.52, 0, 1)**2
    bars = _plates(frames, points, *camera, k, w/preview_width)
    solved = _solve(points, obs, visibility, size, camera, bars, times)
    if solved is None:
        return None
    corrected, bar, grid = solved
    output = []
    for i, (frame, new) in enumerate(zip(frames, corrected)):
        limbs = []
        for j in range(2):
            foot = 1-j if body_swaps[i, 2] else j
            toe = frame['limbs'][foot]['toe'] + (new[4+j] - original[i, 4+foot])
            limb = dict(zip(JOINTS, new[j::2].round(5).tolist()))
            limb['toe'] = toe.round(5).tolist()
            limbs.append(limb)
        item = {'unifiedFit': limbs}
        if swaps[i].any():
            item['unifiedSwaps'] = swaps[i].tolist()
        if body_swaps[i].any() and frame.get('occluded') is not None:
            item['unifiedOccluded'] = np.insert(hidden[i], 6, [False, False]).tolist()
        if frame.get('plate'):
            item['unifiedBar'] = bar[i].round(5).tolist()
        output.append(item)
    return {'frames': output, 'floorProjection': grid.round(8).tolist()}
