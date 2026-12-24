import test from 'node:test'
import assert from 'node:assert/strict'
import { observationIndex, drawSource } from '../src/sourceDrawing.ts'

test('maps each side to interleaved visibility without toes', () => {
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

test('connects interleaved observations on the same limb, with distinct occluded markers', () => {
  const lines = [],
    colors = []
  let start
  const ctx = new Proxy(
    {
      moveTo(x) {
        start = x
      },
      lineTo(x) {
        lines.push([start, x])
      },
      fill() {
        colors.push(this.fillStyle)
      },
    },
    { get: (o, k) => o[k] ?? (() => {}) },
  )
  const f = {
    observations: Array.from({ length: 12 }, (_, i) => [i / 16, 0.5]),
    visibility: Array(14).fill(0.95),
    occluded: Array.from({ length: 14 }, (_, i) => i === 13),
  }
  drawSource(ctx, { naturalWidth: 16, naturalHeight: 16 }, { frames: [f] }, f, false, false, true)
  assert.deepEqual(lines, [
    [0, 2],
    [2, 4],
    [0, 6],
    [6, 8],
    [8, 10],
    [1, 3],
    [3, 5],
    [1, 7],
    [7, 9],
    [9, 11],
    [0, 1],
    [6, 7],
  ])
  assert.equal(colors.filter((c) => c === '#ffbc60').length, 1)
  assert.equal(colors.at(-1), '#ffbc60')
})

test('weak detector points keep amber color at reduced opacity', () => {
  const calls = []
  const target = {}
  const ctx = new Proxy(target, {
    get: (o, key) => o[key] ?? ((...args) => calls.push([key, ...args])),
    set: (o, key, value) => {
      o[key] = value
      calls.push(['set', key, value])
      return true
    },
  })
  const img = { naturalWidth: 100, naturalHeight: 100 }
  const frame = {
    observations: Array.from({ length: 12 }, () => [0.5, 0.5]),
    visibility: Array(14).fill(0.9),
  }
  frame.visibility[0] = 0.1
  drawSource(ctx, img, { frames: [frame] }, frame, false, false, true)
  assert.ok(calls.some((c) => c[0] === 'set' && c[1] === 'globalAlpha' && c[2] === 0.4))
  assert.ok(calls.some((c) => c[0] === 'set' && c[1] === 'fillStyle' && c[2] === '#ffbc60'))
})
