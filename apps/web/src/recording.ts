import { Vector3 } from 'three'
import type { Pose } from './motion.ts'

type Point = [number, number, number]
type Limb = Pose['limbs'][number]
type RawFrame = {
  index: number
  time: number
  visibility: number[] | null
  limbs: Record<keyof Limb, Point>[]
}
type MotionFile = { version: number; fps: number; frames: RawFrame[] }

function toPose(frame: RawFrame): Pose {
  const limbs = frame.limbs.map(
    (raw) =>
      Object.fromEntries(Object.entries(raw).map(([k, p]) => [k, new Vector3(...p)])) as Limb,
  )
  const middle = (key: keyof Limb) => limbs[0][key].clone().lerp(limbs[1][key], 0.5)
  const center = middle('hip')
  const chest = middle('shoulder')
  const tilt = Math.atan2(chest.z - center.z, chest.y - center.y)
  return { limbs, center, chest, tilt, bar: middle('wrist') }
}

export function recording(name: string, data: MotionFile) {
  if (data.version !== 1 || data.frames.length < 2) throw Error('Unsupported motion file')
  const offset = data.frames[0].time
  const frames = data.frames.map((f) => ({
    time: f.time - offset,
    index: f.index,
    pose: toPose(f),
    visibility: f.visibility,
    src: '/local-clips/' + name + '/' + f.index + '.jpg',
  }))
  const duration = frames[frames.length - 1].time
  if (!frames.every((f, i) => i === 0 || f.time > frames[i - 1].time))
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
        score + (f.visibility?.filter((_, i) => i % 2 === side).reduce((a, b) => a + b, 0) ?? 0),
      0,
    ),
  )
  return {
    name,
    frames,
    duration,
    nearest,
    missing,
    side: visibility[0] > visibility[1] ? 0 : 1,
    at: (t: number) => frames[nearest(t)].pose,
  }
}
export type Recording = ReturnType<typeof recording>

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
const triples = { Hip: [4, 0, 1], Knee: [0, 1, 2], Ankle: [1, 2, 3], Elbow: [4, 5, 6] }
export function limited(scores: number[] | null, joint: keyof typeof triples, side: number) {
  return !scores || triples[joint].some((i) => scores[2 * i + side] < 0.5)
}
