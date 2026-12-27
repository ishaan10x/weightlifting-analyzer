import { Vector3 } from 'three'
import type { Shape, HeadTrack } from './dimensions.ts'
import type { PlateStack } from './Barbell'
import type { Pose } from './motion.ts'

type Point = [number, number, number]
type Limb = Pose['limbs'][number]
type Plate = {
  center: Point
  pixel: [number, number]
  score: number
  interpolated?: boolean
  source?: 'plate-circle' | 'plate-pair' | 'plate-rim' | 'plate-template'
  secondaryPixel?: [number, number]
}
type RawFrame = {
  head?: HeadTrack
  plate?: Plate
  occluded?: boolean[]
  observations?: [number, number][]
  unifiedFit?: Record<keyof Limb, Point>[]
  unifiedBar?: Point
  unifiedSwaps?: boolean[]
  unifiedOccluded?: boolean[]
  imageFit?: Record<keyof Limb, Point>[]
  index: number
  time: number
  visibility: number[] | null
  limbs: Record<keyof Limb, Point>[]
}
type Track = {
  version: number
  fps: number
  frames: RawFrame[]
  shape?: Shape
  plates?: PlateStack
  floorProjection?: number[][]
  model?: string
}
type MotionFile = Track & { title?: string; comparison?: Track }
const keys = ['hip', 'knee', 'ankle', 'toe', 'shoulder', 'elbow', 'wrist'] as const

function pixel(v: unknown) {
  return Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)
}
function validLimbs(v: RawFrame['limbs']) {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    v.every((l) =>
      keys.every((k) => Array.isArray(l?.[k]) && l[k].length === 3 && l[k].every(Number.isFinite)),
    )
  )
}

function mask(value: unknown, length: number) {
  return (
    Array.isArray(value) && value.length === length && value.every((v) => typeof v === 'boolean')
  )
}

function validDirection(v: unknown, size: number) {
  return (
    Array.isArray(v) &&
    v.length === size &&
    v.every(Number.isFinite) &&
    Math.abs(Math.hypot(...v) - 1) < 0.02
  )
}

function validate(f: RawFrame) {
  if (
    (f.head !== undefined &&
      (!f.head ||
        !validDirection(f.head.axis, 3) ||
        !validDirection(f.head.rotation, 4) ||
        !['face', 'pose', 'interpolated'].includes(f.head.source) ||
        (f.head.nose !== undefined && !pixel(f.head.nose)))) ||
    (f.plate !== undefined &&
      (!f.plate ||
        !Array.isArray(f.plate.center) ||
        f.plate.center.length !== 3 ||
        !f.plate.center.every(Number.isFinite) ||
        !pixel(f.plate.pixel) ||
        (f.plate.secondaryPixel !== undefined && !pixel(f.plate.secondaryPixel)) ||
        (f.plate.source !== undefined &&
          !['plate-pair', 'plate-rim', 'plate-circle', 'plate-template'].includes(
            f.plate.source,
          )) ||
        !Number.isFinite(f.plate.score) ||
        f.plate.score < 0 ||
        f.plate.score > 1 ||
        (f.plate.interpolated !== undefined && typeof f.plate.interpolated !== 'boolean'))) ||
    !Number.isSafeInteger(f.index) ||
    f.index < 0 ||
    !Number.isFinite(f.time) ||
    !validLimbs(f.limbs) ||
    (f.unifiedFit !== undefined && !validLimbs(f.unifiedFit)) ||
    (f.unifiedBar !== undefined &&
      (!f.plate ||
        !Array.isArray(f.unifiedBar) ||
        f.unifiedBar.length !== 3 ||
        !f.unifiedBar.every(Number.isFinite))) ||
    (f.unifiedSwaps !== undefined && !mask(f.unifiedSwaps, 6)) ||
    (f.unifiedOccluded !== undefined && !mask(f.unifiedOccluded, 14)) ||
    (f.imageFit !== undefined && !validLimbs(f.imageFit)) ||
    (f.occluded !== undefined &&
      (!Array.isArray(f.occluded) ||
        f.occluded.length !== 14 ||
        !f.occluded.every((flag) => typeof flag === 'boolean'))) ||
    (f.observations !== undefined &&
      (!Array.isArray(f.observations) ||
        f.observations.length !== 12 ||
        !f.observations.every(pixel))) ||
    (f.visibility !== null &&
      (!Array.isArray(f.visibility) ||
        f.visibility.length !== 14 ||
        !f.visibility.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)))
  )
    throw Error('Invalid recording frame')
}

function toPose(frame: RawFrame): Pose {
  const limbs = frame.limbs.map(
    (raw) => Object.fromEntries(keys.map((k) => [k, new Vector3(...raw[k])])) as Limb,
  )
  const middle = (key: keyof Limb) => limbs[0][key].clone().lerp(limbs[1][key], 0.5)
  const center = middle('hip')
  const chest = middle('shoulder')
  const tilt = Math.atan2(chest.z - center.z, chest.y - center.y)
  return {
    limbs,
    center,
    chest,
    tilt,
    bar: frame.plate ? new Vector3(...frame.plate.center) : middle('wrist'),
  }
}

function track(name: string, data: Track, base: string) {
  if (data.version !== 1 || data.frames.length < 2) throw Error('Unsupported motion file')
  data.frames.forEach(validate)
  if (data.frames.some((f) => !!f.imageFit !== !!data.frames[0].imageFit))
    throw Error('Incomplete image fit')
  const stack = data.plates
  if (
    stack !== undefined &&
    (!stack ||
      !Array.isArray(stack.colors) ||
      !Array.isArray(stack.widths) ||
      stack.colors.length < 1 ||
      stack.colors.length > 16 ||
      stack.colors.length !== stack.widths.length ||
      !stack.colors.every((c) => typeof c === 'string' && /^#[a-f0-9]{6}$/i.test(c)) ||
      !stack.widths.every((w) => Number.isFinite(w) && w > 0 && w <= 0.4) ||
      !Number.isFinite(stack.score) ||
      stack.score < 0 ||
      stack.score > 1)
  )
    throw Error('Invalid plate appearance')
  if (
    data.shape !== undefined &&
    (!data.shape ||
      typeof data.shape !== 'object' ||
      Array.isArray(data.shape) ||
      !Object.values(data.shape).every((v) => Number.isFinite(v) && v > 0 && v < 5))
  )
    throw Error('Invalid silhouette')
  const matrix = data.floorProjection
  if (
    matrix !== undefined &&
    (!Array.isArray(matrix) ||
      matrix.length !== 3 ||
      !matrix.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)))
  )
    throw Error('Invalid floor projection')
  if (
    data.frames.some(
      (f) =>
        !!f.unifiedFit !== !!data.frames[0].unifiedFit ||
        (!!f.unifiedFit && !!f.plate !== !!f.unifiedBar) ||
        (!f.unifiedFit && !!(f.unifiedSwaps || f.unifiedOccluded || f.unifiedBar)),
    )
  )
    throw Error('Incomplete unified fit')
  const offset = data.frames[0].time
  const frames = data.frames.map((f) => ({
    time: f.time - offset,
    index: f.index,
    pose: toPose(f),
    imagePose: f.imageFit ? toPose({ ...f, limbs: f.imageFit }) : undefined,
    unifiedPose: f.unifiedFit
      ? toPose({
          ...f,
          limbs: f.unifiedFit,
          plate: f.plate && f.unifiedBar ? { ...f.plate, center: f.unifiedBar } : undefined,
        })
      : undefined,
    unifiedSwaps: f.unifiedSwaps,
    unifiedOccluded: f.unifiedOccluded,
    head: f.head,
    observations: f.observations,
    occluded: f.occluded,
    inferredArm: undefined as number | undefined,
    plate: f.plate,
    visibility: f.visibility,
    src: base + '/' + f.index + '.jpg',
  }))
  const duration = frames[frames.length - 1].time
  if (
    !frames.every(
      (f, i) => i === 0 || (f.time > frames[i - 1].time && f.index > frames[i - 1].index),
    )
  )
    throw Error('Invalid frame timestamps')
  function nearest(t: number) {
    let lo = 0,
      hi = frames.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if ((frames[mid].time + frames[mid + 1].time) / 2 < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const missing = frames.filter((f) => !f.visibility).length
  const visibility = [0, 1].map((side) =>
    frames.reduce(
      (score, f) =>
        score +
        (visibleScores(f)
          ?.filter((_, i) => i % 2 === side)
          .reduce((a, b) => a + b, 0) ?? 0),
      0,
    ),
  )
  return {
    name,
    shape: data.shape,
    plates: stack && { colors: stack.colors, widths: stack.widths, score: stack.score },
    floorProjection: matrix,
    model: data.model ?? 'MediaPipe',
    frames,
    duration,
    nearest,
    missing,
    side: visibility[0] > visibility[1] ? 0 : 1,
    at: (t: number) => frames[nearest(t)].pose,
  }
}
export function recording(name: string, data: MotionFile, base = '/local-clips/' + name) {
  const primary = track(name, data, base)
  const comparison = data.comparison && track(name, data.comparison, base)
  if (
    comparison &&
    (comparison.frames.length !== primary.frames.length ||
      comparison.frames.some(
        (f, i) =>
          f.index !== primary.frames[i].index ||
          Math.abs(data.comparison!.frames[i].time - data.frames[i].time) > 0.001,
      ))
  )
    throw Error('Comparison frames are not synchronized')
  return { ...primary, title: data.title || name, comparison }
}
export type Recording = ReturnType<typeof recording>

export async function loadAnalysis(id: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error('Invalid recording identifier')
  const base = '/analysis/' + id
  const response = await fetch(base + '/motion.json')
  if (!response.ok) throw Error('Could not open the reconstruction.')
  return recording('analysis:' + id, await response.json(), base)
}

export async function loadClips(): Promise<Recording[]> {
  const names: string[] = await (await fetch('/local-clips/')).json()
  return Promise.all(
    names.map(async (name) => {
      const res = await fetch('/local-clips/' + name + '/motion.json')
      if (!res.ok) throw Error('Could not load ' + name)
      return recording(name, await res.json())
    }),
  )
}

// Pairs match export_motion.py, alternating right and left.
const triples = {
  Hip: [4, 0, 1],
  Knee: [0, 1, 2],
  Ankle: [1, 2, 3],
  Elbow: [4, 5, 6],
}
// Keep the original detector scores for inspection. Only use unmasked
// observations when choosing the primary side or highlighting evidence.
export function visibleScores(frame: { visibility: number[] | null; occluded?: boolean[] }) {
  const { visibility, occluded } = frame
  return visibility && occluded ? visibility.map((v, i) => (occluded[i] ? 0 : v)) : visibility
}

export function limited(
  scores: number[] | null,
  joint: keyof typeof triples,
  side: number,
  occluded?: boolean[],
) {
  return (
    !scores || triples[joint].some((i) => occluded?.[2 * i + side] || scores[2 * i + side] < 0.5)
  )
}

// This is a display consistency check, not a claim about actual hand contact.
// A release, a bad plate fit and an erroneous wrist can all cause the same gap.
export function gripGap(wrist: Vector3, bar: Vector3) {
  return Math.hypot(wrist.y - bar.y, wrist.z - bar.z)
}

export function gripUnresolved(wrist: Vector3, bar: Vector3) {
  return gripGap(wrist, bar) > 0.13 || Math.abs(wrist.x - bar.x) > 0.69
}

type Frame = Recording['frames'][number]
export function uncertainGrip(frame: Frame, side: number) {
  return !!frame.plate && gripUnresolved(frame.pose.limbs[side].wrist, frame.pose.bar)
}

export function limitedAngle(frame: Frame, joint: keyof typeof triples, side: number) {
  return (
    limited(frame.visibility, joint, side, frame.occluded) ||
    (joint === 'Elbow' && (frame.inferredArm === side || uncertainGrip(frame, side)))
  )
}
