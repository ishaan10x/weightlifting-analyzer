import { Canvas, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { CanvasTexture, CatmullRomCurve3, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { duration, sample, type Joint, type Pose } from './motion'
import { ReferenceRig } from './ReferenceRig'
import type { Build, HeadTrack } from './dimensions'
import type { PlateStack } from './Barbell'
import { Model } from './Model'

export const views = {
  '3D': [5.2, 1.55, 4.6],
  Front: [0, 0, 7],
  Side: [7, 0, 0],
  Top: [0, 7, 0.0001],
}
export type View = keyof typeof views
export type CameraRequest = { view: View; action?: 'in' | 'out' }
export type Layers = { barbell: boolean; path: boolean; bones: boolean; guides: boolean }

function Rig({ request, onRotate }: { request: CameraRequest; onRotate: () => void }) {
  const { camera, gl, invalidate, size } = useThree()
  const controls = useRef<OrbitControls | null>(null)
  const scale = Math.min(size.width / 2.88, (size.height - 76) / 2.48)
  const previous = useRef(scale)
  useLayoutEffect(() => {
    const control = new OrbitControls(camera, gl.domElement)
    controls.current = control
    control.maxPolarAngle = Math.PI / 2 + 0.08
    control.zoomSpeed = 0.75
    const redraw = () => invalidate()
    control.addEventListener('change', redraw)
    let last = camera.quaternion.clone()
    const start = () => {
      last = camera.quaternion.clone()
    }
    const end = () => {
      if (last.angleTo(camera.quaternion) > 0.001) onRotate()
    }
    control.addEventListener('start', start)
    control.addEventListener('end', end)
    return () => {
      control.removeEventListener('change', redraw)
      control.dispose()
    }
  }, [camera, gl, invalidate, onRotate])
  useLayoutEffect(() => {
    const c = controls.current!
    c.minZoom = scale * 0.55
    c.maxZoom = scale * 4
    camera.zoom *= scale / previous.current
    previous.current = scale
    camera.updateProjectionMatrix()
    c.update()
    invalidate()
  }, [scale, camera, invalidate])
  useLayoutEffect(() => {
    const c = controls.current!
    if (request.action) {
      camera.zoom *= request.action === 'in' ? 1.2 : 1 / 1.2
    } else {
      c.target.set(0, 0.99, 0)
      camera.position.copy(c.target).add(new Vector3(...views[request.view]))
      camera.zoom = previous.current
    }
    camera.zoom = Math.min(c.maxZoom, Math.max(c.minZoom, camera.zoom))
    camera.updateProjectionMatrix()
    c.update()
    invalidate()
  }, [request, camera, invalidate])
  return null
}

const floorWidth = 8

function metricGrid(ctx: CanvasRenderingContext2D, size: number) {
  const origin = size / 2
  const pixelsPerMetre = size / floorWidth
  const xz = (m: number) => origin + m * pixelsPerMetre
  const fade = ctx.createRadialGradient(origin, origin, size / 14, origin, origin, size / 2)
  fade.addColorStop(0, '#d1e6ec')
  fade.addColorStop(1, '#d1e6ec00')
  ctx.strokeStyle = fade
  for (const major of [false, true]) {
    ctx.globalAlpha = major ? 0.49 : 0.26
    ctx.lineWidth = major ? 3 : 2
    ctx.beginPath()
    for (let i = -floorWidth + 1; i < floorWidth; i++) {
      if (i === 0 || (i % 2 === 0) !== major) continue
      const at = xz(i / 2)
      ctx.moveTo(0, at)
      ctx.lineTo(size, at)
      ctx.moveTo(at, 0)
      ctx.lineTo(at, size)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = 0.56
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(0, origin)
  ctx.lineTo(size, origin)
  ctx.moveTo(origin, 0)
  ctx.lineTo(origin, size)
  ctx.stroke()

  const left = xz(0.5),
    right = xz(1),
    markerZ = xz(0.83),
    tick = pixelsPerMetre * 0.028
  ctx.globalAlpha = 1
  ctx.lineWidth = 4
  ctx.strokeStyle = '#a4e3ef'
  ctx.beginPath()
  ctx.moveTo(left, markerZ)
  ctx.lineTo(right, markerZ)
  for (const x of [left, right]) {
    ctx.moveTo(x, markerZ - tick)
    ctx.lineTo(x, markerZ + tick)
  }
  ctx.stroke()
  ctx.fillStyle = '#d2f4f9'
  ctx.font = '500 30px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('0.5 m', (left + right) / 2, markerZ + pixelsPerMetre * 0.15)
}

function floorMap(kind: 'ambient' | 'metric' | 'shadow') {
  const canvas = document.createElement('canvas')
  const n = kind === 'shadow' ? 128 : 2048
  canvas.width = canvas.height = n
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2)
  if (kind === 'metric') {
    metricGrid(ctx, n)
  } else if (kind === 'ambient') {
    g.addColorStop(0, '#ffffff76')
    g.addColorStop(1, '#ffffff00')
    ctx.strokeStyle = g
    ctx.lineWidth = 2
    for (let i = 0; i < n; i += 64) {
      ctx.moveTo(0, i)
      ctx.lineTo(n, i)
      ctx.moveTo(i, 0)
      ctx.lineTo(i, n)
    }
    ctx.stroke()
  } else {
    g.addColorStop(0, '#000000db')
    g.addColorStop(1, '#00000000')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, n, n)
  }
  return new CanvasTexture(canvas)
}

function Floor({ pose, metric }: { pose: Pose; metric: boolean }) {
  const grid = useMemo(() => floorMap(metric ? 'metric' : 'ambient'), [metric])
  const shadow = useMemo(() => floorMap('shadow'), [])
  useEffect(() => () => grid.dispose(), [grid])
  useEffect(() => () => shadow.dispose(), [shadow])
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[floorWidth, floorWidth]} />
        <meshBasicMaterial transparent depthWrite={false} map={grid} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.001}>
        <planeGeometry args={[2.3, 1.5]} />
        <meshBasicMaterial transparent depthWrite={false} opacity={0.69} map={shadow} />
      </mesh>
      {pose.limbs.map(({ ankle }, i) => (
        <mesh rotation-x={-Math.PI / 2} position={[ankle.x, 0.002, ankle.z + 0.07]} key={i}>
          <planeGeometry args={[0.45, 0.6]} />
          <meshBasicMaterial transparent depthWrite={false} map={shadow} />
        </mesh>
      ))}
    </group>
  )
}

function Path({
  pose,
  barTrack,
  tracked,
}: {
  pose: Pose
  barTrack?: (Vector3 | null)[]
  tracked: boolean
}) {
  const curves = useMemo(() => {
    const paths: Vector3[][] = []
    let segment: Vector3[] = []
    const points =
      barTrack ?? Array.from({ length: 201 }, (_, i) => sample((duration * i) / 200).bar)
    for (const point of points) {
      if (!point) {
        segment = []
        continue
      }
      const at = point.clone().add(new Vector3(1.12, 0, 0))
      if (!segment.length) paths.push(segment)
      if (!segment.length || at.distanceToSquared(segment[segment.length - 1]) > 1e-10)
        segment.push(at)
    }
    return paths.filter((s) => s.length > 1).map((s) => new CatmullRomCurve3(s))
  }, [barTrack])
  return (
    <group>
      {curves.map((curve, i) => (
        <mesh key={i}>
          <tubeGeometry args={[curve, Math.max(12, curve.points.length * 2), 0.005, 8, false]} />
          <meshBasicMaterial color="#bcfd56" transparent opacity={0.82} depthTest={false} />
        </mesh>
      ))}
      {(!barTrack || tracked) && (
        <mesh position={pose.bar.clone().add(new Vector3(1.12, 0, 0))}>
          <sphereGeometry args={[0.019]} />
          <meshBasicMaterial color="#bcfd56" transparent depthTest={false} />
        </mesh>
      )}
    </group>
  )
}

export function Scene({
  build,
  head,
  stack,
  reference,
  sampleReference,
  pose,
  layers,
  grid = false,
  barTrack,
  tracked,
  inferredArm,
  evidence,
  joint,
  side,
  request,
  onRotate,
}: {
  pose: Pose
  layers: Layers
  build: Build
  head?: HeadTrack
  stack?: PlateStack
  grid?: boolean
  reference?: Pose | null
  sampleReference: boolean
  inferredArm?: number
  evidence?: number[] | null
  barTrack?: (Vector3 | null)[]
  tracked: boolean
  side: number
  joint: Joint
  request: CameraRequest
  onRotate: () => void
}) {
  return (
    <Canvas
      orthographic
      frameloop="demand"
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      fallback={<p>Enable WebGL 2 to display the interactive lifter.</p>}
    >
      <Rig request={request} onRotate={onRotate} />
      <hemisphereLight args={['#e9f3ff', '#8893a2', 1.15]} />
      <directionalLight position={[3, 5, 3]} intensity={2.35} />
      <directionalLight position={[-3, 3, -3]} intensity={3.6} color="#c9dbfa" />
      <directionalLight position={[-2, 1, 3]} intensity={0.52} />
      <Floor pose={pose} metric={grid} />
      <Model
        {...{ build, head, stack, tracked }}
        pose={pose}
        inferredArm={inferredArm}
        evidence={evidence}
        barbell={layers.barbell}
        bones={layers.bones}
        side={side}
        selected={layers.guides ? joint : null}
      />
      {reference && <ReferenceRig pose={reference} drawGrip={sampleReference} />}
      {layers.path && <Path {...{ pose, barTrack, tracked }} />}
    </Canvas>
  )
}
