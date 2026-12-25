import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Vector3 } from 'three'
import type { Pose } from './motion'

type Props = {
  pose: Pose
  shoulderWidth: number
  pelvisWidth: number
  chestWidth: number
  waistWidth: number
  depth: number
}

// Fractions along the pelvis-to-shoulder line. The outside cross-sections
// taper into the upper thigh and the base of the neck, respectively.
const levels = [
  -0.19, -0.15, -0.08, 0.02, 0.15, 0.32, 0.49, 0.66, 0.8, 0.9, 0.99, 1.045, 1.105, 1.16, 1.195,
]
const depths = [0, 0.57, 0.83, 0.92, 0.83, 0.72, 0.81, 0.94, 1, 0.93, 0.78, 0.66, 0.56, 0.48, 0]
const offsets = [
  -0.07, -0.095, -0.1, -0.09, -0.045, 0.015, 0.04, 0.05, 0.033, 0.005, -0.018, -0.017, 0, 0.008,
  0.008,
]
const sectors = 48
const bands = 42
const angles = Array.from({ length: sectors }, (_, i) => {
  const theta = (2 * Math.PI * i) / sectors
  const x = Math.cos(theta)
  const z = Math.sin(theta)
  // A fuller back and flatter front give the chest volume without a sharp
  // shoulder ridge or a visible seam along the centre of the mesh.
  return [x, z * (1 - 0.065 * z)] as const
})

function sampleAt(level: number) {
  const i = Math.max(0, levels.findIndex((end) => end >= level) - 1)
  const length = levels[i + 1] - levels[i]
  const t = (level - levels[i]) / length
  return { i, length, t }
}

function interpolate(values: ArrayLike<number>, { i, length, t }: ReturnType<typeof sampleAt>) {
  const slope = (n: number) => (values[n + 1] - values[n]) / (levels[n + 1] - levels[n])
  const tangent = (n: number) => {
    if (n === 0 || n === levels.length - 1) return 0
    const a = slope(n - 1),
      b = slope(n)
    return a * b > 0 ? (2 * a * b) / (a + b) : 0
  }
  return (
    values[i] +
    (values[i + 1] - values[i]) * t * t * (3 - 2 * t) +
    length * t * (1 - t) * ((1 - t) * tangent(i) - t * tangent(i + 1))
  )
}

const rings = Array.from({ length: bands - 1 }, (_, i) => {
  const t = levels[0] + ((i + 1) * (levels[levels.length - 1] - levels[0])) / bands
  const sample = sampleAt(t)
  const mix = Math.max(0, Math.min(1, t))
  return {
    t,
    sample,
    mix: mix * mix * (3 - 2 * mix),
    depth: interpolate(depths, sample),
    offset: interpolate(offsets, sample),
  }
})

function createSurface() {
  const count = rings.length * sectors + 2
  const position = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
  const normal = new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage)
  const bottom = count - 2,
    top = count - 1
  const indices: number[] = []
  for (let i = 0; i < sectors; i++) {
    const next = (i + 1) % sectors
    indices.push(bottom, i, next)
    for (let k = 0; k < rings.length - 1; k++) {
      const a = k * sectors + i,
        b = k * sectors + next
      indices.push(a, a + sectors, b, b, a + sectors, b + sectors)
    }
    const last = (rings.length - 1) * sectors
    indices.push(last + i, top, last + next)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', position)
  geometry.setAttribute('normal', normal)
  geometry.setIndex(indices)
  return {
    geometry,
    position,
    bottom,
    top,
    widths: new Float32Array(levels.length),
    axis: new Vector3(),
    hip: new Vector3(),
    shoulder: new Vector3(),
    across: new Vector3(),
    front: new Vector3(),
    center: new Vector3(),
  }
}

export function Trunk({ pose, shoulderWidth, pelvisWidth, chestWidth, waistWidth, depth }: Props) {
  const surface = useMemo(createSurface, [])
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => () => surface.geometry.dispose(), [surface])
  useLayoutEffect(() => {
    const { geometry, position, bottom, top, widths, axis, hip, shoulder, across, front, center } =
      surface
    axis.subVectors(pose.chest, pose.center)
    if (axis.lengthSq() < 1e-8) axis.set(0, 0.45, 0)
    hip.subVectors(pose.limbs[1].hip, pose.limbs[0].hip)
    shoulder.subVectors(pose.limbs[1].shoulder, pose.limbs[0].shoulder)
    const pelvis = Math.max(pelvisWidth, hip.length() + 0.086)
    const deltoids = Math.max(shoulderWidth, shoulder.length() + 0.044)
    const ribs = Math.min(chestWidth, deltoids)
    const waist = Math.min(waistWidth, ribs, pelvis * 1.03)
    const neck = Math.min(0.145, deltoids * 0.38)
    widths[0] = 0
    widths[1] = pelvis * 0.57
    widths[2] = pelvis * 0.89
    widths[3] = pelvis
    widths[4] = 0.54 * pelvis + 0.46 * waist
    widths[5] = waist
    widths[6] = waist * 0.65 + ribs * 0.35
    widths[7] = ribs * 0.96
    widths[8] = ribs
    widths[9] = Math.max(ribs * 0.98, deltoids * 0.91)
    widths[10] = deltoids
    widths[11] = deltoids * 0.81
    widths[12] = (deltoids + neck) * 0.5
    widths[13] = neck
    widths[14] = 0
    if (shoulder.lengthSq() < 1e-8) shoulder.copy(hip)
    if (shoulder.lengthSq() < 1e-8) shoulder.set(1, 0, 0)
    if (hip.lengthSq() < 1e-8) hip.copy(shoulder)
    // Keep reconstructed axes in a shared hemisphere if a noisy frame
    // momentarily reverses the estimated pelvis direction.
    if (hip.dot(shoulder) < 0) hip.negate()
    hip.normalize()
    shoulder.normalize()

    function place(level: number, mix: number, offset: number) {
      across.copy(hip).lerp(shoulder, mix).normalize()
      front.crossVectors(across, axis).normalize()
      if (front.lengthSq() < 1e-8) {
        front.set(0, 0, 1)
        across.crossVectors(axis, front).normalize()
        if (across.lengthSq() < 1e-8) across.set(1, 0, 0)
        front.crossVectors(across, axis).normalize()
      }
      center
        .copy(pose.center)
        .addScaledVector(axis, level)
        .addScaledVector(front, offset * depth)
    }
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i]
      place(ring.t, ring.mix, ring.offset)
      const halfWidth = interpolate(widths, ring.sample) / 2
      const halfDepth = (depth * ring.depth) / 2
      for (let j = 0; j < sectors; j++) {
        const x = angles[j][0] * halfWidth
        const z = angles[j][1] * halfDepth
        position.setXYZ(
          i * sectors + j,
          center.x + x * across.x + z * front.x,
          center.y + x * across.y + z * front.y,
          center.z + x * across.z + z * front.z,
        )
      }
    }
    place(levels[0], 0, offsets[0])
    position.setXYZ(bottom, center.x, center.y, center.z)
    place(levels[levels.length - 1], 1, offsets[offsets.length - 1])
    position.setXYZ(top, center.x, center.y, center.z)
    position.needsUpdate = true
    geometry.computeVertexNormals()
    invalidate()
  }, [pose, shoulderWidth, pelvisWidth, chestWidth, waistWidth, depth, surface, invalidate])

  return (
    <mesh geometry={surface.geometry} frustumCulled={false}>
      <meshStandardMaterial color="#dfe5e8" roughness={0.52} />
    </mesh>
  )
}
