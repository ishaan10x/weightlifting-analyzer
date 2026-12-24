import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cleanTitle, clipTitle, initialRange, timeLabel, trimHeaders, validRange } from './trim'
import './analysis.css'

export function TrimVideo({
  file,
  cancel,
  submit,
}: {
  file: File
  cancel: () => void
  submit: (title: string, headers: Record<string, string>) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const player = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState('')
  const [duration, setDuration] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [current, setCurrent] = useState(0)
  const [start, setStart] = useState('0')
  const [end, setEnd] = useState('')
  const [title, setTitle] = useState(() => clipTitle(file.name))
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => {
      if (el?.open) el.close()
    }
  }, [])
  const a = start.trim() === '' ? NaN : Number(start)
  const b = end.trim() === '' ? NaN : Number(end)
  const valid = duration !== null && validRange(a, b, duration)
  function metadata() {
    const length = player.current?.duration
    if (!length || !Number.isFinite(length)) {
      setFailed(true)
      return
    }
    const range = initialRange(length)
    setDuration(length)
    setStart(String(range.start))
    setEnd(String(range.end))
  }
  function mark(which: 'start' | 'end') {
    const t = Math.round((player.current?.currentTime ?? 0) * 1000) / 1000
    if (which === 'start') setStart(String(t))
    else setEnd(String(t))
  }
  return (
    <dialog
      ref={dialog}
      className="trimDialog"
      aria-labelledby="trim-title"
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim() || (!failed && !valid)) return
          submit(cleanTitle(title), failed || duration === null ? {} : trimHeaders(a, b, duration))
        }}
      >
        <header className="trimHeader">
          <div>
            <h2 id="trim-title">Prepare video</h2>
            <p>Review your clip before local analysis.</p>
          </div>
          <button type="button" onClick={cancel} aria-label="Close video preparation">
            <X />
          </button>
        </header>
        {!failed && url && (
          <video
            ref={player}
            src={url}
            controls
            playsInline
            preload="metadata"
            onLoadedMetadata={metadata}
            onError={() => setFailed(true)}
            onTimeUpdate={() => setCurrent(player.current?.currentTime ?? 0)}
          />
        )}
        {failed ? (
          <p role="status">
            This browser cannot preview this video. The local worker can try the full file without
            trimming. The worker accepts clips up to 20 seconds.
          </p>
        ) : duration !== null ? (
          <section className="trimRange" aria-label="Clip range">
            <p>
              Video length {timeLabel(duration)} · Current {current.toFixed(1)} s
            </p>
            <div className="trimFields">
              <label>
                Start (seconds)
                <input
                  type="number"
                  min="0"
                  max={duration}
                  step="0.001"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  required
                />
              </label>
              <label>
                End (seconds)
                <input
                  type="number"
                  min="0"
                  max={duration}
                  step="0.001"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                  required
                />
              </label>
            </div>
            <div className="trimSliders">
              <label>
                Start position
                <input
                  type="range"
                  min="0"
                  max={duration}
                  step="0.01"
                  value={Number.isFinite(a) ? a : 0}
                  onChange={(e) => setStart(e.target.value)}
                />
              </label>
              <label>
                End position
                <input
                  type="range"
                  min="0"
                  max={duration}
                  step="0.01"
                  value={Number.isFinite(b) ? b : 0}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </label>
            </div>
            <div className="trimActions">
              <button type="button" onClick={() => mark('start')}>
                Set start to playhead
              </button>
              <button type="button" onClick={() => mark('end')}>
                Set end to playhead
              </button>
            </div>
            {!valid && (
              <p role="status">Choose a range between 0.5 and 20 seconds within the video.</p>
            )}
          </section>
        ) : (
          <p role="status">Loading local preview…</p>
        )}
        <label className="trimTitle">
          Clip title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={48} required />
        </label>
        <aside className="trimTips">
          <strong>For a clearer reconstruction</strong>
          <p>
            Place the fixed, level camera about 30–45° off the lifter’s front, near hip height.
            Frame head to feet, both plate ends, and clear space above the bar. Keep the camera
            still through setup and recovery.
          </p>
        </aside>
        <footer className="trimActions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button type="submit" disabled={!title.trim() || (!failed && !valid)}>
            Start analysis
          </button>
        </footer>
      </form>
    </dialog>
  )
}
