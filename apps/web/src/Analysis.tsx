import { useEffect, useRef, useState } from 'react'
import { Upload, LoaderCircle, X } from 'lucide-react'
import { loadAnalysis, type Recording } from './recording'
import { TrimVideo } from './TrimVideo'
import { maxVideoBytes, timeLabel } from './trim'
import './analysis.css'

type Job = { id: string; title: string; state: 'running' | 'ready' | 'error'; progress: string }
type Status = { clips: string[]; job: Job | null }

export function Analysis({ onClip }: { onClip: (clip: Recording, select: boolean) => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(true)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [pending, setPending] = useState<File | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const started = useRef<number | null>(null)
  useEffect(() => {
    if (!busy || !status) {
      started.current = null
      setElapsed(0)
      return
    }
    if (started.current === null) started.current = Date.now()
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - (started.current ?? Date.now())) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [busy, Boolean(status)])
  const opened = useRef(new Set<string>())
  const requested = useRef('')
  useEffect(() => {
    let stale = false
    const preferred = new URLSearchParams(window.location.search).get('clip')
    let timer: number
    async function read() {
      try {
        const response = await fetch('/analysis/')
        if (!response.ok) throw Error('Local analysis service unavailable.')
        const { clips, job }: Status = await response.json()
        if (stale) return
        if (job?.state === 'running') {
          requested.current = job.id
          setBusy(true)
          setStatus(job.progress || 'Preparing video')
          timer = window.setTimeout(read, 1500)
        } else {
          setBusy(false)
          setStatus('')
          if (job?.state === 'error' && requested.current === job.id) {
            setError(job.progress || 'Analysis failed. Try another video.')
            requested.current = ''
          }
        }
        const initial = preferred && clips.includes(preferred) ? preferred : clips[0]
        for (const id of clips) {
          if (opened.current.has(id)) continue
          try {
            const clip = await loadAnalysis(id)
            if (stale) return
            const select =
              id === requested.current || (id === initial && !requested.current && revision === 0)
            opened.current.add(id)
            onClip(clip, select)
            if (id === requested.current) requested.current = ''
          } catch {
            if (!stale) setError('Could not open a local reconstruction.')
          }
        }
      } catch {
        if (stale) return
        setBusy(false)
        setStatus('')
        setError('Local analysis service unavailable.')
      }
    }
    void read()
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [revision, onClip])
  function prepare(video: File) {
    setError('')
    if (!video.size || video.size > maxVideoBytes) {
      setError('Choose a nonempty video up to 150 MB.')
      return
    }
    setPending(video)
  }
  async function upload(video: File, title: string, trim: Record<string, string>) {
    setPending(null)
    setError('')
    setBusy(true)
    setStatus('Reading video')
    try {
      const response = await fetch('/analysis/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Clip-Title': title,
          ...trim,
        },
        body: video,
      })
      const result = await response.json()
      if (!response.ok)
        throw Error(typeof result === 'string' ? result : 'Video could not be processed.')
      requested.current = result.id
      refresh((n) => n + 1)
    } catch (e) {
      setBusy(false)
      setStatus('')
      setError(e instanceof Error ? e.message : 'Video could not be processed.')
    }
  }
  return (
    <>
      <input
        ref={file}
        hidden
        type="file"
        aria-label="Local lift video"
        accept=".mp4,.mov,.m4v"
        onChange={(e) => {
          const video = e.target.files?.[0]
          e.target.value = ''
          if (video) prepare(video)
        }}
      />
      {pending && (
        <TrimVideo
          file={pending}
          cancel={() => setPending(null)}
          submit={(title, headers) => {
            void upload(pending, title, headers)
          }}
        />
      )}
      <button
        className="analyze"
        title="Local processing · MP4 or MOV · up to 20 seconds and 150 MB"
        aria-label="Analyze video"
        disabled={busy}
        onClick={() => file.current?.click()}
      >
        {busy ? <LoaderCircle className="spin" /> : <Upload />}
        <span>Analyze video</span>
      </button>
      {(error || status) && (
        <div className="jobStatus" role={error ? 'alert' : 'status'}>
          {error || (
            <>
              {status} · {timeLabel(elapsed)} elapsed
            </>
          )}
          {error && (
            <button aria-label="Dismiss error" onClick={() => setError('')}>
              <X />
            </button>
          )}
        </div>
      )}
    </>
  )
}
