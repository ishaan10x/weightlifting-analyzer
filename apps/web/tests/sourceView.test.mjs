import test from 'node:test'
import assert from 'node:assert/strict'
import { observationIndex, drawSource } from '../src/sourceDrawing.ts'

test('maps side-grouped observations to interleaved visibility without toes', () => {
  assert.deepEqual(
    Array.from({ length: 6 }, (_, j) => observationIndex(0, j)),
    [0, 2, 4, 8, 10, 12],
  )
  assert.deepEqual(
    Array.from({ length: 6 }, (_, j) => observationIndex(1, j)),
    [1, 3, 5, 9, 11, 13],
  )
})
test('draws synchronized image, both plate paths and observed joints', () => {
  const calls = []
  const ctx = new Proxy(
    {},
    {
      get: (o, k) => o[k] ?? ((...args) => calls.push([k, ...args])),
      set: (o, k, v) => {
        o[k] = v
        return true
      },
    },
  )
  const image = { naturalWidth: 100, naturalHeight: 80 }
  const plate = { pixel: [10, 20], secondaryPixel: [40, 20] }
  const frame = {
    plate,
    observations: Array.from({ length: 12 }, () => [0.5, 0.25]),
    visibility: Array(14).fill(0.8),
  }
  drawSource(ctx, image, { frames: [frame] }, frame, true, true, true)
  assert.equal(calls[0][0], 'drawImage')
  assert.equal(calls.filter((c) => c[0] === 'arc').length, 14)
  assert.ok(calls.some((c) => c[0] === 'lineTo' && c[1] === 40))
  assert.ok(calls.some((c) => c[0] === 'arc' && c[1] === 50 && c[2] === 20))
})
