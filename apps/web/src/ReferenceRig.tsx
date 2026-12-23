import { Quaternion, Vector3 } from 'three'
import type { Pose } from './motion'

// Transparent segments remain visible when they fall behind the athlete.
const cyan = '#68ddff'
const up = new Vector3(0, 1, 0)
function Segment({ a, b }: { a: Vector3; b: Vector3 }) {
  const delta = b.clone().sub(a)
  const length = delta.length()
  if (length < 1e-6) return null
  return (
    <mesh
      position={a.clone().lerp(b, 0.5)}
      quaternion={new Quaternion().setFromUnitVectors(up, delta.normalize())}
      scale={[1, length, 1]}
      renderOrder={6}
    >
      <cylinderGeometry args={[0.011, 0.011, 1, 10]} />
      <meshBasicMaterial
        color={cyan}
        transparent
        opacity={0.74}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  )
}

export function ReferenceRig({ pose, drawGrip }: { pose: Pose; drawGrip: boolean }) {
  const [a, b] = pose.limbs
  const links = [
    [a.hip, b.hip],
    [a.shoulder, b.shoulder],
    [pose.center, pose.chest],
    ...(drawGrip ? [[a.wrist, b.wrist]] : []),
    ...pose.limbs.flatMap((l) => [
      [l.hip, l.knee],
      [l.knee, l.ankle],
      [l.ankle, l.toe],
      [l.shoulder, l.elbow],
      [l.elbow, l.wrist],
    ]),
  ]
  return (
    <group>
      {links.map(([start, end], i) => (
        <Segment key={i} a={start} b={end} />
      ))}
      {pose.limbs
        .flatMap((l) => Object.values(l))
        .map((v, i) => (
          <mesh position={v} key={i} renderOrder={7}>
            <sphereGeometry args={[0.022, 14, 10]} />
            <meshBasicMaterial
              color={cyan}
              transparent
              opacity={0.96}
              depthTest={false}
              depthWrite={false}
            />
          </mesh>
        ))}
    </group>
  )
}
