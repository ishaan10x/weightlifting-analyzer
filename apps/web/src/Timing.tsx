import { useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, X, SlidersHorizontal } from 'lucide-react'
import { events, validMarks, type Marks } from './reference'
import type { Recording } from './recording'

function storageKey(clip: Recording) {
  const a = clip.frames
  return 'liftlab:timing:v1:' + clip.name + ':' + a[0].index + ':' + a.length
}
export function readTiming(clip: Recording) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(clip)) || 'null')
    if (validMarks(saved, clip.frames.length)) return saved as Marks
  } catch {
    /* local storage may be unavailable */
  }
  return null
}
export function Timing({
  selector,
  recorded,
  clip,
  index,
  marks,
  manual,
  aligned,
  change,
  seek,
  pause,
}: {
  clip: Recording
  selector: ReactNode
  recorded: boolean
  index: number
  marks: Marks
  manual: boolean
  aligned: boolean
  change: (m: Marks | null) => void
  seek: (i: number) => void
  pause: () => void
}) {
  const [opened, setOpened] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, edit] = useState<Marks>(marks)
  const earliest = marks.find((v) => v !== null)
  const active = marks.reduce<number>(
    (last, value, i) => (value !== null && value <= index ? i : last),
    -1,
  )
  function candidate(i: number, value: number | null) {
    return draft.map((previous, j) => (i === j ? value : previous))
  }
  function save(next: Marks | null) {
    try {
      if (next) localStorage.setItem(storageKey(clip), JSON.stringify(next))
      else localStorage.removeItem(storageKey(clip))
    } catch {
      /* keep changes in the player */
    }
    change(next)
    dialog.current?.close()
  }
  return (
    <>
      <nav className="phaseNav" aria-label="Snatch comparison">
        {selector}
        {earliest === undefined ? (
          <small>Mark a frame to align the reference.</small>
        ) : (
          events.map(([label], i) => {
            const ix = marks[i]
            return (
              <button
                key={label}
                aria-current={aligned && active === i ? 'step' : undefined}
                disabled={ix === null}
                title={
                  ix === null ? 'No frame marked' : label + ' · Frame ' + clip.frames[ix].index
                }
                onClick={() => {
                  if (ix !== null) seek(ix)
                }}
              >
                {label}
              </button>
            )
          })
        )}
        <button
          className="editTiming"
          title="Edit timing"
          aria-label="Edit timing"
          onClick={() => {
            pause()
            setOpened(true)
            edit(marks)
            dialog.current?.showModal()
          }}
        >
          <SlidersHorizontal />
          <span>{manual ? 'Custom timing' : 'Auto timing'}</span>
        </button>
      </nav>
      <dialog
        onClose={() => setOpened(false)}
        ref={dialog}
        aria-label="Align lift timing"
        className="alignDialog"
      >
        <h2>
          Align lift timing
          <button aria-label="Close timing" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </h2>
        <p>
          {recorded
            ? 'The cyan skeleton uses another recording scaled to this lifter. Edit this lift’s markers here. Open the other lift to edit its timing.'
            : 'The cyan skeleton follows an illustrated snatch scaled to this lifter. Use it as a visual example.'}
        </p>
        <p>
          Step through frames and choose Set here for each moment. Clear any events outside the
          clip. The markers must stay in order.
        </p>
        {opened && (
          <img
            className="timingPreview"
            src={clip.frames[index].src}
            alt={'Source frame ' + clip.frames[index].index}
          />
        )}
        <div className="framePicker">
          <button
            aria-label="Previous timing frame"
            disabled={index === 0}
            onClick={() => seek(index - 1)}
          >
            <ChevronLeft />
          </button>
          Frame {clip.frames[index].index}
          <button
            aria-label="Next timing frame"
            disabled={index === clip.frames.length - 1}
            onClick={() => seek(index + 1)}
          >
            <ChevronRight />
          </button>
        </div>
        <section>
          {events.map(([label], i) => {
            const ix = draft[i]
            const proposed = candidate(i, index)
            return (
              <div key={label} className="timingRow">
                <span>{label}</span>
                <button
                  disabled={ix === null}
                  aria-label={'Jump to ' + label}
                  onClick={() => {
                    if (ix !== null) seek(ix)
                  }}
                >
                  {ix === null ? '—' : '#' + clip.frames[ix].index}
                </button>
                <button
                  disabled={!validMarks(proposed, clip.frames.length)}
                  aria-label={'Set ' + label}
                  onClick={() => edit(proposed)}
                >
                  Set here
                </button>
                <button
                  disabled={ix === null}
                  aria-label={'Clear ' + label}
                  onClick={() => edit(candidate(i, null))}
                >
                  <X />
                </button>
              </div>
            )
          })}
        </section>
        <footer>
          <button onClick={() => save(null)}>Reset to auto</button>
          <button disabled={!draft.some((x) => x !== null)} onClick={() => save(draft)}>
            Save timing
          </button>
        </footer>
      </dialog>
    </>
  )
}
