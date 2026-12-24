import assert from 'node:assert/strict'
import test from 'node:test'
import { recording, limited } from '../src/recording.ts'
import { sample, angle } from '../src/motion.ts'

function frame(index, time) {
  const limbs = sample(2.53).limbs.map((l) =>
    Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.toArray()])),
  )
  return { index, time, limbs, visibility: index === 21 ? null : Array(14).fill(0.8) }
}

test('nearest recorded frame uses the source clock, preserving gaps and original indices', () => {
  const clip = recording('test', {
    version: 1,
    fps: 30,
    frames: [frame(20, 7), frame(21, 7.03), frame(22, 7.12)],
  })
  assert.equal(clip.nearest(-1), 0)
  assert.equal(clip.frames[clip.nearest(0.06)].index, 21)
  assert.equal(clip.nearest(0.08), 2)
  assert.equal(clip.nearest(500), 2)
  assert.equal(clip.missing, 1)
  assert.equal(clip.frames[0].src, '/local-clips/test/20.jpg')
  assert.equal(angle(clip.at(0.06), 'Knee'), angle(sample(2.53), 'Knee'))
  assert.throws(() => recording('bad', { version: 1, frames: [frame(20, 7), frame(21, 7)] }))
})

test('hidden left wrist affects left elbow visibility only', () => {
  const scores = Array(14).fill(1)
  scores[13] = 0.1
  assert.ok(limited(scores, 'Elbow', 1))
  assert.ok(!limited(scores, 'Elbow', 0))
  assert.ok(!limited(scores, 'Hip', 1))
  assert.ok(limited(null, 'Knee', 0))
})

test('two estimates share one source clock and preview without sharing joints', () => {
  const a = [frame(20, 7), frame(21, 7.03)]
  const b = structuredClone(a)
  b[0].limbs[0].wrist[0] += 0.2
  const motion = {
    version: 1,
    fps: 30,
    model: 'Example',
    frames: a,
    comparison: { version: 1, fps: 30, frames: b },
  }
  const clip = recording('a', motion, '/analysis/a')
  assert.equal(clip.model, 'Example')
  assert.equal(clip.comparison.model, 'MediaPipe')
  assert.equal(clip.frames[0].src, '/analysis/a/20.jpg')
  assert.equal(clip.comparison.frames[0].src, clip.frames[0].src)
  assert.notEqual(clip.at(0).limbs[0].wrist.x, clip.comparison.at(0).limbs[0].wrist.x)
  b[0].time -= 0.02
  assert.throws(() => recording('a', motion), /synchronized/)
  b[0].time = 7
  b[1].index = 22
  assert.throws(() => recording('a', motion), /synchronized/)
})

test('invalid positions or evidence never reach the renderer', () => {
  for (const mutate of [
    (f) => {
      f.limbs[1].hip[0] = NaN
    },
    (f) => {
      f.limbs.pop()
    },
    (f) => {
      f.visibility.pop()
    },
    (f) => {
      f.visibility[0] = 1.2
    },
    (f) => {
      f.index = -1
    },
  ]) {
    const f = frame(20, 7)
    mutate(f)
    assert.throws(
      () => recording('bad', { version: 1, fps: 30, frames: [f, frame(21, 8)] }),
      /Invalid recording/,
    )
  }
})

test('optional video evidence is validated, complete and independent of raw poses', () => {
  const frames = [frame(1, 0), frame(2, 0.033)]
  for (const f of frames) {
    f.observations = Array.from({ length: 12 }, () => [0.2, 0.8])
    f.imageFit = structuredClone(f.limbs)
    f.imageFit[1].wrist[2] += 0.05
    f.plate = {
      center: [0, 1, 0.15],
      pixel: [42, 90],
      score: 0.85,
      secondaryPixel: [343, 91],
      source: 'plate-pair',
    }
  }
  const data = { version: 1, fps: 30, frames }
  const track = recording('test', data)
  const a = track.frames[0]
  assert.equal(a.observations.length, 12)
  assert.ok(Math.abs(a.imagePose.limbs[1].wrist.z - a.pose.limbs[1].wrist.z - 0.05) < 1e-8)
  assert.deepEqual(a.plate.secondaryPixel, [343, 91])
  for (const value of [
    { observations: [] },
    { imageFit: [{}] },
    { imageFit: undefined },
    { plate: { ...frames[0].plate, secondaryPixel: [1, Infinity] } },
  ]) {
    assert.throws(() =>
      recording('bad', { ...data, frames: [{ ...frames[0], ...value }, frames[1]] }),
    )
  }
})

test('estimated occlusion limits dependent angles without changing the detector evidence', () => {
  const hidden = Array.from({ length: 14 }, (_, i) => i === 13)
  const frames = [frame(0, 0), frame(1, 0.03)].map((f) => ({ ...f, occluded: hidden }))
  const motion = { version: 1, fps: 30, frames }
  const clip = recording('right', motion)
  assert.equal(clip.side, 0)
  const f = clip.frames[0]
  assert.equal(f.visibility[13], 0.8)
  assert.ok(limited(f.visibility, 'Elbow', 1, f.occluded))
  assert.ok(!limited(f.visibility, 'Elbow', 0, f.occluded))
  assert.ok(!limited(f.visibility, 'Knee', 1, f.occluded))
  for (const occluded of [[], Array(14).fill(1), null])
    assert.throws(() =>
      recording('bad', { ...motion, frames: [{ ...frames[0], occluded }, frames[1]] }),
    )
})
