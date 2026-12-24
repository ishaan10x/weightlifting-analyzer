import { measurements } from './calibration.ts'
import { visibleScores, type Recording } from './recording.ts'
import { detectEvents, type Marks, validMarks } from './reference.ts'

type Track = NonNullable<Recording['comparison']>
export type Rep = { start: number; end: number; marks: Marks }

function sliceTrack(track: Track, start: number, end: number): Track {
  const offset = track.frames[start].time
  const frames = track.frames.slice(start, end + 1).map((f) => ({ ...f, time: f.time - offset }))
  const duration = frames[frames.length - 1].time
  function nearest(time: number) {
    let lo = 0,
      hi = frames.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((frames[mid].time + frames[mid + 1].time) / 2 < time) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const missing = frames.filter((f) => !f.visibility).length
  const support = [0, 0]
  for (const f of frames) {
    visibleScores(f)?.forEach((v, i) => (support[i % 2] += v))
  }
  return {
    ...track,
    frames,
    duration,
    nearest,
    missing,
    side: support[0] > support[1] ? 0 : 1,
    at: (time: number) => frames[nearest(time)].pose,
  }
}

// Ranges use source array positions, including both endpoints; image indices
// and URLs continue pointing at the original recording.
export function sliceRecording(clip: Recording, start: number, end: number): Recording {
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end < start ||
    end >= clip.frames.length
  )
    throw Error('Invalid recording frame range')
  return {
    ...clip,
    ...sliceTrack(clip, start, end),
    comparison: clip.comparison && sliceTrack(clip.comparison, start, end),
  }
}

type Signal = { hip: number; bar: number; aboveAnkle: number; wrists: number }
const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]
const mean = (a: number, b: number) => (a + b) / 2
const MAX_REPS = 100

// Hip height relative to the ankles accommodates modest changes in camera
// translation, and the stature estimate makes thresholds independent of units.
function signals(track: Track, height: number): (Signal | null)[] {
  const raw = track.frames.map(({ pose, plate, visibility }) => {
    if (
      !visibility ||
      Math.max(visibility[0], visibility[1]) < 0.25 ||
      Math.max(visibility[8], visibility[9]) < 0.25
    )
      return null
    const ankle = mean(pose.limbs[0].ankle.y, pose.limbs[1].ankle.y)
    const wrists = mean(pose.limbs[0].wrist.y, pose.limbs[1].wrist.y)
    const wristRelative = (wrists - pose.chest.y) / height
    // When wrists and a confidently observed plate disagree after release,
    // the arms give better evidence that the athlete is no longer lifting it.
    const wristSupport = Math.max(visibility[12], visibility[13])
    const usePlate =
      plate &&
      (plate.score >= 0.45 || plate.interpolated) &&
      (wristRelative >= -0.1 || wristSupport < 0.35)
    const bar = usePlate ? pose.bar.y : wrists
    const hip = (pose.center.y - ankle) / height
    if (hip < -0.03 || hip > 0.75) return null
    return {
      hip,
      bar: (bar - pose.chest.y) / height,
      aboveAnkle: (bar - ankle) / height,
      wrists: wristRelative,
    }
  })
  return raw.map((current, i) => {
    if (!current) return null
    const nearby: Signal[] = []
    for (let j = Math.max(0, i - 6); j <= Math.min(raw.length - 1, i + 6); j++) {
      const p = raw[j]
      if (p && Math.abs(track.frames[j].time - track.frames[i].time) <= 0.085) nearby.push(p)
    }
    return {
      hip: median(nearby.map((p) => p.hip)),
      bar: median(nearby.map((p) => p.bar)),
      aboveAnkle: median(nearby.map((p) => p.aboveAnkle)),
      wrists: median(nearby.map((p) => p.wrists)),
    }
  })
}

type Catch = { start: number; peak: number; overhead: number; confirmed: number }

// Require a pull followed by an overhead descent. In particular, repeated
// dips with the arms already overhead are not separate snatches.
export function detectReps(track: Track): Rep[] {
  const { frames } = track
  if (frames.length < 9 || track.duration < 0.45) return []
  const { height, thigh, shin } = measurements(track)
  if (!Number.isFinite(height) || height < 0.1) return []
  const series = signals(track, height)
  const time = (i: number) => frames[i].time
  const value = (i: number) => series[i]!
  const catches: Catch[] = []
  let lowStart = -1,
    base = -1,
    peak = -1,
    lastLow = -1,
    overhead = -1,
    lastSeen = -1,
    overheadCount = 0,
    dropStart = -1
  const reset = () => {
    lowStart = base = peak = lastLow = overhead = dropStart = -1
    overheadCount = 0
  }
  for (let i = 0; i < frames.length && catches.length < MAX_REPS; i++) {
    const p = series[i]
    if (!p) continue
    if (lastSeen >= 0 && time(i) - time(lastSeen) > 0.35) reset()
    lastSeen = i
    if (p.bar < 0.035) {
      // Lowering into the next setup invalidates the high standing position
      // from the preceding release or from walking up to the bar.
      if (
        peak >= 0 &&
        (overhead >= 0 ||
          (p.hip < value(peak).hip - 0.08 && p.aboveAnkle < value(peak).aboveAnkle - 0.04))
      )
        reset()
      if (lowStart < 0) lowStart = i
      if (base < 0 || p.hip < value(base).hip) base = i
      if (peak < 0 || p.hip >= value(peak).hip) peak = i
      lastLow = i
      continue
    }
    if (peak < 0 || p.bar < 0.065) {
      dropStart = -1
      continue
    }
    if (time(i) - time(lastLow) > 1.5 || time(i) - time(peak) > 2.6) {
      reset()
      continue
    }
    if (overhead < 0) overhead = i
    overheadCount++
    const pulled =
      base < peak &&
      value(peak).hip - value(base).hip >= 0.065 &&
      value(base).aboveAnkle < 0.55 &&
      time(peak) - time(base) >= 0.1
    // A clip may begin in the middle of the pull. A subsequent rep needs
    // evidence of its own setup and pull, even after a missed prior catch.
    const partial = catches.length === 0 && time(lowStart) <= 1.2 && time(peak) <= 1.5
    if (
      value(peak).hip < 0.33 ||
      (!pulled && !partial) ||
      overheadCount < 3 ||
      time(i) - time(overhead) < 0.08 ||
      time(i) - time(peak) < 0.13 ||
      value(peak).hip - p.hip < 0.095 ||
      p.aboveAnkle - value(peak).aboveAnkle < 0.08
    ) {
      dropStart = -1
      continue
    }
    if (dropStart < 0) dropStart = i
    if (i === dropStart || time(i) - time(dropStart) < 0.03) continue
    // Trim long setup holds using the first sustained departure from the
    // lowest setup. Keep a little lead-in for review and retain partial pulls.
    let start = lowStart
    if (pulled) {
      let moving = base
      while (moving < peak) {
        const s = series[moving]
        if (s && s.hip > value(base).hip + 0.018) break
        moving++
      }
      start = moving
      while (start > lowStart && time(moving) - time(start - 1) <= 0.55) start--
    }
    catches.push({ start, peak, overhead, confirmed: i })
    reset()
  }

  return catches.flatMap((candidate, i) => {
    const { start, peak, overhead, confirmed } = candidate
    const limit = (catches[i + 1]?.start ?? frames.length) - 1
    let end = limit
    let lower = -1
    let previous = -1
    // Require a sustained lowering of both the hands and the bar, since
    // isolated wrist occlusion during the catch looks like a drop.
    for (let j = confirmed + 1; j <= limit; j++) {
      const p = series[j]
      if (!p) continue
      if (p.bar >= -0.06 || p.wrists >= 0.025 || (previous >= 0 && time(j) - time(previous) > 0.2))
        lower = -1
      previous = j
      if (p.bar >= -0.06 || p.wrists >= 0.025) continue
      if (lower < 0) lower = j
      else if (time(j) - time(lower) >= 0.16) {
        end = j
        while (end < limit && time(end + 1) - time(j) <= 0.15) end++
        break
      }
    }
    if (start >= end || peak >= end) return []
    const marks = detectEvents(sliceTrack(track, start, end)).map((m) =>
      m === null ? null : m + start,
    )
    // Preserve the existing landmark detector for isolated reps. Its largest
    // drop should refer to this catch, rather than a preceding setup motion.
    if (
      marks[1] === null ||
      marks[3] === null ||
      Math.abs(time(marks[1]) - time(peak)) > 0.6 ||
      time(marks[3]) < time(overhead) - 0.08 ||
      !validMarks(marks, frames.length)
    ) {
      let bottom = confirmed
      for (let j = confirmed + 1; j <= end; j++) {
        const p = series[j]
        if (p && p.bar > 0.065 && p.hip < value(bottom).hip) bottom = j
        if (p && p.hip > value(bottom).hip + 0.025) break
      }
      const first = (from: number, predicate: (p: Signal) => boolean) => {
        for (let j = from; j <= end; j++) {
          const p = series[j]
          if (p && predicate(p)) return j
        }
        return null
      }
      const rise = first(bottom + 1, (p) => p.bar > 0.055 && p.hip > value(bottom).hip + 0.018)
      const stand =
        rise === null
          ? null
          : first(rise + 1, (p) => p.bar > 0.055 && p.hip >= (0.93 * (thigh + shin)) / height)
      return [
        {
          start,
          end,
          marks: [null, peak, overhead < bottom ? overhead : null, bottom, rise, stand],
        },
      ]
    }
    return [{ start, end, marks }]
  })
}
