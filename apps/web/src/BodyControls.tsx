import { useMemo, useRef } from 'react'
import { Ruler, X } from 'lucide-react'
import { fields, measurements, type Profile } from './calibration'
import type { Recording } from './recording'

const keys = Object.keys(fields) as (keyof Profile)[]
const storageKey = (name: string) => 'liftlab:profile:v1:' + name
export function readProfile(name: string): Profile {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(name)) || '{}')
    return Object.fromEntries(
      keys
        .filter(
          (k) => Number.isFinite(value[k]) && value[k] >= fields[k][1] && value[k] <= fields[k][2],
        )
        .map((k) => [k, value[k]]),
    )
  } catch {
    return {}
  }
}

export function BodyControls({
  clip,
  profile,
  apply,
  fitted,
  select,
  pause,
}: {
  clip: NonNullable<Recording['comparison']>
  profile: Profile
  apply: (p: Profile) => void
  fitted: boolean
  select: (v: boolean) => void
  pause: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const estimates = useMemo(() => measurements(clip), [clip])
  function save(p: Profile) {
    try {
      if (Object.keys(p).length) localStorage.setItem(storageKey(clip.name), JSON.stringify(p))
      else localStorage.removeItem(storageKey(clip.name))
    } catch {
      /* An in-memory profile still works without storage. */
    }
    apply(p)
    select(true)
    dialog.current?.close()
  }
  return (
    <>
      <div className="fitControls">
        <div role="group" aria-label="Body fit">
          <button aria-pressed={!fitted} onClick={() => select(false)}>
            Raw
          </button>
          <button aria-pressed={fitted} onClick={() => select(true)}>
            Fitted
          </button>
        </div>
        <button
          className="bodyButton"
          onClick={() => {
            pause()
            dialog.current?.querySelector('form')?.reset()
            dialog.current?.showModal()
          }}
        >
          <Ruler />
          Body &amp; grip
        </button>
      </div>
      <dialog className="bodyDialog" ref={dialog} aria-label="Body and grip measurements">
        <form
          key={JSON.stringify(profile) + clip.model}
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            save(
              Object.fromEntries(
                keys.filter((k) => data.get(k)).map((k) => [k, Number(data.get(k))]),
              ),
            )
          }}
        >
          <h2>
            Body &amp; grip
            <button
              type="button"
              title="Close measurements"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </h2>
          <p>
            Use centimetres between joint centres. Height scales the entire body. Individual
            measurements override that scale.
          </p>
          <section className="measurements">
            {keys.map((k) => (
              <label key={k}>
                {fields[k][0]}
                <input
                  type="number"
                  name={k}
                  min={fields[k][1]}
                  max={fields[k][2]}
                  step="0.1"
                  defaultValue={profile[k]}
                  placeholder={'≈ ' + (estimates[k] * 100).toFixed(1)}
                />
              </label>
            ))}
          </section>
          <p>
            Blank fields use the clip estimate. Grip width is the distance between hand centres. Use
            it only for clips with a continuous grip.
          </p>
          <p className="storage">Saved for this clip in this browser.</p>
          <footer>
            <button type="button" onClick={() => save({})}>
              Reset to estimates
            </button>
            <button type="submit">Apply fit</button>
          </footer>
        </form>
      </dialog>
    </>
  )
}
