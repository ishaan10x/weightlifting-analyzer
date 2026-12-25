import { useEffect, useRef, useState } from 'react'
import { Layers3, X } from 'lucide-react'
import type { PlateStack } from './Barbell'
import './plateControls.css'

const plates = [
  { key: 'red', kg: 25, width: 0.089 },
  { key: 'blue', kg: 20, width: 0.076 },
  { key: 'yellow', kg: 15, width: 0.062 },
  { key: 'green', kg: 10, width: 0.052 },
  { key: 'white', kg: 5, width: 0.032 },
  { key: 'red', kg: 2.5, width: 0.019 },
  { key: 'blue', kg: 1.25, width: 0.014 },
] as const
const colors: Record<string, string> = {
  red: '#c92b32',
  blue: '#1764b7',
  yellow: '#e5bd24',
  green: '#18824a',
  white: '#e8e9e7',
}
type Saved = { stack: PlateStack; barKg: 15 | 20 }
const keyFor = (name: string) => 'liftlab:plate-stack:v1:' + name

function valid(value: unknown): value is Saved {
  const x = value as Saved
  return (
    !!x &&
    !!x.stack &&
    Array.isArray(x.stack.colors) &&
    Array.isArray(x.stack.widths) &&
    x.stack.colors.length === x.stack.widths.length &&
    x.stack.colors.length <= 8 &&
    x.stack.colors.every((c) => c in colors) &&
    x.stack.widths.every((w) => Number.isFinite(w) && w > 0 && w <= 0.12) &&
    Number.isFinite(x.stack.score) &&
    (x.barKg === 15 || x.barKg === 20)
  )
}

export function PlateControls({
  clipName,
  detected,
  onChange,
}: {
  clipName: string
  detected?: PlateStack
  onChange: (stack: PlateStack | undefined) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [counts, setCounts] = useState<number[]>(plates.map(() => 0))
  const [barKg, setBarKg] = useState<15 | 20>(20)
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState<Saved | null>(null)
  const [storage, setStorage] = useState(true)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(keyFor(clipName))
      const value = raw ? JSON.parse(raw) : null
      setSaved(valid(value) ? value : null)
      setStorage(true)
    } catch {
      setSaved(null)
      setStorage(false)
    }
  }, [clipName])
  function manual(): Saved {
    const selected = plates.flatMap((p, i) =>
      Array.from({ length: Math.min(8, counts[i]) }, () => p),
    )
    return {
      stack: {
        colors: selected.map((p) => p.key),
        widths: selected.map((p) => p.width),
        score: 1,
        barKg,
      },
      barKg,
    }
  }
  function save(value: Saved) {
    try {
      localStorage.setItem(keyFor(clipName), JSON.stringify(value))
      setSaved(value)
      setMessage('Appearance saved in this browser for this clip.')
    } catch {
      setStorage(false)
      setMessage('Browser storage is unavailable.')
    }
  }
  return (
    <>
      <button
        className="plateControlButton"
        title="Plate appearance"
        aria-label="Plate appearance"
        onClick={() => {
          setMessage('')
          dialog.current?.showModal()
        }}
      >
        <Layers3 />
      </button>
      <dialog className="plateDialog" aria-label="Plate appearance" ref={dialog}>
        <header>
          <h2>Plate appearance</h2>
          <button aria-label="Close plate appearance" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </header>
        <p>Set the 3D appearance only. This does not change detected weights.</p>
        <section>
          <h3>Automatic appearance</h3>
          <button
            disabled={!detected}
            onClick={() => {
              onChange(detected)
              setMessage(detected ? 'Detected appearance applied.' : '')
            }}
          >
            Use detected appearance
          </button>
          <button
            onClick={() => {
              onChange(undefined)
              setMessage('Automatic appearance restored.')
            }}
          >
            Reset to automatic
          </button>
          {!detected && <small>No detected plate appearance is available for this clip.</small>}
        </section>
        <section>
          <h3>Known plates per sleeve</h3>
          <p>
            Choose exact IWF colors. The same stack is shown on both sides, ordered smallest to
            largest.
          </p>
          {plates.map((plate, i) => (
            <label className="plateCount" key={i}>
              <span>
                <i style={{ background: colors[plate.key] }} />
                {plate.kg} kg
              </span>
              <input
                aria-label={plate.kg + ' kg plates'}
                type="number"
                min="0"
                max="8"
                step="1"
                value={counts[i]}
                onChange={(e) =>
                  setCounts((previous) =>
                    previous.map((n, j) =>
                      j === i ? Math.max(0, Math.min(8, Number(e.target.value))) : n,
                    ),
                  )
                }
              />
            </label>
          ))}
          <label>
            Bar weight
            <select value={barKg} onChange={(e) => setBarKg(Number(e.target.value) as 15 | 20)}>
              <option value="20">20 kg</option>
              <option value="15">15 kg</option>
            </select>
          </label>
          <button
            onClick={() => {
              const value = manual()
              onChange(value.stack)
              save(value)
            }}
          >
            Apply and save appearance
          </button>
        </section>
        <section>
          <h3>Saved appearance</h3>
          {saved ? (
            <button
              onClick={() => {
                onChange(saved.stack)
                setBarKg(saved.barKg)
                setMessage('Saved appearance loaded.')
              }}
            >
              Load saved appearance
            </button>
          ) : (
            <small>No saved appearance for this clip yet.</small>
          )}
        </section>
        {(!storage || message) && (
          <p role="status">{message || 'Browser storage is unavailable.'}</p>
        )}
      </dialog>
    </>
  )
}
