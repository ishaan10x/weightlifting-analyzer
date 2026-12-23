"""Run with python -m unittest discover -s tests. No videos required."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np

from scripts.track_plate import _camera, _circle, _consistent, track_plate


def observation(x):
    return {"center": [x, 1, 0], "pixel": [100*x, 200], "score": 0.8}


class PlateTests(unittest.TestCase):
    def test_looks_for_round_edges_and_rejects_blank_frames(self):
        gray = np.full((220, 290), 200, dtype=np.uint8)
        predicted = np.array([140, 96])
        self.assertIsNone(_circle(gray, predicted, 37))
        cv2.circle(gray, (138, 100), 37, 20, -1, cv2.LINE_AA)
        xy, score = _circle(gray, predicted, 37)
        self.assertLess(np.linalg.norm(xy - [138, 100]), 3)
        self.assertGreater(score, 0.55)

    def test_rejects_background_jump_and_only_bridges_brief_gaps(self):
        detections = [observation(i*.01) for i in range(24)]
        detections[5] = observation(1)
        detections[10:15] = [None]*5
        detections[-1] = None
        filtered = _consistent(detections)
        self.assertTrue(filtered[5]['interpolated'])
        self.assertAlmostEqual(filtered[5]['center'][0], .05)
        self.assertEqual(filtered[10:15], [None]*5)
        self.assertIsNone(filtered[-1])

    def test_oblique_camera_estimation_excludes_arms(self):
        K = np.array([[650., 0, 320], [0, 650, 180], [0, 0, 1]])
        points = np.random.default_rng(10).normal(size=(20, 12, 3))*.2
        R = cv2.Rodrigues(np.array([.15, .7, -.1]))[0]
        t = np.array([.2, -.1, 4.])
        pixels = (points @ R.T + t) @ K.T
        evidence = pixels / pixels[:, :, 2:]
        evidence[:, 8:, :2] = 0
        eye, fitted = _camera(points, evidence, K)
        np.testing.assert_allclose(fitted, R, atol=1e-5)
        np.testing.assert_allclose(eye, -R.T @ t, atol=1e-5)
        evidence[:, :, 2] = .1
        self.assertIsNone(_camera(points, evidence, K))


    def test_projected_plate_recovers_height_and_skips_edge_on_view(self):
        w, h = 512, 384
        K = np.array([[640., 0, w/2], [0, 640., h/2], [0, 0, 1]])
        names = ('hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist')
        heights = np.linspace(0.8, 1.5, 12)
        frames = []
        for i, y in enumerate(heights):
            limbs = []
            for side in (-1, 1):
                limbs.append(dict(hip=[side*.10, .9, 0], knee=[side*.16, .46, .13],
                                  ankle=[side*.2, .08, -.07], shoulder=[side*.19, 1.39, 0],
                                  elbow=[side*.29, 1.16, .18], wrist=[side*.38, y, .2]))
            frames.append(dict(index=i, limbs=limbs))
        xyz = np.array([[l[k] for k in names for l in f['limbs']] for f in frames])
        for azimuth in (0, .4, np.pi/2):
            # An upright camera looks from the athlete's side, oblique or front.
            c, s = np.cos(azimuth), np.sin(azimuth)
            R = np.array([[s, 0, -c], [0, -1, 0], [-c, 0, -s]])
            t = np.array([0, 1., 5.])
            projected = (xyz @ R.T + t) @ K.T
            obs = projected / projected[:, :, 2:]
            with TemporaryDirectory() as folder:
                for i, y in enumerate(heights):
                    p = K @ (R @ [.8, y, .2] + t)
                    im = np.full((h,w), 210, dtype=np.uint8)
                    center = tuple(np.round(p[:2] / p[2]).astype(int))
                    cv2.circle(im, center, round(640*.225/p[2]), 10, -1, cv2.LINE_AA)
                    cv2.imwrite(str(Path(folder)/f'{i}.jpg'), im)
                tracked = track_plate(Path(folder), frames, obs, (w,h))
            if azimuth == np.pi/2:
                self.assertFalse(any(tracked))
            else:
                self.assertTrue(all(tracked))
                np.testing.assert_allclose([m['center'][1] for m in tracked], heights, atol=.025)


    def test_tracks_two_silhouettes_over_varied_camera_angles(self):
        # Independently render cylinders of Olympic plate diameter, rather
        # than a front-view circle pasted onto an edge-on bar.
        w, h = 640, 480
        focal = np.hypot(w, h)
        K = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1]])
        names = ('hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist')
        y = np.linspace(.68, 1.25, 14)
        bar = np.stack([np.zeros_like(y), y, np.linspace(.16, .24, len(y))], axis=1)
        frames = []
        for i, (x, height, z) in enumerate(bar):
            limbs = []
            for side in (-1, 1):
                limbs.append(dict(hip=[side*.10, .9, 0], knee=[side*.16, .46, .13],
                                  ankle=[side*.2, .08, -.07], shoulder=[side*.19, 1.39, 0],
                                  elbow=[side*.29, 1.16, .18], wrist=[side*.49, height+.03, z-.025]))
            frames.append(dict(index=i, limbs=limbs))
        pts = np.array([[l[k] for k in names for l in f['limbs']] for f in frames])
        for yaw, pitch in ((90, 0), (45, 0), (0, 12), (180, 0), (225, 18)):
            with self.subTest(yaw=yaw, pitch=pitch):
                c, sn = np.cos(np.deg2rad(yaw)), np.sin(np.deg2rad(yaw))
                cp, sp = np.cos(np.deg2rad(pitch)), np.sin(np.deg2rad(pitch))
                R = np.array([[c, 0, -sn], [sn*sp, -cp, c*sp], [-sn*cp, -sp, -c*cp]])
                eye = np.array([5*sn*cp, 1+5*sp, 5*c*cp])

                def pixels(points):
                    q = (points-eye) @ R.T @ K.T
                    return q[..., :2] / q[..., 2:]

                obs = np.concatenate([pixels(pts), np.ones_like(pts[..., :1])], axis=2)
                # Resized previews use smaller coordinates than pose evidence.
                scale = .75
                with TemporaryDirectory() as folder:
                    for i, center in enumerate(bar):
                        im = np.full((round(h*scale),round(w*scale)), 210, dtype=np.uint8)
                        ends = center + [[-1.1, 0, 0], [1.1, 0, 0]]
                        xy = np.round(pixels(ends)*scale).astype(int)
                        cv2.line(im, tuple(xy[0]), tuple(xy[1]), 95, 2, cv2.LINE_AA)
                        for side in (-1, 1):
                            around = np.arange(64)*2*np.pi/64
                            yz = np.stack([np.zeros(64), .225*np.cos(around), .225*np.sin(around)], axis=1)
                            extent = np.array([[side*.8-.05,0,0],[side*.8+.05,0,0]])
                            shell = center + yz[None] + extent[:,None]
                            hull = cv2.convexHull(np.round(pixels(shell.reshape(-1,3))*scale).astype(np.int32))
                            cv2.fillConvexPoly(im,hull,25,cv2.LINE_AA)
                        cv2.imwrite(str(Path(folder)/f'{i}.jpg'), im)
                    tracked = track_plate(Path(folder), frames, obs, (w,h))
                measured = [(i, match) for i, match in enumerate(tracked) if match and not match.get('interpolated')]
                self.assertGreaterEqual(len(measured), 12)
                np.testing.assert_allclose([m['center'][1] for _, m in measured],
                                           bar[[i for i, _ in measured],1], atol=.046)
                for i, match in measured:
                    centers = pixels(bar[i]+[[-.8,0,0],[.8,0,0]])*scale
                    self.assertLess(np.linalg.norm(centers-match['pixel'], axis=1).min(), 4)
                    if yaw != 90:
                        self.assertEqual(match['source'], 'plate-pair')
                        self.assertLess(np.linalg.norm(centers-match['secondaryPixel'], axis=1).min(), 4)
                        self.assertGreater(np.linalg.norm(np.subtract(match['pixel'],match['secondaryPixel'])), 55)

    def test_edge_on_requires_two_independent_supported_rims(self):
        w, h = 512, 384
        K = np.array([[640., 0, w/2], [0, 640., h/2], [0, 0, 1]])
        names = ('hip', 'knee', 'ankle', 'shoulder', 'elbow', 'wrist')
        frames = []
        for i, height in enumerate(np.linspace(.8, 1.1, 12)):
            frames.append(dict(index=i,limbs=[
                dict(hip=[side*.11,.9,0], knee=[side*.16,.46,.13], ankle=[side*.2,.08,-.07],
                     shoulder=[side*.19,1.39,0], elbow=[side*.29,1.16,.18], wrist=[side*.4,height,.2])
                for side in (-1,1)]))
        pts = np.array([[l[k] for k in names for l in f['limbs']] for f in frames])
        R = np.diag([1.,-1.,-1.])
        eye = np.array([0.,1.,5.])

        def pixels(points):
            q = (points-eye) @ R.T @ K.T
            return q[..., :2]/q[..., 2:]

        obs = np.concatenate([pixels(pts), np.ones_like(pts[..., :1])], axis=2)
        for distractor in ('single rim', 'long beams', 'bar alone', 'missing wrists'):
            with self.subTest(distractor=distractor), TemporaryDirectory() as folder:
                evidence = obs.copy()
                if distractor == 'missing wrists':
                    evidence[:, -2:, 2] = .1
                for i, joints in enumerate(pts):
                    im = np.full((h,w),200,dtype=np.uint8)
                    center = joints[-2:].mean(0)
                    ends = np.round(pixels(center+np.array([[-.8,0,0],[.8,0,0]]))).astype(int)
                    cv2.line(im,tuple(ends[0]),tuple(ends[1]),30,3,cv2.LINE_AA)
                    for k,(x,y) in enumerate(ends):
                        if distractor == 'long beams':
                            cv2.rectangle(im,(x-8,0),(x+8,h-1),20,-1)
                        elif distractor == 'missing wrists' or (distractor == 'single rim' and k == 0):
                            cv2.rectangle(im,(x-8,y-30),(x+8,y+30),20,-1)
                    cv2.imwrite(str(Path(folder)/f'{i}.jpg'),im)
                self.assertFalse(any(track_plate(Path(folder),frames,evidence,(w,h))))
