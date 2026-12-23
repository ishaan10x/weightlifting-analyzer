import { useMemo } from 'react'
import type { Recording } from './recording.ts'
import { recordedChoices, type RecordedChoice } from './recordedReference.ts'
import './referenceSelector.css'

export function ReferenceSelector({
  clips,
  target,
  rep,
  value,
  onChange,
}: {
  clips: Recording[]
  target: Recording
  rep: number | null
  value: RecordedChoice | null
  onChange: (choice: RecordedChoice | null) => void
}) {
  const choices = useMemo(() => recordedChoices(clips, target, rep), [clips, target, rep])
  if (!choices.length) {
    return (
      <span className="sampleLabel">
        <i aria-hidden="true" />
        Sample snatch
      </span>
    )
  }
  const selected = value
    ? choices.findIndex(({ choice }) => choice.name === value.name && choice.rep === value.rep)
    : -1
  return (
    <span className="sampleLabel recordedReferencePicker">
      <i aria-hidden="true" />
      <select
        aria-label="Comparison lift"
        title="Choose an illustrated or recorded snatch for comparison"
        value={selected === -1 ? '' : selected}
        onChange={(e) =>
          onChange(e.target.value === '' ? null : choices[Number(e.target.value)].choice)
        }
      >
        <option value="">Sample snatch</option>
        {choices.map(({ choice, label }, index) => (
          <option key={JSON.stringify(choice)} value={index}>
            {label}
          </option>
        ))}
      </select>
    </span>
  )
}
