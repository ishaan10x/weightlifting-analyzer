import test from 'node:test'
import assert from 'node:assert/strict'
import {
  profileName,
  readBodyProfiles,
  writeBodyProfiles,
  upsertBodyProfile,
  validMeasurements,
  profileStorageKey,
} from '../src/profiles.ts'

function store() {
  const data = new Map()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
}
test('validates measurements and drops malformed values', () => {
  assert.deepEqual(validMeasurements({ height: 180, grip: 0, torso: '50', unknown: 4 }), {
    height: 180,
  })
  assert.deepEqual(validMeasurements(null), {})
  assert.deepEqual(validMeasurements({ height: Infinity }), {})
})
test('named profiles round trip independently and support updates and renames', () => {
  const storage = store()
  const first = upsertBodyProfile([], '  Athlete   A ', { height: 180 })
  const second = upsertBodyProfile(first, 'Athlete B', { grip: 90 })
  const renamed = upsertBodyProfile(second, 'Athlete C', { height: 182 }, 'Athlete A')
  assert.equal(profileName('  Athlete   A '), 'Athlete A')
  assert.equal(writeBodyProfiles(storage, renamed), true)
  assert.deepEqual(readBodyProfiles(storage), [
    { name: 'Athlete C', measurements: { height: 182 } },
    { name: 'Athlete B', measurements: { grip: 90 } },
  ])
  assert.equal(upsertBodyProfile(renamed, 'athlete b', { height: 180 }), null)
  assert.equal(upsertBodyProfile([], '', { height: 180 }), null)
  assert.equal(upsertBodyProfile([], 'Empty', {}), null)
  assert.equal(
    writeBodyProfiles(
      storage,
      renamed.filter((p) => p.name !== 'Athlete B'),
    ),
    true,
  )
  assert.equal(readBodyProfiles(storage).length, 1)
})
test('handles corrupt or unavailable browser storage', () => {
  const storage = store()
  storage.setItem(profileStorageKey, '{')
  assert.deepEqual(readBodyProfiles(storage), [])
  storage.setItem(
    profileStorageKey,
    JSON.stringify([
      null,
      { name: 'A', measurements: { height: 180 } },
      { name: 'a', measurements: { height: 170 } },
    ]),
  )
  assert.equal(readBodyProfiles(storage).length, 1)
  const blocked = {
    getItem() {
      throw Error()
    },
    setItem() {
      throw Error()
    },
  }
  assert.deepEqual(readBodyProfiles(blocked), [])
  assert.equal(writeBodyProfiles(blocked, []), false)
})
