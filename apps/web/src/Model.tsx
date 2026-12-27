import { Barbell, type PlateStack } from './Barbell'
import { Trunk } from './Trunk'
import { Head } from './Head'
import { dimensions, type Build, type HeadTrack } from './dimensions'
import { gripUnresolved } from './recording'
import { useMemo } from 'react'
import { LatheGeometry, Quaternion, Vector2, Vector3 as V } from 'three'
import { jointPoints, sides, type Joint, type Pose } from './motion'

const amber = '#ffba64'
const ivory = '#dfe5e8',
  dark = '#363e47',
  lime = '#c0fa53'
const axis = new V(0, 1, 0)
const profiles = {
  thigh: [0.73, 0.95, 1, 0.99, 0.96, 0.91, 0.83, 0.72, 0.63, 0.6, 0.54],
  shin: [0.66, 0.84, 0.99, 1, 0.94, 0.79, 0.63, 0.54, 0.51, 0.49, 0.47],
  arm: [0.72, 0.97, 1, 0.9, 0.86, 0.89, 0.91, 0.84, 0.7, 0.61, 0.54],
  forearm: [0.6, 0.93, 1, 0.95, 0.87, 0.75, 0.64, 0.6, 0.54, 0.54, 0.5],
  bone: [0.9, 0.8, 0.58, 0.48, 0.42, 0.42, 0.42, 0.48, 0.58, 0.8, 0.9],
}

function roundedProfile(values: number[]) {
  const points = values.map((radius, i) => new Vector2(radius, i / (values.length - 1)))
  return new LatheGeometry([new Vector2(0, 0), ...points, new Vector2(0, 1)], 32)
}

function Link({
  a,
  b,
  r,
  shape,
  depth = 1,
  trim = 0.09,
  color = ivory,
  opacity = 1,
}: {
  a: V
  b: V
  r: number
  shape: keyof typeof profiles
  depth?: number
  trim?: number
  color?: string
  opacity?: number
}) {
  const d = b.clone().sub(a)
  const geometry = useMemo(() => roundedProfile(profiles[shape]), [shape])
  return (
    <mesh
      geometry={geometry}
      position={a.clone().lerp(b, trim)}
      quaternion={new Quaternion().setFromUnitVectors(axis, d.clone().normalize())}
      scale={[r, d.length() * (1 - 2 * trim), r * depth]}
    >
      <meshStandardMaterial
        color={color}
        roughness={0.52}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity === 1}
      />
    </mesh>
  )
}

function Ball({
  at,
  r,
  color = dark,
  scale = [1, 1, 1],
  opacity = 1,
}: {
  at: V
  r: number
  color?: string
  scale?: [number, number, number]
  opacity?: number
}) {
  return (
    <mesh position={at} scale={scale}>
      <sphereGeometry args={[r, 24, 16]} />
      <meshStandardMaterial
        color={color}
        roughness={0.5}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity === 1}
      />
    </mesh>
  )
}

function AngleGuide({ pose, joint, side }: { pose: Pose; joint: Joint; side: number }) {
  const [a, b, c] = jointPoints(pose, joint, side)
  const u = a.clone().sub(b).normalize(),
    v = c.clone().sub(b).normalize()
  const normal = u.clone().cross(v)
  if (normal.lengthSq() < 1e-8) normal.copy(u).cross(new V(0, 0, 1))
  normal.normalize()
  const angle = u.angleTo(v)
  const points = Array.from({ length: 33 }, (_, i) =>
    u
      .clone()
      .applyAxisAngle(normal, (angle * i) / 32)
      .multiplyScalar(0.145)
      .add(b),
  )
  return (
    <group>
      {[points[0], points[32], ...points.slice(1, 32)].map((pt, i) => (
        <mesh key={i} position={pt} renderOrder={4}>
          <sphereGeometry args={[i < 2 ? 0.009 : 0.004, 8, 8]} />
          <meshBasicMaterial color={lime} depthTest={false} />
        </mesh>
      ))}
      <mesh position={b} renderOrder={5}>
        <sphereGeometry args={[0.018, 16, 12]} />
        <meshBasicMaterial color={lime} depthTest={false} />
      </mesh>
    </group>
  )
}

// Draw a schematic hand only if the wrist can plausibly reach the shaft.
function Grip({
  wrist,
  bar,
  bones,
  opacity,
}: {
  wrist: V
  bar: V
  bones: boolean
  opacity: number
}) {
  const palm = bar.clone().setX(wrist.x)
  const gap = palm.distanceTo(wrist)
  if (gap < 0.015 || gripUnresolved(wrist, bar)) return null
  return (
    <>
      <Link opacity={opacity} a={wrist} b={palm} shape="bone" r={bones ? 0.018 : 0.038} trim={0} />
      <Ball opacity={opacity} at={palm} r={bones ? 0.025 : 0.041} color={bones ? lime : ivory} />
    </>
  )
}

export function Model({
  pose,
  build,
  head,
  stack,
  tracked,
  barbell,
  inferredArm,
  evidence,
  bones,
  selected,
  side,
}: {
  pose: Pose
  build?: Build
  head?: HeadTrack
  stack?: PlateStack
  tracked?: boolean
  barbell: boolean
  inferredArm?: number
  evidence?: number[] | null
  bones: boolean
  side: number
  selected: Joint | null
}) {
  const { center, chest, bar, tilt, limbs } = pose
  const strength = (side: number, joint: number) =>
    evidence === null ? 0 : (evidence?.[2 * joint + side] ?? 1)
  const opacity = (side: number, joint: number) => (strength(side, joint) < 0.5 ? 0.38 : 1)
  const size = build ?? dimensions(undefined, pose)
  const { stature, upper, forearm, thigh, shin, headHeight } = size
  const headDirection = head
    ? new V(...head.axis).normalize()
    : chest.clone().sub(center).normalize().lerp(axis, 0.32).normalize()
  const pivot = chest.clone().addScaledVector(headDirection, headHeight * 0.94)
  const neck = chest.clone().lerp(pivot, 0.66)
  const scale = stature
  return (
    <group>
      {bones ? (
        <>
          <Link a={center} b={chest} r={0.026 * scale} shape="bone" trim={0} />
          <Link
            a={limbs[0].shoulder}
            b={limbs[1].shoulder}
            r={0.022 * scale}
            shape="bone"
            trim={0}
          />
          <Link a={limbs[0].hip} b={limbs[1].hip} r={0.024 * scale} shape="bone" trim={0} />
        </>
      ) : (
        <Trunk pose={pose} {...size} />
      )}
      <Link
        a={chest}
        b={neck}
        r={bones ? 0.023 * scale : headHeight * 0.295}
        trim={0}
        shape={bones ? 'bone' : 'arm'}
      />
      <Ball at={neck} r={bones ? 0.026 * scale : headHeight * 0.22} color={bones ? dark : ivory} />
      <Head
        at={pivot}
        track={head}
        size={headHeight}
        fallback={tilt * 0.36}
        dim={!!tracked && !head}
      />
      {limbs.map(({ ankle, knee, hip, shoulder, elbow, wrist, toe }, i) => (
        <group key={i}>
          <Link
            a={hip}
            b={knee}
            r={bones ? 0.03 * scale : thigh}
            shape={bones ? 'bone' : 'thigh'}
            trim={bones ? 0.06 : 0.018}
            opacity={Math.min(opacity(i, 0), opacity(i, 1))}
          />
          <Link
            a={knee}
            b={ankle}
            r={bones ? 0.026 * scale : shin}
            shape={bones ? 'bone' : 'shin'}
            trim={bones ? 0.06 : 0.018}
            opacity={Math.min(opacity(i, 1), opacity(i, 2))}
          />
          <Link
            color={inferredArm === i ? amber : ivory}
            a={shoulder}
            b={elbow}
            r={bones ? 0.025 * scale : upper}
            shape={bones ? 'bone' : 'arm'}
            trim={bones ? 0.06 : 0.018}
            opacity={Math.min(opacity(i, 4), opacity(i, 5))}
          />
          <Link
            color={inferredArm === i ? amber : ivory}
            a={elbow}
            b={wrist}
            r={bones ? 0.022 * scale : forearm}
            shape={bones ? 'bone' : 'forearm'}
            trim={bones ? 0.06 : 0.018}
            opacity={Math.min(opacity(i, 5), opacity(i, 6))}
          />
          {barbell && <Grip opacity={opacity(i, 6)} {...{ wrist, bar, bones }} />}
          {[hip, knee, ankle, shoulder, elbow, wrist].map((at, j) => (
            <Ball
              key={j}
              at={at}
              r={
                bones
                  ? 0.032 * scale
                  : [
                      thigh * 0.84,
                      thigh * 0.64,
                      shin * 0.62,
                      upper * 1.08,
                      forearm * 0.79,
                      forearm * 0.65,
                    ][j]
              }
              opacity={opacity(i, j >= 3 ? j + 1 : j)}
              color={
                (inferredArm === i && j >= 4) ||
                evidence === null ||
                (evidence && evidence[2 * (j >= 3 ? j + 1 : j) + i] < 0.5)
                  ? amber
                  : bones
                    ? lime
                    : ivory
              }
            />
          ))}
          <group
            scale={scale}
            position={toe.clone().lerp(ankle, 0.55)}
            rotation={[Math.max(0, (ankle.y - toe.y - 0.049) * 5), sides[i] * 0.37, 0]}
          >
            <Ball
              at={new V(0, -0.027, 0)}
              r={0.061}
              scale={[1, 0.68, 2.32]}
              color={ivory}
              opacity={opacity(i, 3)}
            />
            <Ball
              at={new V(0, -0.051, 0)}
              r={0.06}
              scale={[1, 0.29, 2.4]}
              color={dark}
              opacity={opacity(i, 3)}
            />
          </group>
        </group>
      ))}
      {barbell && <Barbell center={bar} stack={stack} />}
      {selected && <AngleGuide pose={pose} joint={selected} side={side} />}
    </group>
  )
}
