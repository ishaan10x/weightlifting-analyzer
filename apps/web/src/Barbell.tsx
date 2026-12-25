import { Vector3 } from 'three'
import type { ThreeElements } from '@react-three/fiber'

export type PlateStack = { colors: string[]; widths: number[]; score: number; barKg?: 15 | 20 }

const palette: Record<string, string> = {
  red: '#c92b32',
  blue: '#1764b7',
  yellow: '#e5bd24',
  green: '#18824a',
  white: '#e8e9e7',
  black: '#22282b',
  chrome: '#a8b2b8',
}
function Disc({
  x,
  radius,
  width,
  color,
  metal = 0.18,
}: {
  x: number
  radius: number
  width: number
  color: string
  metal?: number
}) {
  return (
    <mesh position-x={x} rotation-z={Math.PI / 2}>
      <cylinderGeometry args={[radius, radius, width, 64]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={0.4} />
    </mesh>
  )
}

export function Barbell({ center, stack }: { center: Vector3; stack?: PlateStack }) {
  const confidence = stack ? Math.max(0.3, Math.min(1, stack.score)) : 0.55
  return (
    <group position={center}>
      <Disc
        x={0}
        radius={stack?.barKg === 15 ? 0.014 : 0.016}
        width={stack?.barKg === 15 ? 2.01 : 2.2}
        color="#b9c1c8"
        metal={0.65}
      />
      {[1, -1].map((side) => (
        <group key={side} rotation-y={side < 0 ? Math.PI : 0}>
          <Disc
            x={0.895}
            radius={0.026}
            width={stack?.barKg === 15 ? 0.35 : 0.41}
            color="#c3cbd1"
            metal={0.65}
          />
          {stack &&
            stack.colors.length === stack.widths.length &&
            stack.colors.map((key, i) => {
              const width = Math.min(0.12, Math.max(0.012, stack.widths[i]))
              const inner =
                0.69 +
                stack.widths
                  .slice(0, i)
                  .reduce((sum, value) => sum + Math.min(0.12, Math.max(0.012, value)), 0)
              const x = inner + width / 2
              const color = palette[key] ?? '#505960'
              return (
                <group key={i}>
                  <Disc x={x} radius={0.225} width={width} color={color} />
                  <Disc
                    x={x - width / 2 + 0.004}
                    radius={0.202}
                    width={0.008}
                    color="#e4e8e966"
                    metal={0.45}
                  />
                  <Disc x={x + width / 2 - 0.004} radius={0.202} width={0.008} color="#10151988" />
                  <Disc
                    x={x + width / 2 + 0.007}
                    radius={0.072}
                    width={0.025}
                    color="#a5afb5"
                    metal={0.6}
                  />
                  <Disc
                    x={x + width / 2 + 0.02}
                    radius={0.043}
                    width={0.008}
                    color="#252b30"
                    metal={0.5}
                  />
                  <mesh position-x={x} rotation-y={Math.PI / 2}>
                    <cylinderGeometry args={[0.12, 0.12, 0.004, 48]} />
                    <meshStandardMaterial
                      color="#d5d9db"
                      metalness={0.25}
                      roughness={0.48}
                      transparent={confidence < 0.999}
                      opacity={confidence}
                    />
                  </mesh>
                </group>
              )
            })}
          <Disc x={1.13} radius={0.045} width={0.032} color="#818b92" metal={0.65} />
          <Disc x={1.155} radius={0.034} width={0.012} color="#d3d9dd" metal={0.8} />
        </group>
      ))}
    </group>
  )
}
