import { Vector3 as V } from 'three'
import { measurements } from './calibration.ts'
import type { Joint, Pose } from './motion.ts'
import { limited as jointLimited, type Recording } from './recording.ts'
import { detectEvents, validMarks, type Marks } from './reference.ts'
import { detectReps, sliceRecording } from './reps.ts'

type Track = NonNullable<Recording['comparison']>
export type RecordedChoice = { name: string; rep: number | null }

export function recordedChoices(clips: Recording[], target: Recording, rep: number | null) {
  return clips.flatMap((clip) => {
    const reps = detectReps(clip)
    const choices: RecordedChoice[] =
      reps.length >= 2
        ? reps.map((_, index) => ({ name: clip.name, rep: index }))
        : [{ name: clip.name, rep: null }]
    return choices
      .filter((choice) => choice.name !== target.name || choice.rep !== rep)
      .map((choice) => ({
        choice,
        label: clip.title + (choice.rep === null ? '' : ' · Rep ' + (choice.rep + 1)),
      }))
  })
}

// Manual timing is supplied by the viewer so this module can also be used
// without React or browser storage. Auto marks stay in the sliced clock.
export function resolveRecordedReference(
  clips: Recording[],
  choice: RecordedChoice,
  readTiming?: (clip: Recording) => Marks | null,
): { clip: Recording; marks: Marks } | null {
  const original = clips.find((clip) => clip.name === choice.name)
  if (!original) return null
  let clip = original
  let auto: Marks
  if (choice.rep === null) {
    auto = detectEvents(original)
  } else {
    const reps = detectReps(original)
    const rep = reps[choice.rep]
    if (!rep || reps.length < 2) return null
    clip = sliceRecording(original, rep.start, rep.end)
    auto = rep.marks.map((index) => (index === null ? null : index - rep.start))
  }
  const saved = readTiming?.(clip)
  const marks = saved && validMarks(saved, clip.frames.length) ? saved : auto
  return { clip, marks }
}

const middle = (a: V, b: V) => a.clone().lerp(b, 0.5)
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const up = new V(0, 1, 0)

function supported(frame: Track['frames'][number]) {
  const scores = frame.visibility
  return (
    !!scores && Math.max(scores[0], scores[1]) >= 0.25 && Math.max(scores[8], scores[9]) >= 0.25
  )
}

// Align the athletes' average transverse axes in the horizontal plane. The
// rotation is constant for the clip so observed turns and asymmetry remain.
function heading(track: Track) {
  const axes = track.frames.flatMap((frame) => {
    if (!supported(frame)) return []
    const { pose } = frame
    const axis = pose.limbs[1].shoulder.clone().sub(pose.limbs[0].shoulder).setY(0)
    return axis.lengthSq() > 1e-6 ? [axis.normalize()] : []
  })
  if (!axes.length) return 0
  return Math.atan2(median(axes.map((v) => v.z)), median(axes.map((v) => v.x)))
}

export function makeRecordedReference(
  target: Track,
  marks: Marks,
  source: Recording,
  sourceMarks: Marks,
) {
  function unavailable(reason: string) {
    return {
      reason,
      at: (_time: number): Pose | null => null,
      clock: (_time: number): number | null => null,
      limited: (_time: number, _joint: Joint, _side: number) => true,
    }
  }
  if (!validMarks(marks, target.frames.length) || !validMarks(sourceMarks, source.frames.length)) {
    return unavailable('Reference timing is unavailable. Check the marked frames.')
  }
  const anchors = marks.flatMap((index, phase) => {
    const refIndex = sourceMarks[phase]
    if (index === null || refIndex === null) return []
    if (!supported(target.frames[index]) || !supported(source.frames[refIndex])) return []
    return [{ target: target.frames[index].time, source: source.frames[refIndex].time }]
  })
  if (anchors.length < 2) {
    return unavailable('Both lifts need at least two matching timing landmarks.')
  }
  const d = measurements(target)
  const hips = median(target.frames.map(({ pose: p }) => p.limbs[0].hip.distanceTo(p.limbs[1].hip)))
  const foot = median(
    target.frames.flatMap(({ pose: p }) => p.limbs.map((l) => l.ankle.distanceTo(l.toe))),
  )
  const lengths = [d.torso, d.thigh, d.shin, d.upper, d.forearm, foot, d.shoulders]
  if (lengths.some((length) => !Number.isFinite(length) || length <= 0) || !Number.isFinite(hips)) {
    return unavailable('The target lift has insufficient body measurements for comparison.')
  }
  const rotation = heading(source) - heading(target)
  const along = (a: V, b: V, length: number) =>
    b.clone().sub(a).applyAxisAngle(up, rotation).setLength(length)
  const first = anchors[0]
  const last = anchors[anchors.length - 1]
  // Only align the interval covered by actual landmarks in both clips. Do
  // not extend the catch, recovery, or release beyond recorded evidence.
  function clock(time: number): number | null {
    if (!Number.isFinite(time) || time < first.target || time > last.target) return null
    for (let i = 1; i < anchors.length; i++) {
      const a = anchors[i - 1],
        b = anchors[i]
      if (time <= b.target) {
        const t = a.source + ((b.source - a.source) * (time - a.target)) / (b.target - a.target)
        const frame = source.frames[source.nearest(t)]
        // A long source timestamp gap or absent pose has no comparison.
        return supported(frame) && Math.abs(frame.time - t) <= 0.12 ? t : null
      }
    }
    return null
  }
  function frameAt(time: number) {
    const t = clock(time)
    if (t === null) return null
    return source.frames[source.nearest(t)]
  }
  function at(time: number): Pose | null {
    const frame = frameAt(time)
    const targetFrame = target.frames[target.nearest(time)]
    if (!frame || !supported(targetFrame) || Math.abs(targetFrame.time - time) > 0.12) return null
    const p = frame.pose
    const center = new V()
    const chest = along(p.center, p.chest, d.torso)
    const across = along(p.limbs[0].shoulder, p.limbs[1].shoulder, d.shoulders / 2)
    if (across.lengthSq() < 1e-8 || chest.lengthSq() < 1e-8) return null
    const hipAxis = along(p.limbs[0].hip, p.limbs[1].hip, hips / 2)
    // If the source estimator collapses the pelvis to its midpoint, use its
    // measured shoulder axis for width while retaining the leg directions.
    if (hips > 0 && hipAxis.lengthSq() < 1e-8) hipAxis.copy(across).setLength(hips / 2)
    for (const limb of p.limbs) {
      const segments = [
        limb.hip.distanceToSquared(limb.knee),
        limb.knee.distanceToSquared(limb.ankle),
        limb.ankle.distanceToSquared(limb.toe),
        limb.shoulder.distanceToSquared(limb.elbow),
        limb.elbow.distanceToSquared(limb.wrist),
      ]
      if (segments.some((length) => length < 1e-8)) return null
    }
    const limbs = p.limbs.map((l, i) => {
      const sign = i ? 1 : -1
      const hip = center.clone().addScaledVector(hipAxis, sign)
      const knee = hip.clone().add(along(l.hip, l.knee, d.thigh))
      const ankle = knee.clone().add(along(l.knee, l.ankle, d.shin))
      const toe = ankle.clone().add(along(l.ankle, l.toe, foot))
      const shoulder = chest.clone().addScaledVector(across, sign)
      const elbow = shoulder.clone().add(along(l.shoulder, l.elbow, d.upper))
      const wrist = elbow.clone().add(along(l.elbow, l.wrist, d.forearm))
      return { hip, knee, ankle, toe, shoulder, elbow, wrist }
    })
    const targetPose = targetFrame.pose
    const delta = middle(targetPose.limbs[0].ankle, targetPose.limbs[1].ankle).sub(
      middle(limbs[0].ankle, limbs[1].ankle),
    )
    for (const limb of limbs) for (const v of Object.values(limb)) v.add(delta)
    center.add(delta)
    chest.add(delta)
    return {
      center,
      chest,
      limbs,
      tilt: Math.atan2(chest.z - center.z, chest.y - center.y),
      bar: middle(limbs[0].wrist, limbs[1].wrist),
    }
  }
  function limited(time: number, joint: Joint, side: number) {
    const frame = frameAt(time)
    return (
      !frame ||
      (joint === 'Elbow' && frame.inferredArm === side) ||
      jointLimited(frame.visibility, joint, side)
    )
  }
  return { at, clock, limited, reason: null }
}
