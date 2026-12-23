import test from 'node:test'
import assert from 'node:assert/strict'
import { sample, duration, fps, angle, joints, phases, phaseAt } from '../src/motion.ts'

function close(actual, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should be near ${expected}`)
}

test('limbs retain length throughout the lift and both hands stay on the shaft', () => {
  for (let frame = 0; frame <= duration * fps; frame++) {
    const pose = sample(frame / fps)
    for (const { ankle, knee, hip, shoulder, elbow, wrist } of pose.limbs) {
      close(hip.distanceTo(knee), 0.44)
      close(knee.distanceTo(ankle), 0.43)
      close(shoulder.distanceTo(elbow), 0.326)
      close(elbow.distanceTo(wrist), 0.355)
      close(wrist.y, pose.bar.y)
      close(wrist.z, pose.bar.z)
      close(Math.abs(wrist.x), 0.65)
    }
    for (const joint of joints) {
      const degrees = angle(pose, joint)
      assert.ok(degrees >= 0 && degrees <= 180)
    }
  }
})

test('plates start on the floor and the bar clears the lower legs during the pull', () => {
  close(sample(0).bar.y, 0.225, 0.001)
  for (let frame = 0; frame <= 1.7 * fps; frame++) {
    const { bar, limbs } = sample(frame / fps)
    const { ankle, knee } = limbs[0]
    const shin = knee.clone().sub(ankle).setX(0)
    const offset = bar.clone().sub(ankle).setX(0)
    const fraction = Math.max(0, Math.min(1, offset.dot(shin) / shin.lengthSq()))
    assert.ok(offset.addScaledVector(shin, -fraction).length() > 0.085)
  }
})

test('phase starts are inclusive, with overhead lockout at the catch and finish', () => {
  phases.forEach(({ start }, i) => assert.equal(phaseAt(start), i))
  assert.equal(phaseAt(duration), phases.length - 1)
  for (const t of [2.53, duration]) {
    const pose = sample(t)
    assert.ok(pose.bar.y > pose.chest.y + 0.35)
    close(angle(pose, 'Elbow'), 180, 0.001)
  }
  assert.ok(angle(sample(2.53), 'Knee') < angle(sample(duration), 'Knee'))
})
