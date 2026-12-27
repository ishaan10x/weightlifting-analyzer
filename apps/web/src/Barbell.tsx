import { Color, type Vector3 } from 'three'
export type PlateStack = {
  colors: string[]
  widths: number[]
  score: number
  barKg?: 15 | 20
  radii?: number[]
}
const fallback: PlateStack = { colors: ['#343d44'], widths: [0.095], score: 0 }
function Disc({
  x,
  r,
  w,
  color,
  metal = 0.09,
}: {
  x: number
  r: number
  w: number
  color: string | Color
  metal?: number
}) {
  return (
    <mesh position-x={x} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[r, r, w, 56]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={metal > 0.3 ? 0.34 : 0.59} />
    </mesh>
  )
}
export function Barbell({ center, stack = fallback }: { center: Vector3; stack?: PlateStack }) {
  const short = stack.barKg === 15
  const end = short ? 1.005 : 1.1
  const start = 0.674
  const room = end - start - 0.012
  const fit = Math.min(
    1,
    room /
      Math.max(
        0.001,
        stack.widths.reduce((a, b) => a + b, 0),
      ),
  )
  let cursor = start
  const discs = stack.colors.map((key, i) => {
    const width = stack.widths[i] * fit
    const x = cursor + width / 2
    cursor += width
    const r = stack.radii?.[i] ?? 0.225
    const color = new Color(key)
    const edge = color.clone().multiplyScalar(0.62)
    return (
      <group key={i}>
        <Disc x={x} r={r} w={Math.max(0.001, width - 0.001)} color={color} />
        {[-1, 1].map((sign) => (
          <group key={sign}>
            <Disc x={x + sign * (width / 2 - 0.002)} r={r + 0.0008} w={0.003} color={edge} />
            <Disc x={x + (sign * width) / 2} r={r * 0.92} w={0.0012} color={edge} />
            <Disc x={x + sign * (width / 2 + 0.0009)} r={r * 0.89} w={0.001} color={color} />
            <Disc
              x={x + sign * (width / 2 + 0.0014)}
              r={Math.min(0.084, r * 0.55)}
              w={0.0016}
              color="#9aa3ac"
              metal={0.55}
            />
          </group>
        ))}
      </group>
    )
  })
  return (
    <group position={center}>
      <Disc x={0} r={short ? 0.0125 : 0.014} w={1.31} color="#c2c9cf" metal={0.52} />
      {[1, -1].map((side) => (
        <group key={side} rotation-y={side < 0 ? Math.PI : 0}>
          <Disc x={0.663} r={0.043} w={0.022} color="#a7afb8" metal={0.64} />
          <Disc x={(0.663 + end) / 2} r={0.025} w={end - 0.663} color="#c6cdd1" metal={0.52} />
          {discs}
          {discs.length > 0 && (
            <Disc x={cursor + 0.007} r={0.042} w={0.012} color="#30353b" metal={0.38} />
          )}
          <Disc x={end} r={0.022} w={0.004} color="#292f36" metal={0.45} />
          <Disc x={end + 0.003} r={0.014} w={0.003} color="#88949f" metal={0.55} />
        </group>
      ))}
    </group>
  )
}
