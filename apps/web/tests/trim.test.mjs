import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clipTitle,
  cleanTitle,
  initialRange,
  validRange,
  trimHeaders,
  timeLabel,
  maxVideoBytes,
} from '../src/trim.ts'

test('initial range respects source length and the 20 second limit', () => {
  assert.deepEqual(initialRange(45), { start: 0, end: 20 })
  assert.deepEqual(initialRange(3.4567), { start: 0, end: 3.456 })
  assert.equal(maxVideoBytes, 157286400)
})
test('ranges must be finite, ordered and within the source and duration limits', () => {
  assert.equal(validRange(2, 2.5, 10), true)
  assert.equal(validRange(2, 22, 30), true)
  for (const args of [
    [0, 0.49, 10],
    [0, 20.01, 30],
    [-1, 1, 5],
    [2, 1, 5],
    [1, 6, 5],
    [NaN, 2, 5],
    [0, 1, Infinity],
  ]) {
    assert.equal(validRange(...args), false)
  }
})
test('only sends paired headers for trimmed ranges', () => {
  assert.deepEqual(trimHeaders(0, 4, 4), {})
  assert.deepEqual(trimHeaders(0, 4.123, 4.1237), {})
  assert.deepEqual(trimHeaders(0, 20, 40), { 'X-Clip-Start': '0', 'X-Clip-End': '20' })
  assert.deepEqual(trimHeaders(2.5, 8.1, 12), { 'X-Clip-Start': '2.5', 'X-Clip-End': '8.1' })
  assert.deepEqual(trimHeaders(0, 22, 40), {})
})
test('titles are safe for headers and elapsed time is readable', () => {
  assert.equal(clipTitle('Snatch 80kg.MOV'), 'Snatch 80kg')
  assert.equal(cleanTitle('  Snatch 80.5  '), 'Snatch 80 5')
  assert.equal(clipTitle('...'), 'Lift video')
  assert.equal(timeLabel(125.8), '2:05')
  assert.equal(timeLabel(NaN), '0:00')
})
