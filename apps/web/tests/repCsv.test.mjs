import test from 'node:test'
import assert from 'node:assert/strict'
import { sample } from '../src/motion.ts'
import { recording } from '../src/recording.ts'
import { fitTrack } from '../src/calibration.ts'
import { repCsv } from '../src/repCsv.ts'

function fixture() {
  const limbs = sample(1).limbs.map((l) =>
    Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.toArray()])),
  )
  return recording('private name', {
    version: 1,
    fps: 30,
    frames: [
      {
        index: 42,
        time: 7,
        limbs,
        visibility: Array(14).fill(0.9),
        plate: {
          center: [1, 2, 3],
          pixel: [4, 5],
          secondaryPixel: [6, 7],
          score: 0.8,
          source: 'plate-pair',
        },
      },
      { index: 43, time: 7.1, limbs, visibility: null },
    ],
  })
}

test('exports stable bilateral measurements, evidence and missing values', () => {
  const clip = fixture()
  const lines = repCsv({ frames: clip.frames, mode: 'raw' }).trimEnd().split('\r\n')
  const headers = lines[0].split(',')
  const first = Object.fromEntries(headers.map((h, i) => [h, lines[1].split(',')[i]]))
  const second = Object.fromEntries(headers.map((h, i) => [h, lines[2].split(',')[i]]))
  assert.equal(new Set(headers).size, headers.length)
  assert.equal(first.source_frame_index, '42')
  assert.equal(first.rep_time_s, '0')
  assert.equal(first.mode, 'raw')
  assert.equal(first.plate_source, 'plate-pair')
  assert.equal(first.bar_y_m, '2')
  assert.equal(first.secondary_plate_x_px, '6')
  assert.equal(first.hip_right_limited, '0')
  assert.ok(Number(first.knee_left_deg) > 0)
  assert.equal(second.hip_right_limited, '1')
  assert.equal(second.hip_right_score, '')
  assert.equal(second.bar_x_m, '')
  assert.ok(!lines.join('').includes('private name'))
})
test('accepts fitted frame types and identifies image refinement', () => {
  const clip = fitTrack(fixture(), {})
  const csv = repCsv({ frames: clip.frames, mode: 'image' })
  assert.match(csv, /,image,/)
  assert.equal(csv.split('\r\n')[0].split(',').length, csv.split('\r\n')[1].split(',').length)
})

test('preserves scores while exporting geometric occlusion separately', () => {
  const clip = fixture()
  clip.frames[0].occluded = Array(14).fill(false)
  clip.frames[0].occluded[0] = true
  const [header, row, missing] = repCsv({ frames: clip.frames, mode: 'fitted' }).split('\r\n')
  const names = header.split(',')
  const values = row.split(',')
  const absent = missing.split(',')
  const get = (key) => values[names.indexOf(key)]
  assert.equal(get('hip_right_score'), '0.9')
  assert.equal(get('hip_right_occluded'), '1')
  assert.equal(get('hip_left_occluded'), '0')
  assert.equal(get('hip_right_limited'), '1')
  assert.equal(absent[names.indexOf('hip_right_occluded')], '')
})
