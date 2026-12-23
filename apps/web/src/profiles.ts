import { fields, type Profile } from './calibration.ts'

export type BodyProfile = { name: string; measurements: Profile }
export type ProfileStore = {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}
export const profileStorageKey = 'liftlab:body-profiles:v1'
export const profileKeys = Object.keys(fields) as (keyof Profile)[]

export function validMeasurements(value: unknown): Profile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const data = value as Record<string, unknown>
  return Object.fromEntries(
    profileKeys.flatMap((key) => {
      const n = data[key]
      return typeof n === 'number' &&
        Number.isFinite(n) &&
        n >= fields[key][1] &&
        n <= fields[key][2]
        ? [[key, n]]
        : []
    }),
  )
}

export function profileName(value: string) {
  return value.trim().replace(/\s+/g, ' ').slice(0, 48)
}

export function readBodyProfiles(storage: ProfileStore): BodyProfile[] {
  try {
    const data: unknown = JSON.parse(storage.getItem(profileStorageKey) || '[]')
    if (!Array.isArray(data)) return []
    const result: BodyProfile[] = []
    for (const item of data) {
      if (!item || typeof item.name !== 'string') continue
      const name = profileName(item.name)
      const measurements = validMeasurements(item.measurements)
      if (
        !name ||
        !Object.keys(measurements).length ||
        result.some((p) => p.name.toLowerCase() === name.toLowerCase())
      )
        continue
      result.push({ name, measurements })
    }
    return result
  } catch {
    return []
  }
}

export function writeBodyProfiles(storage: ProfileStore, profiles: BodyProfile[]): boolean {
  try {
    storage.setItem(profileStorageKey, JSON.stringify(profiles))
    return true
  } catch {
    return false
  }
}

export function upsertBodyProfile(
  profiles: BodyProfile[],
  name: string,
  measurements: Profile,
  previous?: string,
): BodyProfile[] | null {
  name = profileName(name)
  const clean = validMeasurements(measurements)
  if (
    !name ||
    !Object.keys(clean).length ||
    profiles.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.name !== previous)
  )
    return null
  const entry = { name, measurements: clean }
  return previous && profiles.some((p) => p.name === previous)
    ? profiles.map((p) => (p.name === previous ? entry : p))
    : [...profiles, entry]
}
