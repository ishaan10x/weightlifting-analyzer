import type { Recording } from './recording.ts'
import type { detectReps } from './reps.ts'
import './repPicker.css'

function timestamp(time: number) {
  const tenths = Math.round(time * 10)
  const minutes = Math.floor(tenths / 600)
  const seconds = Math.floor((tenths % 600) / 10)
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths % 10}`
}

export function RepPicker({
  reps,
  selected,
  select,
  clip,
}: {
  reps: ReturnType<typeof detectReps>
  selected: number | null
  select: (index: number | null) => void
  clip: Recording
}) {
  if (reps.length < 2) return null
  return (
    <select
      className="repPicker"
      aria-label="Repetition"
      value={selected === null ? '' : selected}
      data-selected={selected !== null}
      onChange={(e) => select(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">Entire set · {reps.length} reps</option>
      {reps.map(({ start, end }, index) => (
        <option key={start} value={index}>
          Rep {index + 1} · {timestamp(clip.frames[start].time)}–{timestamp(clip.frames[end].time)}
        </option>
      ))}
    </select>
  )
}
