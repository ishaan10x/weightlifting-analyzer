import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Layers3, X } from 'lucide-react'
import type { PlateStack } from './Barbell'
import './plateControls.css'
const red = '#cc3038',
  blue = '#205fbf',
  yellow = '#e9ba27',
  green = '#22835c',
  white = '#e0e1df'
const options: [number, string, number, number][] = [
  [25, red, 0.089, 0.225],
  [20, blue, 0.076, 0.225],
  [15, yellow, 0.062, 0.225],
  [10, green, 0.052, 0.225],
  [5, white, 0.032, 0.115],
  [2.5, red, 0.019, 0.105],
  [2, blue, 0.017, 0.095],
  [1.5, yellow, 0.015, 0.087],
  [1, green, 0.013, 0.08],
  [0.5, white, 0.012, 0.068],
]
type Load = { bar: 15 | 20; counts: number[] }
const blank = (): Load => ({ bar: 20, counts: options.map(() => 0) })
function stack(load: Load) {
  const discs = options.flatMap((p, i) => Array.from({ length: load.counts[i] }, () => p))
  return {
    colors: discs.map((p) => p[1]),
    widths: discs.map((p) => p[2]),
    radii: discs.map((p) => p[3]),
    barKg: load.bar,
    score: 1,
  }
}
function fits(load: Load) {
  return (
    (load.bar === 15 || load.bar === 20) &&
    Array.isArray(load.counts) &&
    load.counts.length === options.length &&
    load.counts.every((n) => Number.isInteger(n) && n >= 0 && n <= 8) &&
    stack(load).widths.reduce((a, b) => a + b, 0) <= (load.bar === 15 ? 0.319 : 0.414)
  )
}
const total = (load: Load) =>
  load.bar + 2 * options.reduce((a, p, i) => a + p[0] * load.counts[i], 0)
export function PlateControls({
  clipName,
  detected,
  onChange,
  pause,
}: {
  clipName: string
  detected?: PlateStack
  onChange: (stack?: PlateStack) => void
  pause: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const key = 'liftlab:sleeves:v2:' + clipName
  const [saved, save] = useState<Load>()
  const [draft, set] = useState<Load>(blank)
  const [warning, warn] = useState('')
  useEffect(() => {
    let load: Load | undefined
    try {
      const data = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (data && fits(data)) load = data
    } catch {}
    save(load)
    onChange(load ? stack(load) : undefined)
  }, [key, onChange])
  function apply(load?: Load) {
    if (load && !fits(load)) return
    save(load)
    onChange(load ? stack(load) : undefined)
    try {
      if (load) localStorage.setItem(key, JSON.stringify(load))
      else localStorage.removeItem(key)
    } catch {
      warn('Updated for this session. Browser storage is unavailable.')
      return
    }
    dialog.current?.close()
  }
  return (
    <>
      <button
        className="plateControlButton"
        title={saved ? total(saved) + ' kg · Edit plates' : 'Plate appearance'}
        aria-label="Plate appearance"
        aria-pressed={!!saved}
        onClick={() => {
          pause()
          set(saved ?? blank())
          warn('')
          dialog.current?.showModal()
        }}
      >
        <Layers3 />
      </button>
      {createPortal(
        <dialog className="plateDialog" aria-label="Plate appearance" ref={dialog}>
          <div className="plateHead">
            <h2>Plate appearance</h2>
            <button aria-label="Close plate appearance" onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </div>
          <section>
            <h3>From video</h3>
            {detected ? (
              <>
                <div className="swatches">
                  {detected.colors.map((c, i) => (
                    <i key={i} style={{ background: c, flex: detected.widths[i] * 100 }} />
                  ))}
                </div>
                <p>
                  Estimated color bands per sleeve. Plates can overlap, so the weight is unknown.
                </p>
              </>
            ) : (
              <p>Using a neutral plate. The video does not show enough detail.</p>
            )}
            <button onClick={() => apply()}>Use automatic appearance</button>
          </section>
          <section>
            <h3>Enter known weights</h3>
            <p>Set counts for one side. Both sleeves will match.</p>
            <div className="plateFields">
              {options.map(([kg, color], i) => (
                <label className="plateCount" key={kg}>
                  <span>
                    <i style={{ background: color }} />
                    {kg} kg
                  </span>
                  <input
                    aria-label={kg + ' kg plates'}
                    type="number"
                    min="0"
                    max="8"
                    step="1"
                    value={draft.counts[i]}
                    onChange={(e) => {
                      const count = Math.max(
                        0,
                        Math.min(8, Math.trunc(Number(e.target.value) || 0)),
                      )
                      set({ ...draft, counts: draft.counts.map((n, j) => (i === j ? count : n)) })
                    }}
                  />
                </label>
              ))}
            </div>
            <label className="plateCount">
              Bar weight
              <select
                aria-label="Bar weight"
                value={draft.bar}
                onChange={(e) => set({ ...draft, bar: +e.target.value as 15 | 20 })}
              >
                <option value="20">20 kg</option>
                <option value="15">15 kg</option>
              </select>
            </label>
            <p role="status">
              {warning ||
                (!fits(draft)
                  ? 'Too many plates for this sleeve.'
                  : total(draft) + ' kg total, excluding collars.')}
            </p>
            <button disabled={!fits(draft)} onClick={() => apply(draft)}>
              Apply and save for this clip
            </button>
          </section>
        </dialog>,
        document.body,
      )}
    </>
  )
}
