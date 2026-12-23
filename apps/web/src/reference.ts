import { Vector3 as V } from 'three'
import { duration, sample, type Pose } from './motion.ts'
import { measurements } from './calibration.ts'
import type { Recording } from './recording.ts'

type Track = NonNullable<Recording['comparison']>

// Times on the authored snatch. Each landmark can be associated with one
// source frame. Missing landmarks stay unset for incomplete recordings.
export const events = [
  ['Lift-off', 0.65],
  ['Extension', 1.93],
  ['Turnover', 2.12],
  ['Bottom', 2.53],
  ['Rise', 2.85],
  ['Stand', 3.79],
] as const
export type Marks = (number | null)[]
const mid = (a: V, b: V) => a.clone().lerp(b, 0.5)
const along = (a: V, b: V, d: number) => b.clone().sub(a).setLength(d)
function percentile(values: number[], q: number) {
  return values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)]
}

// Detect one snatch from the pull into an overhead squat. Use gravity and
// relative body positions so the same code works for all camera headings.
export function detectEvents(track: Track): Marks {
  const { frames } = track
  const empty = events.map(() => null)
  if (frames.length < 9 || track.duration < 0.45) return empty
  const { height, thigh, shin } = measurements(track)
  if (height < 0.1) return empty
  const series = frames.map(({ pose, visibility, plate }) => {
    const delta = plate
      ? pose.bar.y - pose.chest.y
      : mid(pose.limbs[0].wrist, pose.limbs[1].wrist).y - pose.chest.y
    const ankles = mid(pose.limbs[0].ankle, pose.limbs[1].ankle)
    const standing = (pose.center.y - ankles.y) / Math.max(0.001, thigh + shin)
    return { hip: pose.center.y / height, bar: delta / height, standing, ok: !!visibility }
  })
  const smooth = (key: 'hip' | 'bar' | 'standing') =>
    frames.map(({ time }, i) => {
      const window = series.slice(Math.max(i - 3, 0), i + 4)
      const nearby = window.filter(
        (p, j) => p.ok && Math.abs(frames[Math.max(i - 3, 0) + j].time - time) <= 0.1,
      )
      return nearby.length
        ? percentile(
            nearby.map((p) => p[key]),
            0.5,
          )
        : NaN
    })
  const hip = smooth('hip'),
    bar = smooth('bar'),
    standing = smooth('standing')
  // Find the largest drop from extension to a low, overhead position.
  let peak = -1,
    bottom = -1,
    high = -1,
    drop = 0.095
  for (let i = 0; i < frames.length; i++) {
    if (!series[i].ok) continue
    // Discard an upright pre-lift stance once the athlete bends to grip the bar.
    if (bar[i] < -0.08 && high >= 0 && hip[i] < hip[high] - 0.1) high = i
    if (bar[i] < 0.035 && (high < 0 || hip[i] > hip[high])) high = i
    if (high < 0 || !(bar[i] > 0.065)) continue
    const dt = frames[i].time - frames[high].time
    if (dt > 0.13 && dt < 2.6 && hip[high] - hip[i] > drop) {
      peak = high
      bottom = i
      drop = hip[high] - hip[i]
    }
  }
  if (peak < 1 || bottom < 0) return empty
  const usable = (i: number) => series[i].ok && Number.isFinite(hip[i])
  const first = (start: number, end: number, check: (i: number) => boolean) => {
    for (let i = start; i < end; i++) if (usable(i) && check(i)) return i
    return null
  }
  const low = hip[bottom]
  const firstLow = first(peak + 1, bottom, (i) => hip[i] <= low + 0.012 && bar[i] > 0.065) ?? bottom
  const overhead = first(peak + 1, firstLow, (i) => bar[i] > 0.06)
  const base = first(0, peak, (i) => bar[i] < -0.07 && hip[i] < hip[peak] - 0.12)
  let start = null
  if (base !== null) {
    const rest = percentile(hip.slice(base, peak).filter(Number.isFinite), 0.08)
    const moving = first(base, peak, (i) => hip[i] >= rest + 0.016)
    if (
      moving !== null &&
      moving > base &&
      frames[moving].time - frames[base].time >= 0.16 &&
      Math.abs(hip[base] - rest) < 0.01
    )
      start = moving
  }
  const rise = first(bottom + 1, frames.length, (i) => hip[i] > low + 0.018 && bar[i] > 0.055)
  const stand =
    rise === null
      ? null
      : first(rise + 1, frames.length, (i) => standing[i] >= 0.93 && bar[i] > 0.055)
  return [start, peak, overhead, firstLow, rise, stand]
}

export function validMarks(marks: Marks, count: number) {
  if (!Array.isArray(marks) || marks.length !== events.length) return false
  let last = -1
  for (const i of marks) {
    if (i === null) continue
    if (!Number.isSafeInteger(i) || i <= last || i >= count) return false
    last = i
  }
  return true
}

export function makeClock(track: Track, marks: Marks) {
  if (!validMarks(marks, track.frames.length)) throw Error('Landmarks must be in frame order')
  const anchors = marks.flatMap((index, i) =>
    index === null ? [] : [{ source: track.frames[index].time, ref: events[i][1], i }],
  )
  // Hold a completed lift while the hands are overhead. End the comparison
  // on a sustained drop, ignoring an isolated missed detection.
  const stand = marks[5]
  let release = Infinity
  if (stand !== null) {
    const finish = track.frames[stand].pose
    const clearance = 0.25 * Math.max(0.2, finish.chest.distanceTo(finish.center))
    let dropping: number | null = null
    for (const f of track.frames.slice(stand + 1)) {
      if (!f.visibility) continue
      if (f.pose.bar.y - f.pose.chest.y >= clearance) dropping = null
      else if (dropping === null) dropping = f.time
      else if (f.time - dropping >= 0.06) {
        release = dropping
        break
      }
    }
  }
  return (t: number): number | null => {
    if (!anchors.length) return null
    const first = anchors[0],
      last = anchors[anchors.length - 1]
    if (t < first.source) {
      const before = first.ref + t - first.source
      return first.i === 0 ? Math.max(0, before) : before < 0 ? null : before
    }
    for (let i = 1; i < anchors.length; i++) {
      const a = anchors[i - 1],
        b = anchors[i]
      if (t <= b.source) return a.ref + ((b.ref - a.ref) * (t - a.source)) / (b.source - a.source)
    }
    // Do not compare a post-lift release with a stationary overhead pose.
    const after = last.ref + (t - last.source)
    if (last.i === 5) return t < release ? Math.min(after, duration) : null
    if (last.i === 3) return Math.min(after, events[4][1])
    return after <= duration ? after : null
  }
}

// Copy the reference's segment directions onto a new, symmetric skeleton.
// This function never writes to a source pose or runs the grip solver.
export function makeReference(track: Track, marks: Marks) {
  const clock = makeClock(track, marks)
  const d = measurements(track)
  const poses = track.frames.map((f) => f.pose)
  const hips = percentile(
    poses.map((p) => p.limbs[0].hip.distanceTo(p.limbs[1].hip)),
    0.5,
  )
  const foot = percentile(
    poses.flatMap((p) => p.limbs.map((l) => l.ankle.distanceTo(l.toe))),
    0.5,
  )
  const floor = percentile(
    poses.map((p) => Math.min(...p.limbs.map((l) => l.ankle.y))),
    0.1,
  )
  const at = (time: number): Pose | null => {
    const t = clock(time)
    if (t === null) return null
    const source = sample(t)
    const center = new V()
    const chest = along(source.center, source.chest, d.torso)
    const limbs = source.limbs.map((l, j) => {
      const sign = j ? 1 : -1
      const hip = center.clone().setX((sign * hips) / 2)
      const knee = hip.clone().add(along(l.hip, l.knee, d.thigh))
      const ankle = knee.clone().add(along(l.knee, l.ankle, d.shin))
      const toe = ankle.clone().add(along(l.ankle, l.toe, foot))
      const shoulder = chest.clone().setX((sign * d.shoulders) / 2)
      const elbow = shoulder.clone().add(along(l.shoulder, l.elbow, d.upper))
      const wrist = elbow.clone().add(along(l.elbow, l.wrist, d.forearm))
      return { hip, knee, ankle, toe, shoulder, elbow, wrist }
    })
    const p = track.at(time)
    const anchor = mid(p.limbs[0].ankle, p.limbs[1].ankle)
    anchor.y = floor + ((source.limbs[0].ankle.y - 0.094) * (d.thigh + d.shin)) / 0.87
    const delta = anchor.sub(mid(limbs[0].ankle, limbs[1].ankle))
    for (const limb of limbs) for (const v of Object.values(limb)) v.add(delta)
    return {
      center: center.add(delta),
      chest: chest.add(delta),
      limbs,
      tilt: source.tilt,
      bar: mid(limbs[0].wrist, limbs[1].wrist),
    }
  }
  return { at, clock }
}
