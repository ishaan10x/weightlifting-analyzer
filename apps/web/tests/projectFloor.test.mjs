import assert from 'node:assert/strict'
import test from 'node:test'
import { groundPoint } from '../src/projectFloor.ts'

test('unprojects ground points in metres and rejects unsupported image positions', () => {
  const projection = [
    [0.2, 0.01, 0.5],
    [0.01, 0.2, 0.5],
    [0.02, 0.1, 1],
  ]
  const image = (x, z) => {
    const [u, v, w] = projection.map(([a, b, c]) => a * x + b * z + c)
    return [u / w, v / w]
  }
  const a = groundPoint(projection, image(0, 0)).world
  const b = groundPoint(projection, image(1, 1)).world
  assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - Math.SQRT2) < 1e-10)
  assert.equal(
    groundPoint(
      [
        [0.05, 0, 0.5],
        [0, 0.05, 0.5],
        [0, 0, 1],
      ],
      [0.75, 0.5],
    ),
    null,
  )
  assert.equal(
    groundPoint(
      [
        [0.1, 0, 0.5],
        [0, 0.0001, 0.5],
        [0, 0, 1],
      ],
      [0.5, 0.5],
    ),
    null,
  )
  assert.equal(
    groundPoint(
      projection.map((row) => row.map((n) => -n)),
      image(0, 0),
    ),
    null,
  )
})
