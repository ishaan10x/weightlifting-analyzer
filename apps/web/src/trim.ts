export const maxVideoBytes = 150 * 1024 ** 2
export const minClipSeconds = 0.5
export const maxClipSeconds = 20

export function cleanTitle(name: string) {
  return (
    name
      .replace(/[^a-zA-Z0-9 _-]/g, ' ')
      .trim()
      .slice(0, 48) || 'Lift video'
  )
}

export function clipTitle(name: string) {
  return cleanTitle(name.replace(/\.[^.]*$/, ''))
}

export function initialRange(duration: number) {
  return { start: 0, end: Math.min(maxClipSeconds, Math.floor(duration * 1000) / 1000) }
}

export function validRange(start: number, end: number, duration: number) {
  return (
    [start, end, duration].every(Number.isFinite) &&
    start >= 0 &&
    end <= duration + 0.000001 &&
    end - start >= minClipSeconds - 0.000001 &&
    end - start <= maxClipSeconds + 0.000001
  )
}

export function trimHeaders(start: number, end: number, duration: number): Record<string, string> {
  if (!validRange(start, end, duration)) return {}
  if (start === 0 && duration <= maxClipSeconds && duration - end < 0.001) return {}
  return { 'X-Clip-Start': String(start), 'X-Clip-End': String(end) }
}

export function timeLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const minutes = Math.floor(seconds / 60)
  return minutes + ':' + (Math.floor(seconds) % 60).toString().padStart(2, '0')
}
