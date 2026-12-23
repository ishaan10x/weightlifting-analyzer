import assert from 'node:assert/strict'
import test from 'node:test'
import { sample, angle } from '../src/motion.ts'
import { recording } from '../src/recording.ts'
import { fitTrack } from '../src/calibration.ts'
import { events, detectEvents, validMarks, makeClock, makeReference } from '../src/reference.ts'

function recordingAt(times, missing = false) {
  return recording('reference-test', {
    version: 1,
    fps: 30,
    frames: times.map((t, i) => ({
      index: 30 + i,
      time: i / 30,
      visibility: missing ? null : Array(14).fill(0.9),
      limbs: sample(t).limbs.map((l) =>
        Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v.toArray()])),
      ),
    })),
  })
}
const series = Array.from({ length: 121 }, (_, i) => i / 30)
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)

test('a pre-lift stance does not mask extension and partial clips have no fabricated stand', () => {
  const full = recordingAt([...Array(15).fill(4), ...series])
  const marks = detectEvents(full)
  assert.ok(validMarks(marks, full.frames.length))
  assert.ok(marks.every((i) => i !== null))
  assert.ok(marks[1] > 65 && marks[1] < 80)
  const partial = recordingAt(series.slice(36, 84))
  const cut = detectEvents(partial)
  assert.equal(cut[5], null)
  assert.ok(cut[3] !== null)
})

test('no motion or absent poses leave the reference unset', () => {
  for (const track of [recordingAt(Array(75).fill(0)), recordingAt(series, true)]) {
    const marks = detectEvents(track)
    assert.ok(marks.every((i) => i === null))
    assert.equal(makeReference(track, marks).at(0.5), null)
  }
})
test('landmarks preserve the source clock through a pause without extending through release', () => {
  const track = recordingAt(series)
  const marks = [8, 26, 31, 43, 81, 100]
  const clock = makeClock(track, marks)
  for (const [i, v] of marks.entries()) close(clock(track.frames[v].time), events[i][1])
  close(clock(track.frames[62].time), (2.53 + 2.85) / 2)
  close(clock(4), 4)
  const lowered = recordingAt([...series.slice(0, 115), ...Array(6).fill(0)])
  const finish = makeClock(lowered, marks)
  assert.equal(finish(4), null)
  close(finish(3.75), 4)
  for (const m of [
    [0, 1, 1, 3, 4, 5],
    [2, null, 1, 3, 4, 5],
    [null, 1, 2, 3, 4, 121],
    [0, 1, 2, 3, 4, 5.1],
    [],
  ]) {
    assert.throws(() => makeClock(track, m), /frame order/)
  }
})
test('sample uses individual segment lengths and follows ankle midpoint without altering source data', () => {
  const track = fitTrack(recordingAt(series), {
    shoulders: 38,
    torso: 52,
    thigh: 45,
    shin: 39,
    upper: 32,
    forearm: 28,
  })
  const before = JSON.stringify(track.frames)
  const ref = makeReference(track, [19, 58, 64, 76, 86, 114])
  for (const t of [0, 0.8, 1.9, 2.15, 2.53, 3.5]) {
    const pose = ref.at(t)
    close(pose.chest.distanceTo(pose.center), 0.52)
    close(pose.limbs[0].shoulder.distanceTo(pose.limbs[1].shoulder), 0.38)
    for (const l of pose.limbs) {
      close(l.hip.distanceTo(l.knee), 0.45)
      close(l.knee.distanceTo(l.ankle), 0.39)
      close(l.shoulder.distanceTo(l.elbow), 0.32)
      close(l.elbow.distanceTo(l.wrist), 0.28)
    }
    for (const axis of ['x', 'z']) {
      const sum = (p) => p.limbs.reduce((s, l) => s + l.ankle[axis], 0)
      close(sum(pose), sum(track.at(t)))
    }
    close(angle(pose, 'Knee'), angle(sample(ref.clock(t)), 'Knee'))
  }
  assert.equal(JSON.stringify(track.frames), before)
})
