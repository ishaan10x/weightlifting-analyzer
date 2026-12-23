"""Run with python -m unittest discover -s tests. No videos required."""
import unittest

import cv2
import numpy as np

from scripts.track_plate import _camera, _circle, _consistent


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
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from scripts.track_plate import track_plate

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
