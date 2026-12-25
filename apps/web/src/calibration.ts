import { Quaternion, Vector3 as V } from 'three'
import type { Pose } from './motion.ts'
import { visibleScores, type Recording } from './recording.ts'

export const fields = {
  height: ['Standing height', 90, 250],
  shoulders: ['Shoulder span', 15, 70],
  torso: ['Shoulder to hip', 20, 85],
  thigh: ['Hip to knee', 15, 75],
  shin: ['Knee to ankle', 15, 75],
  upper: ['Upper arm', 12, 60],
  forearm: ['Elbow to wrist', 12, 55],
  grip: ['Grip width', 25, 135],
} as const
export type Profile = Partial<Record<keyof typeof fields, number>>
type Track = NonNullable<Recording['comparison']>
type Arm = Pose['limbs'][number]
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const midpoint = (a: V, b: V) => a.clone().lerp(b, 0.5)
const along = (a: V, b: V, length: number) => b.clone().sub(a).setLength(length)
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

export function measurements(clip: Track, source: 'pose' | 'imagePose' | 'unifiedPose' = 'pose') {
  const poses = clip.frames.map((f) => f[source] ?? f.pose)
  const span = (a: keyof Arm, b: keyof Arm) =>
    median(poses.flatMap((p) => p.limbs.map((l) => l[a].distanceTo(l[b]))))
  const torso = median(poses.map((p) => p.center.distanceTo(p.chest)))
  const thigh = span('hip', 'knee'),
    shin = span('knee', 'ankle')
  // A side view can exaggerate wrist separation. Bound the width by a
  // robust estimate of the reach available at the observed shaft height.
  const upper = span('shoulder', 'elbow'),
    forearm = span('elbow', 'wrist')
  const reach = upper + forearm * 1.32 // approximate wrist-to-grip distance
  const spanAtBar = clip.frames
    .flatMap(({ plate }, index) => {
      const p = poses[index]
      if (!plate || plate.interpolated) return []
      const dy = p.bar.y - p.chest.y,
        dz = p.bar.z - p.chest.z
      const lateral = reach ** 2 - dy ** 2 - dz ** 2
      if (lateral < 0) return []
      return [p.limbs[0].shoulder.distanceTo(p.limbs[1].shoulder) + 2 * Math.sqrt(lateral)]
    })
    .sort((a, b) => a - b)
  const grip = median(poses.map((p) => p.limbs[0].wrist.distanceTo(p.limbs[1].wrist)))
  // A stature proxy only. Head and sole landmarks are unavailable.
  return {
    height: (torso + thigh + shin) / 0.81,
    torso,
    thigh,
    shin,
    shoulders: median(poses.map((p) => p.limbs[0].shoulder.distanceTo(p.limbs[1].shoulder))),
    upper,
    forearm,
    grip:
      spanAtBar.length >= 8 ? Math.min(grip, spanAtBar[Math.floor(spanAtBar.length * 0.2)]) : grip,
  }
}

// Rotate the observed bend plane toward the grip. Bound any change in reach
// so an unreachable target cannot turn a flexed elbow into a locked one.
function guideArm(l: Arm, goal: V, weight: number) {
  const a = l.shoulder.distanceTo(l.elbow),
    b = l.elbow.distanceTo(l.wrist)
  const prev = l.wrist.clone().sub(l.shoulder)
  const d = prev.length()
  if (Math.min(a, b, d) < 1e-5) return
  const target = l.wrist.clone().lerp(goal, weight).sub(l.shoulder)
  if (target.lengthSq() < 1e-8) return
  // Near extension, even a few centimetres of radial shortening can
  // manufacture tens of degrees of flexion. Bound it in joint-angle space.
  const bendAngle = Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1))
  const minimumAngle = Math.max(0, bendAngle - Math.PI / 36)
  const minimumReach = Math.sqrt(a * a + b * b - 2 * a * b * Math.cos(minimumAngle))
  const reach = clamp(
    d + weight * (goal.distanceTo(l.shoulder) - d),
    Math.max(Math.abs(a - b) + 1e-6, minimumReach),
    d + 0.55 * (a + b - d),
  )
  const axis = target.normalize()
  const q = new Quaternion().setFromUnitVectors(prev.normalize(), axis)
  const bend = l.elbow.clone().sub(l.shoulder).applyQuaternion(q)
  bend.addScaledVector(axis, -bend.dot(axis))
  if (bend.lengthSq() < 1e-10) {
    // A straight arm has no identifiable bend plane. Keep its original angle.
    l.elbow.sub(l.shoulder).applyQuaternion(q).add(l.shoulder)
    l.wrist.copy(l.shoulder).addScaledVector(axis, d)
    return
  }
  const x = (reach * reach + a * a - b * b) / (2 * reach)
  l.elbow
    .copy(l.shoulder)
    .addScaledVector(axis, x)
    .add(bend.setLength(Math.sqrt(Math.max(0, a * a - x * x))))
  l.wrist.copy(l.shoulder).addScaledVector(axis, reach)
}

// Detector peaks are evidence in the image, not probabilities of 3D accuracy.
// Look across a short time window so one noisy frame can't switch the anchor.
function armSupport(track: Track, index: number, side: number) {
  const current = track.frames[index]
  const values = track.frames
    .slice(Math.max(0, index - 2), index + 3)
    .filter((f) => f.visibility && Math.abs(current.time - f.time) < 0.1)
    .map((f) => {
      // A high detector score behind the athlete or a plate should not
      // make that arm the anchor for the other hand.
      const evidence = visibleScores(f)!
      return 0.5 * (evidence[10 + side] + evidence[12 + side])
    })
  return values.length ? median(values) : 0
}

function inferGrip(
  track: Track,
  index: number,
  limbs: Arm[],
  bar: V,
  grip: number,
  measured: boolean,
  scale: number,
) {
  const frame = track.frames[index]
  if (!frame.plate || !frame.visibility) return
  const support = [armSupport(track, index, 0), armSupport(track, index, 1)]
  const side = support[0] < support[1] ? 0 : 1
  const other = 1 - side
  const difference = support[other] - support[side]
  if (support[other] < 0.5 || support[side] > 0.59 || difference < 0.1) return
  const arm = limbs[side],
    anchor = limbs[other]
  const gap = (point: V) => Math.hypot(point.y - bar.y, point.z - bar.z)
  const sign = side === 0 ? -1 : 1
  // Require independent support for contact. Never follow a plate through
  // an obvious release, a crossed grip, or a long gap in plate detections.
  const original = frame.pose.limbs[other].wrist.clone().multiplyScalar(scale)
  if (
    gap(original) > 0.32 * scale ||
    gap(anchor.wrist) > 0.115 * scale ||
    sign * (bar.x - anchor.wrist.x) < 0.1 * scale ||
    sign * (arm.wrist.x - bar.x) < 0.08 * scale ||
    gap(arm.wrist) > 0.28 * scale ||
    (!frame.plate.interpolated && frame.plate.score < 0.5)
  )
    return

  // The ordinary grip correction can already resolve a weak arm. Retain
  // its inference flag when the independently supported anchor confirms it.
  const originalWeak = frame.pose.limbs[side].wrist.clone().multiplyScalar(scale)
  const originalGap = gap(originalWeak)
  if (gap(arm.wrist) <= 0.065 * scale && originalGap >= 0.12 * scale && originalGap <= 0.32 * scale)
    return side

  const confidence = clamp((difference - 0.08) / 0.16, 0, 1)
  const reach = arm.shoulder.distanceTo(arm.wrist)
  const radius = gap(arm.shoulder)
  const palm = Math.min(gap(arm.wrist), 0.115, 0.42 * arm.elbow.distanceTo(arm.wrist))
  if (radius > reach + palm || reach < 0.05) return
  const x = measured ? bar.x + (sign * grip) / 2 : 2 * bar.x - anchor.wrist.x
  // Project the wrist onto its reachable sphere. Along-shaft depth is
  // uncertain, so allow a modest shift only for an unmeasured grip.
  const maxAcross = Math.sqrt(Math.max(0, reach ** 2 - Math.max(0, radius - palm) ** 2))
  const across = clamp(x - arm.shoulder.x, -maxAcross, maxAcross)
  const targetX = arm.shoulder.x + across
  if (Math.abs(targetX - x) > (measured ? 0.001 : 0.16 * scale)) return
  const projectedReach = Math.sqrt(Math.max(0, reach ** 2 - across ** 2))
  const radial = bar.clone().sub(arm.shoulder).setX(0)
  const target = arm.shoulder
    .clone()
    .add(radial.setLength(Math.min(radius, projectedReach)))
    .setX(targetX)
  // Fade in this constraint as the hand moves out of reach.
  const need = clamp((gap(arm.wrist) - 0.065 * scale) / (0.055 * scale), 0, 1)
  if (need <= 0) return
  const weight = need * (0.85 + 0.15 * confidence)
  const candidate = { ...arm, wrist: arm.wrist.clone(), elbow: arm.elbow.clone() }
  guideArm(candidate, target, weight)
  if (gap(candidate.wrist) > gap(arm.wrist) + 1e-6) return
  arm.wrist.copy(candidate.wrist)
  arm.elbow.copy(candidate.elbow)
  return side
}

export function fitTrack(input: Track, profile: Profile, useImage = false, solveGrip = true) {
  const track =
    useImage && input.frames.every((f) => f.imagePose)
      ? { ...input, frames: input.frames.map((f) => ({ ...f, pose: f.imagePose! })) }
      : input
  const raw = measurements(track)
  const scale = profile.height && raw.height > 0.1 ? profile.height / 100 / raw.height : 1
  const size = (key: keyof Profile) => (profile[key] ? profile[key]! / 100 : raw[key] * scale)
  const frames = track.frames.map((frame, index) => {
    const p = frame.pose
    const center = p.center.clone().multiplyScalar(scale)
    const chest = center.clone().add(along(p.center, p.chest, size('torso')))
    const shoulderAxis = along(p.limbs[0].shoulder, p.limbs[1].shoulder, size('shoulders') / 2)
    const limbs = p.limbs.map((limb, j) => {
      const hip = limb.hip.clone().multiplyScalar(scale)
      const knee = hip.clone().add(along(limb.hip, limb.knee, size('thigh')))
      const ankle = knee.clone().add(along(limb.knee, limb.ankle, size('shin')))
      const toe = ankle.clone().add(limb.toe.clone().sub(limb.ankle).multiplyScalar(scale))
      const shoulder = chest.clone().addScaledVector(shoulderAxis, j ? 1 : -1)
      const elbow = shoulder.clone().add(along(limb.shoulder, limb.elbow, size('upper')))
      const wrist = elbow.clone().add(along(limb.elbow, limb.wrist, size('forearm')))
      return { hip, knee, ankle, toe, shoulder, elbow, wrist }
    })
    // Preserve the original mean ankle position, including during jumps.
    const delta = midpoint(p.limbs[0].ankle, p.limbs[1].ankle)
      .multiplyScalar(scale)
      .sub(midpoint(limbs[0].ankle, limbs[1].ankle))
    center.add(delta)
    chest.add(delta)
    limbs.forEach((l) => Object.values(l).forEach((v) => v.add(delta)))
    const bar = frame.plate
      ? new V(...frame.plate.center).multiplyScalar(scale)
      : midpoint(limbs[0].wrist, limbs[1].wrist)
    const grip = size('grip')
    const gap = bar.distanceTo(midpoint(limbs[0].wrist, limbs[1].wrist)) / scale
    const spanError = Math.abs(limbs[0].wrist.distanceTo(limbs[1].wrist) - grip) / scale
    const contact = clamp((0.65 - gap) / 0.22, 0, 1) * clamp((0.7 - spanError) / 0.28, 0, 1)
    if (solveGrip && (frame.plate || profile.grip) && contact > 0 && grip > 0.2) {
      limbs.forEach((l, j) => {
        const goal = bar.clone()
        goal.x += grip * (j ? 0.5 : -0.5)
        // The grip lies in the palm. Leave room between wrist and shaft,
        // preserving the observed reach whenever the hand could bridge it.
        if (frame.plate) {
          if (!profile.grip) {
            // A plate constrains the hand perpendicular to the shaft, but
            // leaves its along-shaft position uncertain. Relax the estimated
            // grip slightly if the current arm reach cannot bridge the gap
            // within a palm's length. Measured grip keeps its original target.
            const sign = j ? 1 : -1
            const reach = l.shoulder.distanceTo(l.wrist)
            const radial = Math.hypot(bar.y - l.shoulder.y, bar.z - l.shoulder.z)
            const nominal = goal.x - l.shoulder.x
            const radialReach = Math.sqrt(Math.max(0, reach * reach - nominal * nominal))
            const palm = 0.18 * size('forearm')
            const wanted = clamp(radialReach, Math.max(0, radial - palm), radial + palm)
            const across = Math.sqrt(Math.max(0, reach * reach - wanted * wanted))
            const targetX = l.shoulder.x + (Math.sign(nominal) || sign) * across
            const maxShift = 0.5 * size('forearm')
            const shifted = goal.x + clamp(targetX - goal.x, -maxShift, maxShift)
            goal.x = bar.x + sign * Math.max(0.1 * scale, sign * (shifted - bar.x))
          }
          const distance = goal.distanceTo(l.shoulder)
          const offset = clamp(distance - l.shoulder.distanceTo(l.wrist), 0, 0.32 * size('forearm'))
          if (distance > offset) goal.lerp(l.shoulder, offset / distance)
        }
        const visibility = frame.occluded?.[12 + j] ? 0 : (frame.visibility?.[12 + j] ?? 0)
        const strength = frame.plate
          ? frame.plate.interpolated
            ? 0.78
            : (1 - 0.12 * visibility) * clamp(frame.plate.score / 0.65, 0.8, 1)
          : 0.4
        guideArm(l, goal, strength * contact)
      })
    }
    const inferredArm = solveGrip
      ? inferGrip(track, index, limbs, bar, grip, !!profile.grip, scale)
      : frame.inferredArm
    const pose: Pose = { center, chest, limbs, bar, tilt: p.tilt }
    return { ...frame, pose, inferredArm }
  })
  return {
    ...track,
    frames,
    at: (time: number) => frames[track.nearest(time)].pose,
  }
}

// Reassign observations and their scores together only for the solved view.
// The upstream poses and detector values remain available for inspection.
export function unifiedTrack(input: Track, profile: Profile): Track {
  if (!input.frames.every((f) => f.unifiedPose)) return fitTrack(input, profile)
  const frames = input.frames.map((f) => {
    const pose = f.unifiedPose!
    const exchange = <T>(values: T[]) =>
      values.map((v, i) => {
        const pair = Math.floor(i / 2)
        const k = values.length === 14 && pair >= 3 ? pair - 1 : pair
        if (values.length === 14 && pair === 3) return v
        return f.unifiedSwaps?.[k] ? values[i ^ 1] : v
      })
    return {
      ...f,
      pose,
      visibility: f.visibility && exchange(f.visibility),
      observations: f.observations && exchange(f.observations),
      occluded: f.unifiedOccluded ?? f.occluded,
      plate: f.plate && { ...f.plate, center: pose.bar.toArray() },
    }
  })
  const track = { ...input, frames, at: (time: number) => frames[input.nearest(time)].pose }
  // The solver already enforces segment lengths and bar contact. Only
  // retarget when the lifter explicitly overrides the estimated dimensions.
  if (!Object.keys(profile).length) return track
  const adjusted = fitTrack(track, profile, false, !!profile.grip)
  const scale = profile.height ? profile.height / 100 / measurements(track).height : 1
  return {
    ...adjusted,
    floorProjection: track.floorProjection?.map(([x, z, t]) => [x / scale, z / scale, t]),
  }
}
