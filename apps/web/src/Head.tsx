import { useMemo } from 'react'
import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three'
import type { HeadTrack } from './dimensions'

// Anonymous head profile. Rings describe jaw, cheeks, brow and cranium
// in head-height units. Local +Z points out of the face.
function surface() {
  const profile = [
    [-0.49, 0.025, 0.25, 0.05],
    [-0.457, 0.126, 0.214, 0.124],
    [-0.395, 0.212, 0.141, 0.21],
    [-0.29, 0.274, 0.064, 0.278],
    [-0.18, 0.306, 0.028, 0.314],
    [-0.085, 0.331, 0.008, 0.34],
    [0.004, 0.337, -0.014, 0.35],
    [0.076, 0.342, -0.024, 0.375],
    [0.16, 0.349, -0.044, 0.39],
    [0.248, 0.331, -0.063, 0.37],
    [0.336, 0.299, -0.072, 0.32],
    [0.414, 0.24, -0.072, 0.257],
    [0.47, 0.166, -0.075, 0.177],
    [0.51, 0.012, -0.074, 0.015],
  ]
  const xyz: number[] = [],
    idx: number[] = []
  const n = 56
  const gaussian = (x: number) => Math.exp(-x * x)
  for (let k = 0; k < profile.length; k++) {
    const [y, w, c, d] = profile[k]
    for (let i = 0; i < n; i++) {
      const theta = (i / n - 0.5) * Math.PI * 2
      const x = w * Math.sin(theta)
      const nose =
        gaussian(theta / 0.208) *
        (0.125 * gaussian((y + 0.15) / 0.105) + 0.049 * gaussian((y + 0.05) / 0.15))
      const eyes = 0.043 * gaussian((Math.abs(theta) - 0.39) / 0.23) * gaussian((y - 0.005) / 0.062)
      xyz.push(x, y, c + Math.cos(theta) * d + nose - eyes)
      if (k) {
        const a = (k - 1) * n + i,
          b = (k - 1) * n + ((i + 1) % n)
        idx.push(a, b, a + n, b, b + n, a + n)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(xyz, 3))
  geometry.setIndex(idx)
  geometry.computeVertexNormals()
  return geometry
}

export function Head({
  at,
  track,
  size,
  fallback,
  dim,
}: {
  at: Vector3
  track?: HeadTrack
  size: number
  fallback: number
  dim: boolean
}) {
  const geometry = useMemo(surface, [])
  const q = track
    ? new Quaternion(...track.rotation).normalize()
    : new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), fallback)
  const opacity = dim ? 0.52 : track?.source === 'interpolated' ? 0.72 : 1
  const material = { opacity, transparent: opacity < 1, depthWrite: opacity === 1, roughness: 0.57 }
  return (
    <group position={at} quaternion={q} scale={size}>
      <mesh geometry={geometry}>
        <meshStandardMaterial {...material} color="#e6ecef" />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh position={[s * 0.324, -0.078, -0.006]} scale={[0.049, 0.104, 0.064]}>
            <sphereGeometry args={[1, 16, 12]} />
            <meshStandardMaterial {...material} color="#ced6dc" />
          </mesh>
          <mesh
            position={[s * 0.135, 0.0, 0.268]}
            rotation-y={s * 0.39}
            scale={[0.062, 0.013, 0.013]}
          >
            <sphereGeometry args={[1, 16, 8]} />
            <meshStandardMaterial {...material} color="#687783" />
          </mesh>
        </group>
      ))}
    </group>
  )
}
