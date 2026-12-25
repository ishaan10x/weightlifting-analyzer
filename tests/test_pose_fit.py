"""Validate fixed-camera refinement without model weights or athlete data."""
import unittest
import numpy as np
import cv2

from scripts.pose_fit import refine_pose, fit_limbs, JOINTS


def fixture():
    # A synthetic, non-planar moving figure in front of an oblique camera.
    pts = np.array([[x*s, y, z] for x, y, z in (
        (.10,.8,0), (.17,.45,.20), (.18,.07,0),
        (.18,1.25,.02), (.30,1.45,.15), (.42,1.65,.12)
    ) for s in (-1,1)], dtype=float)
    p = np.tile(pts, (20,1,1))
    p[:, :2, 1] += np.linspace(-.05,.05,len(p))[:,None]
    p[:, -2:, 2] += np.sin(np.linspace(0,np.pi,len(p)))[:,None]*.09
    R = cv2.Rodrigues(np.array([.08,.68,-.12]))[0]
    q = p @ R.T + [0,-.8,4.]
    obs = np.ones_like(p)
    obs[:,:,:2] = q[:,:,:2]/q[:,:,2:]*800+[320,240]
    return p, obs


class FitTests(unittest.TestCase):
    def test_clean_observations_reduce_a_noisy_wrist_error_and_keep_the_pelvis(self):
        p, obs = fixture()
        noisy = p.copy()
        noisy[:,10,0] += .11
        noisy[:,10,1] += .055
        original = noisy.copy()
        q = refine_pose(noisy,obs,(640,480))
        self.assertIsNotNone(q)
        np.testing.assert_array_equal(noisy, original)
        np.testing.assert_allclose(q[:,:2].mean(1), p[:,:2].mean(1), atol=1e-7)
        self.assertLess(np.linalg.norm(q[:,10]-p[:,10]), np.linalg.norm(noisy[:,10]-p[:,10]))

    def test_missing_or_unreliable_measurements_fall_back(self):
        p, obs = fixture()
        for bad in [np.zeros_like(obs), np.full_like(obs, np.nan)]:
            self.assertIsNone(refine_pose(p,bad,(640,480)))
        self.assertIsNone(refine_pose(p[:2],obs[:2],(640,480)))
        self.assertIsNone(refine_pose(p,obs,(640,0)))
        with self.assertRaises(ValueError):
            refine_pose(p,obs[:4],(640,480))

    def test_zero_weight_detections_cannot_move_a_point(self):
        p, obs = fixture()
        obs[:, 11, 2] = 0
        other = obs.copy()
        other[:, 11, :2] = 10000
        np.testing.assert_allclose(refine_pose(p,obs,(640,480)),refine_pose(p,other,(640,480)))

    def test_foot_offset_is_preserved(self):
        p, obs = fixture()
        frames = []
        for row in p:
            limbs = []
            for i in range(2):
                limb = dict(zip(JOINTS,row[i::2].tolist()))
                limb['toe'] = (row[4+i] + [0,-.04,.15]).tolist()
                limbs.append(limb)
            frames.append({'limbs':limbs})
        result = fit_limbs(frames,obs,(640,480))
        for limbs in result:
            for l in limbs:
                np.testing.assert_allclose(np.subtract(l['toe'],l['ankle']),[0,-.04,.15],atol=2e-5)


class UnifiedTests(unittest.TestCase):
    def test_shared_lengths_hidden_evidence_and_floor(self):
        try:
            import torch
        except ImportError:
            self.skipTest('Optional local optimizer requires torch')
        from scripts.unified_fit import optimize_sequence
        points, obs = fixture()
        frames = []
        for i, p in enumerate(points):
            limbs = []
            for side in range(2):
                limb = dict(zip(JOINTS, p[side::2].tolist()))
                limb['toe'] = (p[4+side] + [0,-.04,.12]).tolist()
                limbs.append(limb)
            frames.append(dict(time=i/30, limbs=limbs, occluded=[False]*12+[True,False]))
        # The local model runs inference with gradients disabled.
        with torch.no_grad():
            obs[:, 10, :2] = [6000, 6000]
            result = optimize_sequence(frames, obs, (640, 480), 640)
        self.assertTrue(np.isfinite(result['floorProjection']).all())
        self.assertNotIn('unifiedBar', result['frames'][0])
        limbs = [f['unifiedFit'][0] for f in result['frames']]
        lengths = [np.linalg.norm(np.subtract(l['wrist'],l['elbow'])) for l in limbs]
        self.assertLess(np.ptp(lengths), .00004)
        self.assertLess(np.max(np.abs([l['wrist'] for l in limbs])), 2)
        self.assertIsNone(optimize_sequence(frames, obs*0, (640,480),640))

    def test_contact_during_plate_gap_requires_support_and_respects_release(self):
        from scripts.unified_fit import _bridge_contact
        seen = np.array([[.8, .9], [0., 0.], [0., 0.], [.7, .9]])
        gap = np.array([False, True, True, False])
        free = np.zeros_like(seen)
        support = np.ones_like(seen)
        support[1:3, 0] = 0
        times = np.arange(4)/30
        result = _bridge_contact(seen, gap, free, support, times)
        self.assertTrue(np.all((result[1:3, 0] > 0) & (result[1:3, 0] < .7)))
        for contact in (_bridge_contact(seen, gap, free, support*0, times),
                        _bridge_contact(seen, gap, free, support, times*2)):
            np.testing.assert_array_equal(contact, seen)
        free[2, 0] = 1
        support[2, 0] = 1
        result = _bridge_contact(seen, gap, free, support, times)
        self.assertTrue(np.all(result[1:3, 0] == 0))
        self.assertTrue(np.all(result[1:3, 1] > 0))
