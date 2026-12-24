import assert from 'node:assert/strict'
import test from 'node:test'
import { fitTrack, measurements } from '../src/calibration.ts'
import { recording } from '../src/recording.ts'
import { sample, angle } from '../src/motion.ts'

function example(plate) {
  const frames = [0, 0.03, 0.06].map((time, index) => {
    const pose = sample(2.53)
    return {
      index,
      time,
      visibility: Array(14).fill(0.8),
      plate,
      limbs: pose.limbs.map((l) =>
        Object.fromEntries(Object.entries(l).map(([name, v]) => [name, v.toArray()])),
      ),
    }
  })
  return recording('example', { version: 1, fps: 30, frames })
}

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b)
test('height and segment overrides scale the athlete without altering source or timestamps', () => {
  const track = example()
  const original = JSON.stringify(track.frames)
  const fitted = fitTrack(track, { height: 185, thigh: 46, upper: 31, forearm: 28 })
  const m = measurements(fitted)
  near(m.thigh, 0.46)
  near(m.upper, 0.31)
  near(m.forearm, 0.28)
  near(m.shin, (measurements(track).shin * 1.85) / measurements(track).height)
  assert.equal(fitted.frames[1].src, track.frames[1].src)
  assert.equal(fitted.frames[1].time, track.frames[1].time)
  assert.equal(fitted.at(0.029), fitted.frames[1].pose)
  assert.equal(JSON.stringify(track.frames), original)
  assert.ok(!fitted.frames[0].plate)
})
test('plate evidence steers the wrists without stretching arms or manufacturing lockout', () => {
  const base = sample(2.53)
  const center = base.bar.clone()
  center.z += 0.15
  const raw = example({ center: center.toArray(), pixel: [180, 80], score: 0.9 })
  for (const f of raw.frames) f.pose.limbs[0].elbow.z += 0.1
  const prior = measurements(raw)
  const fit = fitTrack(raw, { grip: 100, upper: 32, forearm: 29 })
  assert.ok(prior.forearm > 0)
  const dist = (p) => Math.abs(p.limbs[0].wrist.z - center.z)
  assert.ok(dist(fit.at(0)) < dist(raw.at(0)))
  for (const f of fit.frames) {
    assert.ok(angle(f.pose, 'Elbow', 0) < 179.99)
    for (const l of f.pose.limbs) {
      near(l.shoulder.distanceTo(l.elbow), 0.32)
      near(l.elbow.distanceTo(l.wrist), 0.29)
    }
    near(f.pose.bar.z, center.z)
  }
})
test('bad plate data cannot reach the camera or canvas', () => {
  const valid = { center: [0, 1, 0], pixel: [100, 200], score: 0.6 }
  for (const detail of [
    { score: 1.1 },
    { pixel: [NaN, 0] },
    { center: [1, 2] },
    { interpolated: 'yes' },
  ])
    assert.throws(() => example({ ...valid, ...detail }), /Invalid recording/)
})

function sideView(weakSide = 0) {
  const plate = { center: [0, 1.45, 0], pixel: [200, 100], score: 0.8 }
  const frames = Array.from({ length: 5 }, (_, index) => {
    const visibility = Array(14).fill(0.82)
    visibility[10 + weakSide] = 0.25
    visibility[12 + weakSide] = 0.3
    const limbs = [-1, 1].map((s, j) => ({
      hip: [s * 0.09, 0.47, 0],
      knee: [s * 0.14, 0.45, 0.3],
      ankle: [s * 0.15, 0.09, 0],
      toe: [s * 0.15, 0.05, 0.16],
      shoulder: [s * 0.15, j === weakSide ? 0.87 : 0.94, 0],
      elbow: [s * 0.35, j === weakSide ? 1.05 : 1.134, 0.03],
      wrist: j === weakSide ? [s * 0.56, 1.21, 0.08] : [s * 0.46, 1.37, 0],
    }))
    return { time: index / 30, index, plate, visibility, limbs }
  })
  return recording('test', { model: 'GVHMR', version: 1, fps: 30, frames })
}

test('bar contact can guide either weak arm while preserving bone lengths and source evidence', () => {
  for (const side of [0, 1]) {
    const input = sideView(side)
    const before = JSON.stringify(input.frames)
    const fitted = fitTrack(input, {})
    const f = fitted.frames[2]
    assert.equal(f.inferredArm, side)
    const limb = f.pose.limbs[side]
    const gap = Math.hypot(limb.wrist.y - f.pose.bar.y, limb.wrist.z - f.pose.bar.z)
    assert.ok(gap < 0.13)
    near(limb.shoulder.distanceTo(limb.elbow), measurements(input).upper)
    near(limb.elbow.distanceTo(limb.wrist), measurements(input).forearm)
    assert.equal(JSON.stringify(input.frames), before)
    const equal = sideView(side)
    for (const item of equal.frames) item.visibility.fill(0.82)
    const baseline = fitTrack(equal, {})
    assert.equal(baseline.frames[2].inferredArm, undefined)
    assert.deepEqual(baseline.frames[2].pose.limbs[1 - side], f.pose.limbs[1 - side])
    const old = baseline.frames[2].pose.limbs[side].wrist
    assert.ok(gap < Math.hypot(old.y - f.pose.bar.y, old.z - f.pose.bar.z))
  }
})

test('missing evidence, weak anchors and remote bars do not trigger inferred grips', () => {
  for (const change of [
    (f) => {
      f.plate = undefined
    },
    (f) => {
      f.visibility = null
    },
    (f) => f.visibility.fill(0.2),
    (f) => {
      f.plate = { ...f.plate, center: [0, 2.2, 0] }
    },
    (f) => {
      f.plate = { ...f.plate, score: 0.1 }
    },
  ]) {
    const clip = sideView()
    clip.frames.forEach(change)
    assert.ok(fitTrack(clip, {}).frames.every((f) => f.inferredArm === undefined))
  }
})

test('a short estimated grip does not create artificial flexion in nearly straight arms', () => {
  const base = sample(2.53)
  const center = base.bar.clone()
  center.x -= 0.12
  center.y -= 0.16
  center.z += 0.05
  const track = example({ center: center.toArray(), pixel: [180, 80], score: 0.95 })
  for (const f of track.frames) for (const l of f.pose.limbs) l.elbow.z += 0.03
  const before = JSON.stringify(track.frames)
  const m = measurements(track)
  for (const grip of [undefined, m.grip * 100]) {
    const fit = fitTrack(track, { grip })
    for (const f of fit.frames) {
      for (const [side, l] of f.pose.limbs.entries()) {
        assert.ok(angle(f.pose, 'Elbow', side) >= angle(track.at(0), 'Elbow', side) - 5.00001)
        near(l.shoulder.distanceTo(l.elbow), m.upper)
        near(l.elbow.distanceTo(l.wrist), m.forearm)
        const gap = Math.hypot(l.wrist.y - center.y, l.wrist.z - center.z)
        const old = track.at(0).limbs[side].wrist
        assert.ok(gap < Math.hypot(old.y - center.y, old.z - center.z))
        if (grip === undefined) assert.ok(gap < 0.08)
      }
    }
  }
  assert.equal(JSON.stringify(track.frames), before)
})

test('the image reconstruction remains opt-in when fitting arm motion', () => {
  const track = example()
  for (const f of track.frames) f.imagePose = sample(1.35)
  const before = JSON.stringify(track.frames)
  const regular = fitTrack(track, {})
  const image = fitTrack(track, {}, true)
  near(angle(regular.at(0), 'Knee'), angle(track.at(0), 'Knee'))
  near(angle(image.at(0), 'Knee'), angle(track.frames[0].imagePose, 'Knee'))
  assert.ok(Math.abs(angle(regular.at(0), 'Knee') - angle(image.at(0), 'Knee')) > 10)
  assert.equal(JSON.stringify(track.frames), before)
})

test('likely occlusion prevents strong hidden detections from anchoring the grip', () => {
  for (const side of [0, 1]) {
    const track = sideView(side)
    for (const f of track.frames) {
      f.visibility.fill(0.9)
      f.occluded = Array(14).fill(false)
      f.occluded[10 + side] = f.occluded[12 + side] = true
    }
    const result = fitTrack(track, {})
    assert.equal(result.frames[2].inferredArm, side)
    assert.equal(result.frames[2].visibility[12 + side], 0.9)
    for (const f of track.frames) f.occluded.fill(true)
    assert.equal(fitTrack(track, {}).frames[2].inferredArm, undefined)
  }
})

test('unified fit reassigns score and image pairs without changing raw data or the camera origin', async () => {
  const { unifiedTrack } = await import('../src/calibration.ts')
  const raw = example({ center: [0, 1, 0], pixel: [225, 270], score: 0.8 })
  raw.floorProjection = [
    [1, 0, 0.5],
    [0, 1, 0.5],
    [0, 0, 1],
  ]
  for (const f of raw.frames) {
    f.unifiedPose = { ...f.pose, bar: f.pose.bar.clone().setY(1.2) }
    f.unifiedSwaps = [false, false, false, false, false, true]
    f.observations = Array.from({ length: 12 }, (_, i) => [i / 12, 0])
    f.visibility[12] = 0.2
  }
  const solved = unifiedTrack(raw, {})
  assert.equal(solved.frames[0].visibility[13], 0.2)
  assert.equal(solved.frames[0].observations[11][0], 10 / 12)
  assert.equal(raw.frames[0].visibility[12], 0.2)
  assert.equal(raw.frames[0].pose.bar.y, 1)
  assert.equal(solved.at(0).bar.y, 1.2)
  const resized = unifiedTrack(raw, { height: 200 })
  near(resized.at(0).bar.y * resized.floorProjection[0][0], 1.2)
  near(angle(resized.at(0), 'Elbow'), angle(solved.at(0), 'Elbow'))
})
