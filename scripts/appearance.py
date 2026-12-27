"""Visual estimates for an existing motion. Run in the MediaPipe environment.

Use the recorded camera to look for the lifter only. The full face mesh and
segmentation masks stay in memory. The export includes head transforms,
nose positions, evidence sources and aggregate dimensions. No model downloads are performed.
"""
import json
from scipy.ndimage import gaussian_filter1d, median_filter
from pathlib import Path

import cv2
import numpy as np
from scipy.spatial.transform import Rotation


def unit(v):
    return v / max(np.linalg.norm(v), 1e-8)


class Camera:
    """Recover the world axes and focal length from the normalized ground grid."""
    def __init__(self, projection, size):
        self.size = np.array(size, dtype=float)
        h = np.array(projection, dtype=float)
        axes = (h[:2] - h[2:] * .5) * self.size[:, None]
        d = 1 - h[2, :2]**2
        j = np.argmax(d)
        self.focal = np.linalg.norm(axes[:, j]) / np.sqrt(max(d[j], 1e-6))
        x, z, self.translation = np.vstack((axes / self.focal, h[2:])).T
        self.rotation = np.stack((x, np.cross(z, x), z), axis=1)
        if not np.allclose(self.rotation.T @ self.rotation, np.eye(3), atol=.02):
            raise ValueError('Invalid fixed camera')

    def project(self, point):
        q = self.rotation @ point + self.translation
        scale = self.focal / max(q[2], .25)
        return self.size*.5 + q[:2]*scale, scale


def crop(img, center, width, target):
    left = center-width/2
    m = target/width
    transform = np.array([[m, 0, -m*left[0]], [0, m, -m*left[1]]])
    image = cv2.warpAffine(img, transform, (target, target), flags=cv2.INTER_LINEAR)
    return cv2.cvtColor(image, cv2.COLOR_BGR2RGB), left


def body(frame):
    limbs = frame.get('unifiedFit', frame['limbs'])
    return np.array([[l[k] for l in limbs] for k in ('hip','knee','ankle','shoulder','elbow','wrist')])


def head_region(p):
    pelvis, chest = p[0].mean(0), p[3].mean(0)
    up = unit(chest - pelvis)
    return chest + unit(up*.7 + [0,.3,0]) * np.linalg.norm(chest-pelvis)*.41


def face_observation(img, camera, p, detector, hint):
    center, scale = camera.project(head_region(p))
    width = np.clip(scale*.52, 40, max(img.shape[:2]))
    origin = center if hint is None else hint
    patch, left = crop(img, origin, width, 224)
    detections = detector.process(patch).multi_face_landmarks
    if not detections:
        return
    landmarks = np.array([[v.x, v.y, v.z] for v in detections[0].landmark])*width
    eyes = landmarks[[33, 263]].mean(0)
    # The outer eye corners, temples and midline define a face coordinate frame.
    across = unit((landmarks[263]-landmarks[33]) + (landmarks[454]-landmarks[234]))
    up = unit(landmarks[10]-landmarks[152])
    forward = unit(np.cross(across, up))
    up = unit(np.cross(forward, across))
    axes = np.stack([across, up, forward], axis=1)
    world = camera.rotation.T @ axes
    height = np.linalg.norm(landmarks[10]-landmarks[152])/scale
    pivot = eyes[:2] + left - scale*(.075*forward[:2]+.013*up[:2])
    if not .095 < height < .32 or np.linalg.norm(pivot-center)/scale > .24:
        return
    return world, pivot, height, (landmarks[1,:2]+left)/camera.size


def diameter(mask, center, along, radius):
    """Visible cross section in mask pixels. Reject merged silhouettes."""
    if radius < 4 or np.linalg.norm(along) < 6:
        return
    normal = unit(np.array([-along[1], along[0]]))
    offsets = np.arange(-int(radius), int(radius)+1)
    lines = center + normal*offsets[:, None]
    rays = lines[None] + unit(along)[None, None]*np.arange(-2, 3)[:, None, None]
    values = cv2.remap(mask, rays.astype('float32'), None, cv2.INTER_LINEAR).mean(0)
    outside = values < .55
    mid = len(offsets)//2
    if outside[mid] or not outside[:mid].any() or not outside[mid:].any():
        return
    a = np.argmax(outside[mid::-1])
    b = np.argmax(outside[mid:])
    if min(a,b) < max(a,b)*.32:
        return
    return float(a+b-1)


def measure(samples, mask, uv, vis, p, camera, ratio, hidden):
    # Store dimensionless ratios so the same silhouette follows a height
    # calibration. Discard ambiguous, end-on and occluded cross sections.
    for name, j, k, indices in (
            ('upper', 3, 4, (12, 11, 14, 13)), ('forearm', 4, 5, (14, 13, 16, 15)),
            ('thigh', 0, 1, (24, 23, 26, 25)), ('shin', 1, 2, (26, 25, 28, 27))):
        for side in (0, 1):
            u, v = indices[side], indices[side+2]
            if min(vis[u],vis[v]) < .6 or hidden[2*j+side] or hidden[2*k+side]:
                continue
            a, b = p[j,side], p[k,side]
            length = np.linalg.norm(b-a)
            px = camera.project(a*.60+b*.40)[1]*ratio*length
            direction = uv[v]-uv[u]
            if px < 12 or np.linalg.norm(direction) < .6*px:
                continue
            width = diameter(mask, uv[u]+direction*.40, direction, .4*px)
            if width and .14 < width/px < .72:
                samples[name].append(width/px)
    pelvis, chest = p[0].mean(0), p[3].mean(0)
    start, end = uv[[23,24]].mean(0), uv[[11,12]].mean(0)
    length = np.linalg.norm(chest-pelvis)
    scale = camera.project(.5*(chest+pelvis))[1]*ratio
    if length < .2 or np.linalg.norm(end-start) < .65*length*scale:
        return
    # Convert the oblique silhouette of an elliptical trunk to its
    # approximate front width. A side view instead informs chest depth.
    broad = abs(camera.rotation[0] @ unit(p[3,1]-p[3,0]))
    for part, fraction in (('chest', .68), ('waist', .33)):
        width = diameter(mask, start+(end-start)*fraction, end-start, .68*length*scale)
        if not width:
            continue
        if broad > .65:
            factor = np.sqrt(broad**2 + .69**2*(1-broad**2))
            samples[part].append(width/(factor*length*scale))
        elif broad < .32 and part == 'chest':
            samples['depth'].append(width/(length*scale))


def pose_observation(img, camera, p, detector, samples, frame):
    c, scale = camera.project(head_region(p))
    foot, _ = camera.project(p[2].mean(0))
    width = max(1.6*scale, abs(c[1]-foot[1])+scale*.57)
    patch, left = crop(img, (c+foot)*.5, width, 384)
    result = detector.process(patch)
    if not result.pose_world_landmarks or not result.pose_landmarks:
        return
    lm = result.pose_landmarks.landmark
    xy = np.array([[v.x, v.y] for v in lm])
    vis = np.array([v.visibility for v in lm])
    uv = xy*width+left
    shoulders = uv[[11,12]].mean(0)
    if np.linalg.norm(shoulders-camera.project(p[3].mean(0))[0]) > scale*.21:
        return
    if result.segmentation_mask is not None:
        hidden = frame.get('unifiedOccluded',frame.get('occluded', [False]*14))
        measure(samples, result.segmentation_mask, xy*384, vis, p, camera, 384/width,
                hidden[:6]+hidden[8:])
    ears = uv[[7,8]].mean(0)
    if vis[0] < .55 or np.linalg.norm(ears-c) > .23*scale:
        return
    world = np.array([[v.x, v.y, v.z] for v in result.pose_world_landmarks.landmark]) @ camera.rotation
    across = unit(world[7]-world[8])
    forward = unit(world[0]-world[[7,8]].mean(0))
    up = unit(np.cross(forward, across))
    axes = np.stack([across,up,np.cross(across,up)], axis=1)
    pivot = ears + scale*.016*(camera.rotation@up)[:2]
    return axes, pivot, uv[0]/camera.size, (ears+uv[0])*.5


def plausible(axes):
    return axes[1,1] > .25 and axes[2,2] > .05 and np.linalg.det(axes) > .96


def filter_track(rows, times):
    """Smooth short gaps; longer gaps remain explicitly untracked."""
    indices = np.array([i for i,row in enumerate(rows) if row is not None])
    if len(indices) < 3:
        return [None]*len(rows)
    dt = np.median(np.diff(times))
    valid = np.zeros(len(rows), dtype=bool)
    valid[indices] = True
    for a,b in zip(indices,indices[1:]):
        if times[b]-times[a] <= .24:
            valid[a:b+1] = True
    out = [None]*len(rows)
    splits = np.flatnonzero(np.diff(indices)*dt > .24)+1
    for ids in np.split(indices, splits):
        if len(ids) < 2:
            continue
        sub = np.arange(ids[0],ids[-1]+1)
        values = np.array([np.r_[rows[i][0], rows[i][1]] for i in ids])
        samples = np.array([np.interp(times[sub],times[ids],v) for v in values.T])
        filtered = median_filter(samples, size=(1,3), mode='nearest')
        filtered = gaussian_filter1d(filtered, np.clip(.056/dt,.55,3), axis=1, mode='nearest')
        for i, sample in zip(sub, filtered.T):
            if not valid[i]:
                continue
            quat = Rotation.from_rotvec(sample[3:]).as_quat()
            head = dict(axis=unit(sample[:3]).round(6).tolist(), rotation=quat.round(6).tolist(),
                        source=rows[i][2] if rows[i] is not None else 'interpolated')
            if rows[i] is not None:
                head['nose'] = rows[i][3].round(6).tolist()
            out[i] = head
    return out


def extract(folder, motion):
    import mediapipe as mp
    frames = motion['frames']
    projection = motion.get('floorProjection')
    samples = {key:[] for key in ('upper','forearm','thigh','shin','chest','waist','depth','head')}
    if projection is None or len(frames)<3:
        return [None]*len(frames), {}
    rows = []
    camera = None
    cv2.setNumThreads(1)
    with mp.solutions.pose.Pose(static_image_mode=True, model_complexity=1,
            enable_segmentation=True,min_detection_confidence=.35) as detector, \
         mp.solutions.face_mesh.FaceMesh(static_image_mode=True,max_num_faces=1,
            min_detection_confidence=.4) as face:
        for f in frames:
            img = cv2.imread(str(folder/f"{f['index']}.jpg"))
            if img is None:
                rows.append(None)
                continue
            if camera is None:
                camera = Camera(projection, img.shape[1::-1])
            p = body(f)
            coarse = pose_observation(img, camera, p, detector, samples, f)
            fine = face_observation(img, camera, p, face, coarse[3] if coarse else None)
            source = 'pose'
            if fine and plausible(fine[0]):
                axes, pivot, height, nose = fine
                if coarse and plausible(coarse[0]):
                    if np.linalg.norm(pivot-coarse[1]) < camera.project(head_region(p))[1]*.10:
                        pivot = .65*pivot+.35*coarse[1]
                    else:
                        pivot = coarse[1]
                source = 'face'
                samples['head'].append(height/np.linalg.norm(p[3].mean(0)-p[0].mean(0)).clip(.2))
            elif coarse and plausible(coarse[0]):
                axes, pivot, nose, _ = coarse
            else:
                rows.append(None)
                continue
            # Lift the image displacement at the estimated head depth.
            # Keep a neck-length constraint instead of letting a bad crop
            # drag the head away from its shoulders.
            chest = p[3].mean(0)
            estimate = head_region(p)
            center, scale = camera.project(estimate)
            shift = camera.rotation.T @ np.r_[(pivot-center)/scale, 0.]
            direction = unit(estimate-chest+shift*.84)
            if direction[1] < -.1 or abs(direction[0]) > .8:
                rows.append(None)
                continue
            rows.append((direction, Rotation.from_matrix(axes).as_rotvec(),source,nose))
    shape = {}
    for name,values in samples.items():
        if len(values) >= max(6,len(frames)*.05):
            # Favor clean, narrower sections over overlapping silhouettes.
            shape[name] = round(float(np.percentile(values, 35 if name!='head' else 50)),4)
    return filter_track(rows, np.array([f['time'] for f in frames])), shape


if __name__ == '__main__':
    import sys
    folder = Path(sys.argv[1])
    motion = json.load(sys.stdin)
    heads, shape = extract(folder,motion)
    print(json.dumps(dict(heads=heads,shape=shape), allow_nan=False))
