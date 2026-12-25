import { useMemo, useRef, useState } from 'react'
import { Ruler, X } from 'lucide-react'
import { fields, measurements, type Profile } from './calibration'
import type { Recording } from './recording'
import {
  profileKeys,
  readBodyProfiles,
  validMeasurements,
  writeBodyProfiles,
  upsertBodyProfile,
  type BodyProfile,
  profileName,
} from './profiles'
import './profiles.css'

const storageKey = (name: string) => 'liftlab:profile:v1:' + name
export function readProfile(name: string): Profile {
  try {
    return validMeasurements(JSON.parse(localStorage.getItem(storageKey(name)) || '{}'))
  } catch {
    return {}
  }
}

export function BodyControls({
  clip,
  profile,
  apply,
  unified,
  imageFit,
  onUnified,
  fitted,
  select,
  pause,
}: {
  clip: NonNullable<Recording['comparison']>
  profile: Profile
  apply: (p: Profile) => void
  unified: boolean
  imageFit: boolean
  onUnified?: () => void
  fitted: boolean
  select: (v: boolean) => void
  pause: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const source = unified ? 'unifiedPose' : imageFit ? 'imagePose' : 'pose'
  const estimates = useMemo(() => measurements(clip, source), [clip, source])
  const [draft, setDraft] = useState<Profile>({})
  const scale =
    draft.height &&
    draft.height >= fields.height[1] &&
    draft.height <= fields.height[2] &&
    estimates.height > 0.1
      ? draft.height / 100 / estimates.height
      : 1
  const [saved, setSaved] = useState<BodyProfile[]>([])
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [remove, setRemove] = useState(false)
  const [message, setMessage] = useState('')
  const [storageAvailable, setStorageAvailable] = useState(true)
  function open() {
    pause()
    setDraft({ ...profile })
    setSelected('')
    setName('')
    setRemove(false)
    setMessage('')
    try {
      setSaved(readBodyProfiles(localStorage))
      setStorageAvailable(true)
    } catch {
      setSaved([])
      setStorageAvailable(false)
    }
    dialog.current?.showModal()
  }
  function applyClip(p: Profile) {
    let stored = true
    try {
      if (Object.keys(p).length) localStorage.setItem(storageKey(clip.name), JSON.stringify(p))
      else localStorage.removeItem(storageKey(clip.name))
    } catch {
      stored = false
    }
    apply(p)
    if (!unified) select(true)
    if (stored) dialog.current?.close()
    else setMessage('Fit applied for this session. Browser storage is unavailable.')
  }
  function persist(next: BodyProfile[]) {
    try {
      if (writeBodyProfiles(localStorage, next)) {
        setSaved(next)
        return true
      }
    } catch {
      /* Storage may be blocked. */
    }
    setStorageAvailable(false)
    setMessage('Could not save to browser storage.')
    return false
  }
  function saveNamed(update: boolean) {
    const next = upsertBodyProfile(saved, name, draft, update ? selected : undefined)
    if (!next) {
      setMessage('Enter a unique name and at least one measurement.')
      return
    }
    if (persist(next)) {
      const normalized = profileName(name)
      setSelected(normalized)
      setName(normalized)
      setRemove(false)
      setMessage(
        update
          ? 'Profile updated. This clip is unchanged.'
          : 'Profile saved. This clip is unchanged.',
      )
    }
  }
  return (
    <>
      <div className="fitControls">
        <div role="group" aria-label="Body fit">
          <button aria-pressed={!fitted} onClick={() => select(false)}>
            Raw
          </button>
          <button aria-pressed={fitted && !unified} onClick={() => select(true)}>
            Fitted
          </button>
          {onUnified && (
            <button
              aria-pressed={unified}
              onClick={onUnified}
              title="Fit the whole lift using one fixed camera, ground plane and bar observations"
            >
              Unified
            </button>
          )}
        </div>
        <button className="bodyButton" onClick={open}>
          <Ruler />
          Body &amp; grip
        </button>
      </div>
      <dialog className="bodyDialog" ref={dialog} aria-label="Body and grip measurements">
        <div className="profileContent">
          <header className="profileHeader">
            <div>
              <h2>Body &amp; grip</h2>
              <p>Fit this clip or reuse measurements across videos.</p>
            </div>
            <button
              type="button"
              aria-label="Close measurements"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </header>
          <section className="profileLibrary" aria-label="Reusable body profiles">
            <h3>Saved body profiles</h3>
            <label>
              Choose a profile
              <select
                value={selected}
                onChange={(e) => {
                  const value = e.target.value
                  setSelected(value)
                  setName(value)
                  setRemove(false)
                  setMessage('')
                  const entry = saved.find((p) => p.name === value)
                  if (entry) {
                    setDraft({ ...entry.measurements })
                    setMessage('Profile loaded into the fields. Apply fit to use it on this clip.')
                  }
                }}
              >
                <option value="">Choose a saved profile</option>
                {saved.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <p>Profiles stay in this browser. Loading one fills the fields for this clip.</p>
          </section>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              applyClip(validMeasurements(draft))
            }}
          >
            <h3>Clip measurements</h3>
            <p>
              Enter centimetres between joint centres. Blank fields use estimates from{' '}
              {unified
                ? 'the full Unified reconstruction'
                : imageFit
                  ? 'the video refinement'
                  : 'the original pose'}
              . Height scales the estimates. Individual measurements override that scale.
            </p>
            <section className="measurements">
              {profileKeys.map((k) => (
                <label key={k}>
                  {fields[k][0]}
                  <input
                    type="number"
                    name={k}
                    min={fields[k][1]}
                    max={fields[k][2]}
                    step="0.1"
                    value={draft[k] ?? ''}
                    placeholder={
                      '≈ ' + (estimates[k] * 100 * (k === 'height' ? 1 : scale)).toFixed(1)
                    }
                    onChange={(e) => {
                      const value = e.target.value
                      setDraft((prev) => {
                        const next = { ...prev }
                        if (value === '') delete next[k]
                        else next[k] = Number(value)
                        return next
                      })
                    }}
                  />
                </label>
              ))}
            </section>
            <p>
              Grip width is the distance between hand centres. Use it for clips with a continuous
              grip.
            </p>
            <div className="profileActions">
              <button
                type="button"
                onClick={() => {
                  setDraft({})
                  applyClip({})
                }}
              >
                Reset to estimates
              </button>
              <button type="submit">Apply fit</button>
            </div>
          </form>
          <section className="profileLibrary" aria-label="Manage saved profiles">
            <h3>Save or manage profiles</h3>
            <label>
              Profile name
              <input
                value={name}
                maxLength={48}
                placeholder="e.g. Training profile"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="profileActions">
              <button
                type="button"
                disabled={!storageAvailable || !profileName(name)}
                onClick={() => saveNamed(false)}
              >
                Save as new
              </button>
              <button
                type="button"
                disabled={!storageAvailable || !selected}
                onClick={() => saveNamed(true)}
              >
                Update / rename
              </button>
              {selected && (
                <button type="button" onClick={() => setRemove(true)}>
                  Remove
                </button>
              )}
            </div>
            {remove && (
              <div className="profileConfirm">
                <p>Remove “{selected}” from this browser? Clip measurements will stay unchanged.</p>
                <div className="profileActions">
                  <button
                    type="button"
                    onClick={() => {
                      if (persist(saved.filter((p) => p.name !== selected))) {
                        setSelected('')
                        setName('')
                        setRemove(false)
                        setMessage('Profile removed.')
                      }
                    }}
                  >
                    Confirm removal
                  </button>
                  <button type="button" onClick={() => setRemove(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>
          {!storageAvailable && (
            <p role="status">
              Browser storage is unavailable. Clip fitting still works for this session.
            </p>
          )}
          <p className="profileMessage" role="status">
            {message}
          </p>
        </div>
      </dialog>
    </>
  )
}
