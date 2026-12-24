import { gripUnresolved } from './recording'
import { useMemo } from 'react'
import {
  CanvasTexture,
  LatheGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector2,
  Vector3 as V,
} from 'three'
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
  torso: [0.77, 0.71, 0.68, 0.72, 0.82, 0.93, 0.99, 1, 0.99, 0.94, 0.68],
  head: [0.58, 0.75, 0.84, 0.89, 0.96, 1, 1, 0.96, 0.85, 0.62, 0.18],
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

function Disc({
  x,
  r,
  w,
  color,
  metal = 0.14,
}: {
  x: number
  r: number
  w: number
  color: string
  metal?: number
}) {
  return (
    <mesh position-x={x} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[r, r, w, 64]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={0.47} />
    </mesh>
  )
}

function plateTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const ctx = c.getContext('2d')!
  ctx.translate(256, 256)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#e2e5e9'
  for (let i = 0; i < 2; i++) {
    ctx.font = '900 43px Arial'
    ctx.save()
    ctx.rotate(-0.93)
    for (const char of 'LIFTLAB') {
      ctx.fillText(char, 0, -153)
      ctx.rotate(0.31)
    }
    ctx.restore()
    ctx.font = 'bold 40px Arial'
    ctx.fillText('20', 174, 14)
    ctx.rotate(Math.PI)
  }
  const tex = new CanvasTexture(c)
  tex.colorSpace = SRGBColorSpace
  return tex
}

function Barbell({ center }: { center: V }) {
  const label = useMemo(plateTexture, [])
  return (
    <group position={center}>
      <Disc x={0} r={0.016} w={2.2} color="#b4bdca" metal={0.48} />
      {sides.map((s) => (
        <group key={s} rotation-y={s === 1 ? 0 : Math.PI}>
          <Disc x={0.895} r={0.026} w={0.41} color="#d0d8de" metal={0.5} />
          <Disc x={0.72} r={0.044} w={0.042} color="#919ba5" />
          <Disc x={0.79} r={0.225} w={0.095} color="#262c32" />
          <Disc x={0.838} r={0.208} w={0.004} color="#191e23" />
          <Disc x={0.842} r={0.203} w={0.005} color="#32373c" />
          <Disc x={0.846} r={0.1} w={0.003} color="#21252a" />
          <Disc x={0.852} r={0.066} w={0.022} color="#89969d" metal={0.42} />
          <Disc x={0.884} r={0.046} w={0.045} color="#242930" />
          <Disc x={1.101} r={0.019} w={0.004} color={lime} />
          {[0.752, 0.824, 0.846].map((x) => (
            <Disc key={x} x={x} r={x === 0.846 ? 0.192 : 0.2256} w={0.004} color={lime} />
          ))}
          <Disc x={0.849} r={0.187} w={0.004} color="#262b30" />
          <Disc x={0.852} r={0.11} w={0.004} color="#14171c" />
          <mesh rotation-y={Math.PI / 2} position-x={0.856}>
            <planeGeometry args={[0.44, 0.44]} />
            <meshBasicMaterial map={label} transparent depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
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
  barbell,
  inferredArm,
  evidence,
  bones,
  selected,
  side,
}: {
  pose: Pose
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
  const neck = chest
    .clone()
    .add(new V(0, 0.106 * Math.cos(tilt * 0.55), 0.106 * Math.sin(tilt * 0.55)))
  const skull = neck.clone().add(new V(0, 0.222, 0.024))
  return (
    <group>
      {!bones && (
        <Ball
          at={chest.clone().lerp(center, 0.084)}
          r={0.177}
          scale={[1, 0.46, 0.62]}
          color={ivory}
        />
      )}
      <Link
        a={center}
        b={chest}
        r={bones ? 0.027 : 0.201}
        depth={bones ? 1 : 0.64}
        shape={bones ? 'bone' : 'torso'}
        trim={0.04}
      />
      <Link
        a={limbs[0].shoulder}
        b={limbs[1].shoulder}
        r={bones ? 0.028 : 0.071}
        shape="bone"
        trim={0}
      />
      <Link a={limbs[0].hip} b={limbs[1].hip} r={bones ? 0.03 : 0.085} shape="bone" trim={0} />
      {!bones && <Ball at={center} r={0.16} scale={[1, 0.62, 0.78]} />}
      <Link a={chest} b={neck} r={bones ? 0.028 : 0.068} shape="bone" trim={0} />
      <Ball at={neck} r={bones ? 0.029 : 0.048} />
      <Link a={neck} b={skull} shape="head" r={0.091} depth={1.16} trim={0} />
      {limbs.map(({ ankle, knee, hip, shoulder, elbow, wrist, toe }, i) => (
        <group key={i}>
          <Link
            a={hip}
            b={knee}
            r={bones ? 0.03 : 0.093}
            shape={bones ? 'bone' : 'thigh'}
            opacity={Math.min(opacity(i, 0), opacity(i, 1))}
          />
          <Link
            a={knee}
            b={ankle}
            r={bones ? 0.026 : 0.072}
            shape={bones ? 'bone' : 'shin'}
            opacity={Math.min(opacity(i, 1), opacity(i, 2))}
          />
          <Link
            color={inferredArm === i ? amber : ivory}
            a={shoulder}
            b={elbow}
            r={bones ? 0.025 : 0.061}
            shape={bones ? 'bone' : 'arm'}
            opacity={Math.min(opacity(i, 4), opacity(i, 5))}
          />
          <Link
            color={inferredArm === i ? amber : ivory}
            a={elbow}
            b={wrist}
            r={bones ? 0.022 : 0.052}
            shape={bones ? 'bone' : 'forearm'}
            opacity={Math.min(opacity(i, 5), opacity(i, 6))}
          />
          {barbell && <Grip opacity={opacity(i, 6)} {...{ wrist, bar, bones }} />}
          {[hip, knee, ankle, shoulder, elbow, wrist].map((at, j) => (
            <Ball
              key={j}
              at={at}
              r={bones ? 0.032 : [0.078, 0.055, 0.04, 0.068, 0.04, 0.048][j]}
              opacity={opacity(i, j >= 3 ? j + 1 : j)}
              color={
                (inferredArm === i && j >= 4) ||
                evidence === null ||
                (evidence && evidence[2 * (j >= 3 ? j + 1 : j) + i] < 0.5)
                  ? amber
                  : bones
                    ? lime
                    : j === 5
                      ? ivory
                      : dark
              }
            />
          ))}
          <group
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
      {barbell && <Barbell center={bar} />}
      {selected && <AngleGuide pose={pose} joint={selected} side={side} />}
    </group>
  )
}
