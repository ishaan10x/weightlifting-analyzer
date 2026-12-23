import assert from 'node:assert/strict'
import test from 'node:test'
import { sample } from '../src/motion.ts'
import { recording } from '../src/recording.ts'
import { detectEvents, validMarks } from '../src/reference.ts'
import { detectReps, sliceRecording } from '../src/reps.ts'

const motion = Array.from({ length: 121 }, (_, i) => i / 30)

function clipAt(times, { missing = () => false, scale = 1, fps = 30 } = {}) {
  const frames = times.map((t, i) => ({
    index: 100 + i * 2,
    time: 3 + i / fps,
    visibility: missing(i) ? null : Array(14).fill(0.9),
    limbs: sample(t).limbs.map((l) =>
      Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.toArray().map((x) => x * scale)])),
    ),
  }))
  return recording('session', {
    title: 'Training session',
    model: '3D reconstruction',
    version: 1,
    fps,
    frames,
    comparison: { version: 1, fps, model: 'Comparison', frames },
  })
}

function checkRanges(clip, reps) {
  let previous = -1
  for (const { start, end, marks } of reps) {
    assert.ok(previous < start && start < end && end < clip.frames.length)
    assert.ok(validMarks(marks, clip.frames.length))
    assert.ok(marks.every((i) => i === null || (i >= start && i <= end)))
    assert.notEqual(marks[1], null)
    assert.notEqual(marks[3], null)
    previous = end
  }
}

test('separate snatches survive long setup holds, paused catches, and variable rest intervals', () => {
  const longSetup = Array(240).fill(0)
  const longCatch = [...motion.slice(0, 76), ...Array(90).fill(motion[75]), ...motion.slice(76)]
  const times = [
    ...longSetup,
    ...motion,
    ...Array(30).fill(4),
    ...longSetup,
    ...longCatch,
    ...Array(15).fill(0),
    ...motion,
  ]
  const clip = clipAt(times)
  const before = JSON.stringify(clip.frames)
  const reps = detectReps(clip.comparison)
  assert.equal(reps.length, 3)
  checkRanges(clip, reps)
  assert.ok(reps.every((rep) => rep.marks.every((m) => m !== null)))
  assert.ok(reps[0].start > 180)
  assert.ok(reps[1].marks[4] - reps[1].marks[3] > 80)
  assert.equal(JSON.stringify(clip.frames), before)
})

test('a single authored lift keeps its existing landmarks, including a clipped catch', () => {
  const clip = clipAt(motion)
  const reps = detectReps(clip.comparison)
  assert.equal(reps.length, 1)
  assert.deepEqual(reps[0].marks, detectEvents(clip.comparison))
  const partial = clipAt(motion.slice(36, 84))
  const detected = detectReps(partial.comparison)
  assert.equal(detected.length, 1)
  checkRanges(partial, detected)
  assert.equal(detected[0].marks[5], null)
  assert.ok(detected[0].marks[3] !== null)
})

test('an abandoned catch before a complete repetition never borrows its stand', () => {
  const clip = clipAt([...motion.slice(0, 80), ...Array(20).fill(0), ...motion])
  const reps = detectReps(clip.comparison)
  assert.equal(reps.length, 2)
  checkRanges(clip, reps)
  assert.equal(reps[0].marks[4], null)
  assert.equal(reps[0].marks[5], null)
  assert.notEqual(reps[1].marks[5], null)
})

test('stable poses, overhead squats, and absent evidence do not become snatches', () => {
  const overheadSquats = [
    ...Array(10).fill(4),
    ...motion.slice(77).reverse(),
    ...motion.slice(77),
    ...motion.slice(77).reverse(),
    ...motion.slice(77),
  ]
  for (const clip of [
    clipAt(Array(150).fill(0)),
    clipAt(Array(150).fill(4)),
    clipAt(overheadSquats),
    clipAt(motion, { missing: () => true }),
    clipAt(motion, { missing: (i) => i >= 50 && i <= 75 }),
    clipAt(motion.slice(0, 60)),
  ]) {
    assert.deepEqual(detectReps(clip.comparison), [])
  }
})

test('short gaps, irregular sampling, and body scale leave clear reps detectable', () => {
  const times = motion.filter((_, i) => i % 2 === 0)
  const clip = clipAt([...times, ...times], { missing: (i) => i % 13 === 5, scale: 1.8, fps: 15 })
  const reps = detectReps(clip.comparison)
  assert.equal(reps.length, 2)
  checkRanges(clip, reps)
})

test('slicing rebases both tracks while preserving source indices, paths and model metadata', () => {
  const clip = clipAt(motion, { missing: (i) => i === 20 })
  const before = JSON.stringify(clip)
  const part = sliceRecording(clip, 18, 26)
  assert.equal(part.name, clip.name)
  assert.equal(part.title, clip.title)
  assert.equal(part.model, clip.model)
  assert.equal(part.comparison.model, clip.comparison.model)
  assert.equal(part.frames.length, 9)
  assert.equal(part.missing, 1)
  assert.equal(part.frames[0].time, 0)
  assert.equal(part.frames[0].index, clip.frames[18].index)
  assert.equal(part.frames[8].src, clip.frames[26].src)
  assert.equal(part.frames[8].time, part.duration)
  assert.equal(part.nearest(-1), 0)
  assert.equal(part.nearest(900), 8)
  assert.equal(part.nearest(0.08), 2)
  assert.deepEqual(part.at(0.08), clip.frames[20].pose)
  assert.deepEqual(part.comparison.at(0.08), clip.comparison.frames[20].pose)
  assert.equal(JSON.stringify(clip), before)
  assert.equal(sliceRecording(clip, 2, 2).duration, 0)
  assert.equal(sliceRecording({ ...clip, comparison: undefined }, 18, 26).comparison, undefined)
  for (const [start, end] of [
    [-1, 2],
    [1, 0],
    [0, clip.frames.length],
    [0.5, 3],
  ])
    assert.throws(() => sliceRecording(clip, start, end), /frame range/)
})
