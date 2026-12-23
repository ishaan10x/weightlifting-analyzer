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
