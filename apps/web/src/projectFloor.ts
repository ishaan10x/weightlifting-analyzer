type Point = [number, number]
export type GroundPoint = { image: Point; world: Point }

function validProjection(matrix?: number[][]): matrix is number[][] {
  return (
    matrix?.length === 3 && matrix.every((row) => row.length === 3 && row.every(Number.isFinite))
  )
}

export function groundPoint(matrix: number[][], image: Point): GroundPoint | null {
  const [u, v] = image
  if (!validProjection(matrix) || !(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return null
  const [[ux, uz, u0], [vx, vz, v0], [wx, wz, w0]] = matrix
  // Solve U-uW = 0 and V-vW = 0 for the ground-plane coordinates.
  const a = ux - u * wx,
    b = uz - u * wz,
    c = u * w0 - u0
  const d = vx - v * wx,
    e = vz - v * wz,
    f = v * w0 - v0
  const det = a * e - b * d
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(d), Math.abs(e))
  if (!scale || Math.abs(det) <= scale * scale * 1e-8) return null
  const x = (c * e - b * f) / det,
    z = (a * f - c * d) / det
  if (!(Math.abs(x) <= 4 && Math.abs(z) <= 4)) return null
  const w = wx * x + wz * z + w0
  if (!(w > 0)) return null
  const sensitivity = Math.abs(w / det) * Math.max(Math.hypot(e, d), Math.hypot(b, a))
  // At a grazing angle a small image error can imply a large displacement.
  if (!Number.isFinite(sensitivity) || sensitivity > 60) return null
  return { image, world: [x, z] }
}
type Line = [Point, Point]
type Floor = { minor: Line[]; major: Line[]; axes: Line[]; ruler: Line[]; label: Point | null }

export function projectFloor(matrix?: number[][]): Floor | null {
  if (!validProjection(matrix)) return null
  const minDepth = 1e-8 * Math.max(...matrix[2].map(Math.abs))
  if (!minDepth) return null
  const project = ([x, z]: Point) => matrix.map(([a, b, c]) => a * x + b * z + c)
  const divide = ([u, v, w]: number[]): Point => [u / w, v / w]
  const bounds = ([u, v, w]: number[]) => [w - minDepth, u, w - u, v, w - v]
  function line(start: Point, end: Point): Line | null {
    const a = project(start),
      b = project(end)
    const first = bounds(a),
      last = bounds(b)
    let lo = 0,
      hi = 1
    // Restrict the world segment in homogeneous coordinates before dividing
    // by depth. Each viewport boundary is linear in segment position.
    for (let i = 0; i < first.length; i++) {
      const x = first[i],
        y = last[i]
      if (x < 0 && y < 0) return null
      if (x < 0) lo = Math.max(lo, x / (x - y))
      if (y < 0) hi = Math.min(hi, x / (x - y))
    }
    if (lo >= hi) return null
    const at = (t: number) => divide(a.map((v, i) => v + t * (b[i] - v)))
    return [at(lo), at(hi)]
  }
  const floor: Floor = { minor: [], major: [], axes: [], ruler: [], label: null }
  const append = (list: Line[], a: Point, b: Point) => {
    const segment = line(a, b)
    if (segment) list.push(segment)
  }
  for (let i = -8; i <= 8; i++) {
    const m = i / 2
    const list = i === 0 ? floor.axes : i % 2 ? floor.minor : floor.major
    append(list, [m, -4], [m, 4])
    append(list, [-4, m], [4, m])
  }
  const label = project([0.75, 0.98])
  if (bounds(label).every((n) => n > 0)) {
    const left = project([0.5, 0.83]),
      right = project([1, 0.83])
    if (bounds(left).every((n) => n > 0) && bounds(right).every((n) => n > 0)) {
      floor.label = divide(label)
      floor.ruler.push([divide(left), divide(right)])
      for (const x of [0.5, 1]) append(floor.ruler, [x, 0.802], [x, 0.858])
    }
  }
  return floor
}

export function drawProjectedFloor(
  ctx: CanvasRenderingContext2D,
  floor: Floor,
  displayWidth: number,
) {
  const { width, height } = ctx.canvas
  const pixel = Math.max(1, width / (displayWidth || width))
  function stroke(lines: Line[], color: string, weight: number) {
    ctx.beginPath()
    for (const [[x, y], [u, v]] of lines) {
      ctx.moveTo(x * width, y * height)
      ctx.lineTo(u * width, v * height)
    }
    ctx.strokeStyle = color
    ctx.lineWidth = weight * pixel
    ctx.stroke()
  }
  ctx.save()
  stroke(floor.minor, '#d1e6ec2e', 0.65)
  stroke(floor.major, '#d1e6ec55', 0.85)
  stroke(floor.axes, '#9bdce17a', 1.1)
  if (floor.label && floor.ruler.length) {
    const [[x, y], [u, v]] = floor.ruler[0]
    if (Math.hypot((u - x) * width, (v - y) * height) > 14 * pixel) {
      stroke(floor.ruler, '#a4e3efdd', 1.5)
      ctx.font = `500 ${10 * pixel}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#d2f4f9'
      ctx.shadowColor = '#000'
      ctx.shadowBlur = 2 * pixel
      ctx.fillText('0.5 m', floor.label[0] * width, floor.label[1] * height)
    }
  }
  ctx.restore()
}

export function drawGroundRuler(
  ctx: CanvasRenderingContext2D,
  points: GroundPoint[],
  displayWidth: number,
) {
  if (!points.length) return
  const { width, height } = ctx.canvas
  const pixel = Math.max(1, width / (displayWidth || width))
  const positions = points.map(({ image: [u, v] }) => [u * width, v * height] as Point)
  ctx.save()
  ctx.strokeStyle = '#a4e3ef'
  ctx.fillStyle = '#152d35'
  ctx.lineWidth = 2 * pixel
  if (positions.length === 2) {
    ctx.beginPath()
    ctx.moveTo(...positions[0])
    ctx.lineTo(...positions[1])
    ctx.stroke()
  }
  for (const [x, y] of positions) {
    ctx.beginPath()
    ctx.arc(x, y, 4 * pixel, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}
