import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3 } from 'three'
import { sample, angle } from '../src/motion.ts'
import { recording } from '../src/recording.ts'
import { measurements } from '../src/calibration.ts'
import { detectEvents } from '../src/reference.ts'
import {
  makeRecordedReference,
  recordedChoices,
  resolveRecordedReference,
} from '../src/recordedReference.ts'

const series = Array.from({ length: 121 }, (_, i) => i / 30)
const markers = [19, 58, 64, 76, 86, 114]
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-5, `${a} vs ${b}`)

function clipAt(name, times, { rate = 1, scale = 1, turn = 0, missing = -1, weak = -1 } = {}) {
  return recording(name, {
    version: 1,
    fps: 30 / rate,
    frames: times.map((t, i) => {
      const visibility = i === missing ? null : Array(14).fill(0.9)
      if (visibility && i === weak) visibility[13] = 0.1
      return {
        index: i + 20,
        time: 11 + (i / 30) * rate,
        visibility,
        limbs: sample(t).limbs.map((l) =>
          Object.fromEntries(
            Object.entries(l).map(([key, v]) => [
              key,
              v
                .clone()
                .multiplyScalar(scale)
                .applyAxisAngle(new Vector3(0, 1, 0), turn)
                .toArray(),
            ]),
          ),
        ),
      }
    }),
  })
}

test('recorded clock interpolates shared landmarks only and never extrapolates a partial catch', () => {
  const target = clipAt('target', series)
  const source = clipAt('source', series.slice(0, 84), { rate: 1.8 })
  const partial = [null, 57, null, 76, null, null]
  const ref = makeRecordedReference(target, markers, source, partial)
  assert.equal(ref.reason, null)
  close(ref.clock(target.frames[58].time), source.frames[57].time)
  close(ref.clock(target.frames[76].time), source.frames[76].time)
  const t = (target.frames[58].time + target.frames[76].time) / 2
  close(ref.clock(t), (source.frames[57].time + source.frames[76].time) / 2)
  assert.ok(ref.at(t))
  assert.equal(ref.clock(target.frames[57].time), null)
  assert.equal(ref.clock(target.frames[77].time), null)
  assert.equal(ref.at(target.duration), null)
  assert.ok(ref.limited(target.duration, 'Elbow', 0))
})

test('reference scales source motion to target bones, heading and ankle location without mutation', () => {
  const source = clipAt('source', series, { scale: 0.8, turn: 0.7 })
  const target = clipAt('target', series, { scale: 1.2, turn: -0.4 })
  const before = JSON.stringify([source.frames, target.frames])
  const ref = makeRecordedReference(target, markers, source, markers)
  const dims = measurements(target)
  for (const index of markers) {
    const time = target.frames[index].time
    const p = ref.at(time)
    assert.ok(p)
    close(p.chest.distanceTo(p.center), dims.torso)
    close(p.limbs[0].shoulder.distanceTo(p.limbs[1].shoulder), dims.shoulders)
    for (const [side, l] of p.limbs.entries()) {
      close(l.hip.distanceTo(l.knee), dims.thigh)
      close(l.knee.distanceTo(l.ankle), dims.shin)
      close(l.shoulder.distanceTo(l.elbow), dims.upper)
      close(l.elbow.distanceTo(l.wrist), dims.forearm)
      for (const joint of ['Knee', 'Elbow', 'Ankle'])
        close(angle(p, joint, side), angle(source.frames[index].pose, joint, side))
    }
    for (const axis of ['x', 'y', 'z']) {
      const sum = (pose) => pose.limbs.reduce((value, l) => value + l.ankle[axis], 0)
      close(sum(p), sum(target.frames[index].pose))
    }
    const across = (pose) => pose.limbs[1].shoulder.clone().sub(pose.limbs[0].shoulder).normalize()
    close(across(p).dot(across(target.frames[index].pose)), 1)
  }
  assert.equal(JSON.stringify([source.frames, target.frames]), before)
})

test('missing source or target poses produce a gap and source joint uncertainty stays side-specific', () => {
  const target = clipAt('target', series, { missing: 80 })
  const source = clipAt('source', series, { missing: 75, weak: 70 })
  const ref = makeRecordedReference(target, markers, source, markers)
  assert.equal(ref.at(target.frames[75].time), null)
  assert.equal(ref.clock(target.frames[75].time), null)
  assert.ok(ref.limited(target.frames[75].time, 'Knee', 0))
  assert.equal(ref.at(target.frames[80].time), null)
  assert.ok(ref.at(target.frames[70].time))
  assert.ok(ref.limited(target.frames[70].time, 'Elbow', 1))
  assert.equal(ref.limited(target.frames[70].time, 'Elbow', 0), false)
  assert.equal(ref.limited(target.frames[70].time, 'Knee', 1), false)
})

test('recorded comparisons with insufficient or invalid landmarks return a readable reason', () => {
  const clip = clipAt('clip', series)
  for (const marks of [
    [null, null, null, 76, null, null],
    [19, 19, null, null, null, null],
  ]) {
    const ref = makeRecordedReference(clip, markers, clip, marks)
    assert.ok(ref.reason)
    assert.equal(ref.clock(2.53), null)
    assert.equal(ref.at(2.53), null)
    assert.ok(ref.limited(2.53, 'Hip', 0))
  }
})

test('recorded choices allow another rep of the same set and use saved timing in its sliced clock', () => {
  const session = clipAt('set', [...series, ...Array(45).fill(0), ...series])
  const single = clipAt('single', series)
  const choices = recordedChoices([session, single], session, 0)
  assert.deepEqual(
    choices.map(({ choice }) => choice),
    [
      { name: 'set', rep: 1 },
      { name: 'single', rep: null },
    ],
  )
  assert.equal(recordedChoices([single], single, null).length, 0)
  const saved = [null, 10, 11, 12, 13, 14]
  const resolved = resolveRecordedReference([session], choices[0].choice, (slice) => {
    assert.ok(slice.frames[0].index > session.frames[121].index)
    assert.equal(slice.frames[0].time, 0)
    return saved
  })
  assert.deepEqual(resolved.marks, saved)
  assert.equal(resolved.clip.name, session.name)
  const full = resolveRecordedReference([single], choices[1].choice)
  assert.deepEqual(full.marks, detectEvents(single))
  assert.equal(resolveRecordedReference([single], { name: 'single', rep: 1 }), null)
  assert.equal(resolveRecordedReference([single], { name: 'missing', rep: null }), null)
})
