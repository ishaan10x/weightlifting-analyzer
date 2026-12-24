"""Geometry fixtures for fixed-camera occlusion. No videos required."""
import unittest

import numpy as np

from scripts.occlusion import JOINTS, occlusion_flags

SIZE = (640, 480)


def scene(yaw, pitch=0):
    frames = []
    for i in range(12):
        z = (i-6)*.02
        y = np.sin(i*.35)*.08
        limbs = [dict(hip=[s*.14, .9+y, z], knee=[s*.18, .46+y, z+.15],
                      ankle=[s*.19, .09, z-.06], shoulder=[s*.2, 1.39+y, z],
                      elbow=[s*.28, 1.19+y, z+.12], wrist=[s*.39, 1.09+y, z+.19])
                 for s in (-1, 1)]
        frames.append(dict(index=i, time=i/30, limbs=limbs, visibility=[.9]*14))
    xyz = np.array([[l[k] for k in JOINTS for l in f['limbs']] for f in frames])
    c, s = np.cos(np.deg2rad(yaw)), np.sin(np.deg2rad(yaw))
    cp, sp = np.cos(np.deg2rad(pitch)), np.sin(np.deg2rad(pitch))
    R = np.array([[c, 0, -s], [s*sp, -cp, c*sp], [-s*cp, -sp, -c*cp]])
    K = np.array([[800., 0, 320], [0, 800., 240], [0, 0, 1]])
    projected = (xyz @ R.T + [0, .85, 5]) @ K.T
    obs = projected / projected[:, :, 2:]
    obs[:, :, 2] = .9
    return frames, obs


class OcclusionTests(unittest.TestCase):
    def test_side_and_reversed_cameras_swap_the_occluded_leg(self):
        for yaw, pitch, far in ((90, 0, 0), (270, 0, 1), (90, 8, 0), (270, -8, 1)):
            with self.subTest(yaw=yaw, pitch=pitch):
                frames, obs = scene(yaw, pitch)
                original = obs.copy()
                flags = occlusion_flags(frames, obs, SIZE)
                self.assertTrue(all(mask is not None for mask in flags))
                self.assertGreaterEqual(sum(mask[2+far] for mask in flags), 8)
                self.assertFalse(any(mask[2+1-far] for mask in flags))
                self.assertTrue(all(len(mask) == 14 and not any(mask[6:8]) for mask in flags))
                self.assertTrue(all(type(v) is bool for mask in flags for v in mask))
                np.testing.assert_array_equal(obs, original)

    def test_front_view_has_no_artificial_near_far_side(self):
        for yaw in (0, 180):
            frames, obs = scene(yaw)
            flags = occlusion_flags(frames, obs, SIZE)
            self.assertTrue(all(mask is not None and not any(mask) for mask in flags))

    def test_unknown_camera_or_frame_and_isolated_evidence(self):
        frames, obs = scene(90)
        self.assertEqual(occlusion_flags(frames, np.zeros_like(obs), SIZE), [None]*len(frames))
        self.assertEqual(occlusion_flags(frames, obs, (0, 480)), [None]*len(frames))
        frames[4]['visibility'] = None
        self.assertIsNone(occlusion_flags(frames, obs, SIZE)[4])
        for i in range(2, len(frames), 3):
            frames[i]['visibility'] = None
        flags = occlusion_flags(frames, obs, SIZE)
        self.assertFalse(any(any(mask) for mask in flags if mask is not None))

    def test_only_observed_near_plate_can_shield_a_joint(self):
        frames, obs = scene(90)
        for frame in frames:
            ankle = frame['limbs'][1]['ankle']
            frame['plate'] = dict(center=[0, ankle[1], ankle[2]], pixel=[320, 240],
                                  score=.85, source='plate-circle')
        flags = occlusion_flags(frames, obs, SIZE)
        self.assertTrue(all(mask[5] for mask in flags))
        for frame in frames:
            frame['plate']['interpolated'] = True
        flags = occlusion_flags(frames, obs, SIZE)
        self.assertFalse(any(mask[5] for mask in flags))


if __name__ == '__main__':
    unittest.main()
