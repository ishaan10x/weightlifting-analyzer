"""Visual evidence is grouped into colors without inferring disc counts."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import cv2
import numpy as np

from scripts.plate_appearance import estimate_plates


class PlateAppearanceTests(unittest.TestCase):
    def test_side_face_samples_bumper_material_instead_of_the_hub(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)
            frames = []
            for i in range(8):
                point = (105, 66 + 5*i)
                image = np.full((160, 240, 3), (182, 175, 166), dtype=np.uint8)
                cv2.circle(image, point, 33, (108, 58, 24), -1)
                cv2.circle(image, point, 14, (220, 221, 223), -1)
                cv2.imwrite(str(path / f'{i}.jpg'), image)
                frames.append({'index': i, 'plate': {
                    'pixel': list(point), 'score': .82, 'source': 'plate-circle',
                }})
            result = estimate_plates(path, frames)
        color, = result['colors']
        rgb = [int(color[j:j+2], 16) for j in (1, 3, 5)]
        self.assertGreater(rgb[2], rgb[0] + 45)
        self.assertEqual(result['widths'], [.095])

    def test_pairs_group_one_unresolved_stack_or_two_distinct_sleeve_bands(self):
        for distinct in (False, True):
            with self.subTest(distinct=distinct), TemporaryDirectory() as folder:
                path = Path(folder)
                frames = []
                for i in range(10):
                    y = 72 + 4*i
                    left, right = 125, 300
                    background = 163 + i % 3 * 14
                    image = np.full((180, 430, 3), background, dtype=np.uint8)
                    red = (36, 40, 158)
                    cv2.rectangle(image, (left-13, y-29), (left+12, y+29), red, -1)
                    cv2.rectangle(image, (right-13, y-29), (right+12, y+29),
                                  (34, 34, 34) if distinct else red, -1)
                    if distinct:
                        cv2.rectangle(image, (right-23, y-29), (right-14, y+29), red, -1)
                    cv2.line(image, (left-28, y), (right+28, y), (210, 212, 214), 2)
                    cv2.imwrite(str(path / f'{i}.jpg'), image)
                    frames.append({'index': i, 'plate': {
                        'pixel': [right, y], 'secondaryPixel': [left, y], 'score': .83,
                    }})
                result = estimate_plates(path, frames)
                self.assertEqual(len(result['colors']), 2 if distinct else 1)
                self.assertEqual(len(result['colors']), len(result['widths']))
                self.assertTrue(all(.04 <= width <= .24 for width in result['widths']))
                self.assertGreater(result['score'], .60)
                red, *others = result['colors']
                self.assertGreater(int(red[1:3], 16), int(red[5:7], 16) + 65)
                if distinct:
                    self.assertLess(int(others[0][1:3], 16), 60)

    def test_declines_blank_and_interpolated_observations(self):
        with TemporaryDirectory() as folder:
            path = Path(folder)
            frames = []
            image = np.full((175, 400, 3), 39, dtype=np.uint8)
            for i in range(8):
                cv2.imwrite(str(path / f'{i}.jpg'), image)
                frames.append({'index': i, 'plate': {
                    'pixel': [300, 65], 'secondaryPixel': [100, 65], 'score': .95,
                }})
            self.assertIsNone(estimate_plates(path, frames))
            for frame in frames:
                frame['plate']['interpolated'] = True
            self.assertIsNone(estimate_plates(path, frames))


if __name__ == '__main__':
    unittest.main()
