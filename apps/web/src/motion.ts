import { Vector3 as V, MathUtils } from 'three'

// Seconds, metres, Y up, +Z forward. This is an authored example, not video data.
export const fps = 60
export const duration = 4
export const phases = [
  { name: 'Setup', start: 0 },
  { name: 'First pull', start: 0.65 },
  { name: 'Transition', start: 1.35 },
  { name: 'Second pull', start: 1.62 },
  { name: 'Turnover', start: 1.93 },
  { name: 'Catch', start: 2.28 },
  { name: 'Recovery', start: 2.85 },
]
export const phaseAt = (time: number) => phases.filter((p) => p.start <= time).length - 1
export const joints = ['Hip', 'Knee', 'Ankle', 'Elbow'] as const
export type Joint = (typeof joints)[number]
export const sides = [-1, 1] as const

// Time, pelvis height and depth, torso pitch, grip depth, arm elevation,
// stance half-width, foot rise. Elevation runs from -90 (down) to 90 (overhead).
const keys = [
  [0, 0.4934, -0.35, 61, 0.125, -90, 0.154, 0],
  [0.65, 0.4934, -0.35, 61, 0.125, -90, 0.154, 0],
  [1, 0.634, -0.39, 58, 0.119, -90, 0.154, 0],
  [1.35, 0.768, -0.307, 52, 0.11, -90, 0.154, 0],
  [1.62, 0.87, -0.09, 29, 0.105, -90, 0.154, 0],
  [1.83, 0.952, 0.015, -5, 0.146, -90, 0.154, 0.017],
  [1.93, 1.015, 0.042, -13, 0.184, -83, 0.154, 0.057],
  [2.035, 0.883, -0.055, -5, 0.28, -27, 0.19, 0.04],
  [2.12, 0.731, -0.132, 9, 0.291, 18, 0.218, 0.015],
  [2.21, 0.642, -0.177, 22, 0.147, 63, 0.226, 0],
  [2.28, 0.586, -0.192, 26, 0.034, 90, 0.226, 0],
  [2.53, 0.467, -0.228, 32, 0.012, 90, 0.226, 0],
  [2.85, 0.479, -0.222, 31, 0.014, 90, 0.226, 0],
  [3.24, 0.691, -0.184, 26, 0.018, 90, 0.226, 0],
  [3.79, 0.953, -0.012, 1, 0.014, 90, 0.226, 0],
  [4, 0.953, -0.012, 1, 0.014, 90, 0.226, 0],
]

// Shape-preserving cubic interpolation avoids overshooting at the catch.
function parameters(t: number) {
  const i = Math.max(0, keys.findIndex((k) => k[0] >= t) - 1)
  const a = keys[i],
    b = keys[i + 1],
    dt = b[0] - a[0]
  const u = (t - a[0]) / dt
  return a.map((value, j) => {
    const slope = (k: number) => (keys[k + 1][j] - keys[k][j]) / (keys[k + 1][0] - keys[k][0])
    function tangent(k: number) {
      if (!k || k === keys.length - 1) return 0
      const l = slope(k - 1),
        r = slope(k)
      return l * r > 0 ? (2 * l * r) / (l + r) : 0
    }
    return (
      value +
      (b[j] - value) * u * u * (3 - 2 * u) +
      dt * u * (1 - u) * ((1 - u) * tangent(i) - u * tangent(i + 1))
    )
  })
}

// Two-link inverse kinematics with a pole vector to pick the bend direction.
function hinge(a: V, b: V, upper: number, lower: number, pole: V) {
  const axis = b.clone().sub(a)
  const d = axis.length()
  axis.normalize()
  const along = (upper ** 2 - lower ** 2 + d * d) / (2 * d)
  const bend = pole.addScaledVector(axis, -axis.dot(pole)).normalize()
  return a
    .clone()
    .addScaledVector(axis, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, upper ** 2 - along ** 2)))
}

export function sample(time: number) {
  const [, y, z, pitch, barZ, elevation, stance, rise] = parameters(
    MathUtils.clamp(time, 0, duration),
  )
  const tilt = MathUtils.degToRad(pitch)
  const up = new V(0, Math.cos(tilt), Math.sin(tilt))
  const center = new V(0, y, z)
  const chest = center.clone().addScaledVector(up, 0.53)
  const grip = 0.65,
    shoulderWidth = 0.216
  const reach = Math.sqrt(0.681 ** 2 - (grip - shoulderWidth) ** 2 - (barZ - chest.z) ** 2)
  const bar = new V(0, chest.y + reach * Math.sin(MathUtils.degToRad(elevation)), barZ)
  const limbs = sides.map((s) => {
    const ankle = new V(s * stance, 0.094 + rise, 0)
    const toe = new V(s * (stance + 0.062), 0.045 + Math.max(0, rise - 0.04), 0.16)
    const hip = center.clone().setX(0.096 * s)
    const knee = hinge(hip, ankle, 0.44, 0.43, new V(s * 0.46, 0, 1))
    const shoulder = chest.clone().setX(shoulderWidth * s)
    const wrist = bar.clone().setX(grip * s)
    const elbow = hinge(shoulder, wrist, 0.326, 0.355, new V(s * 0.65, 0.38, -1))
    return { ankle, hip, knee, shoulder, wrist, elbow, toe }
  })
  return { center, chest, bar, limbs, tilt }
}
export type Pose = ReturnType<typeof sample>

export function jointPoints(pose: Pose, joint: Joint, side = 1): [V, V, V] {
  const { hip, knee, ankle, shoulder, toe, wrist, elbow } = pose.limbs[side]
  switch (joint) {
    case 'Hip':
      return [shoulder, hip, knee]
    case 'Knee':
      return [hip, knee, ankle]
    case 'Ankle':
      return [knee, ankle, toe]
    case 'Elbow':
      return [shoulder, elbow, wrist]
  }
}

export function angle(pose: Pose, joint: Joint, side = 1) {
  const [a, b, c] = jointPoints(pose, joint, side)
  return MathUtils.radToDeg(a.clone().sub(b).angleTo(c.clone().sub(b)))
}
