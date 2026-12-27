import { measurements } from './calibration.ts'
import type { Recording } from './recording.ts'
import type { Pose } from './motion.ts'

export type Shape = Partial<
  Record<'upper' | 'forearm' | 'thigh' | 'shin' | 'chest' | 'waist' | 'depth' | 'head', number>
>
export type HeadTrack = {
  axis: [number, number, number]
  rotation: [number, number, number, number]
  nose?: [number, number]
  source: 'face' | 'pose' | 'interpolated'
}
type Track = NonNullable<Recording['comparison']>
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

// One set of widths per clip. Blending with an anatomical prior limits the
// effect of loose clothes and merged silhouettes in a single camera view.
export function dimensions(clip: Track | undefined, sample: Pose) {
  const a = sample.limbs[0],
    b = sample.limbs[1]
  const m = clip
    ? measurements(clip)
    : {
        torso: sample.center.distanceTo(sample.chest),
        shoulders: a.shoulder.distanceTo(b.shoulder),
        upper: a.shoulder.distanceTo(a.elbow),
        forearm: a.elbow.distanceTo(a.wrist),
        thigh: a.hip.distanceTo(a.knee),
        shin: a.knee.distanceTo(a.ankle),
      }
  const shape = clip?.shape ?? {}
  const stature = clamp((m.torso + m.thigh + m.shin) / 1.38, 0.6, 1.45)
  const ratio = (key: keyof Shape, base: number, min: number, max: number) =>
    0.33 * base + 0.67 * clamp(shape[key] ?? base, min, max)
  const upper = (m.upper * ratio('upper', 0.385, 0.3, 0.53)) / 2
  const forearm = (m.forearm * ratio('forearm', 0.322, 0.26, 0.43)) / 2
  const thigh = (m.thigh * ratio('thigh', 0.465, 0.37, 0.58)) / 2
  const shin = (m.shin * ratio('shin', 0.317, 0.245, 0.385)) / 2
  const shoulderWidth = m.shoulders + upper * 1.13
  const chestWidth = clamp(
    m.torso * ratio('chest', 0.74, 0.59, 0.92),
    shoulderWidth * 0.68,
    shoulderWidth * 0.99,
  )
  const waistWidth = m.torso * ratio('waist', 0.59, 0.46, 0.82)
  const pelvisWidth = Math.max(waistWidth * 1.02, thigh * 2.94, 0.31 * stature)
  const depth = m.torso * ratio('depth', 0.49, 0.38, 0.65)
  const headHeight = clamp(
    ratio('head', 0.43, 0.36, 0.52) * m.torso,
    0.199 * stature,
    0.253 * stature,
  )
  return {
    upper,
    forearm,
    thigh,
    shin,
    shoulderWidth,
    chestWidth,
    waistWidth,
    pelvisWidth,
    depth,
    headHeight,
    stature,
  }
}
export type Build = ReturnType<typeof dimensions>
