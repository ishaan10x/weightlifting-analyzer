/// <reference types="vite/client" />
import { useCallback, useMemo, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Box,
  Bone,
  ChevronDown,
  Dumbbell,
  Keyboard,
  Layers as LayersIcon,
  Minus,
  Plus,
  Repeat,
  Rotate3D,
  Scan,
  StepBack,
  StepForward,
  Play,
  Pause,
  Route,
  X,
  Maximize,
  Minimize,
  Radius,
} from 'lucide-react'
import { Scene, views, type CameraRequest, type View, type Layers } from './Scene'
import {
  angle,
  sample,
  joints,
  type Joint,
  duration as sampleDuration,
  fps,
  phases,
  phaseAt,
} from './motion'
import { limited, loadClips, type Recording } from './recording'
import './style.css'

const format = (n: number) => '0:' + n.toFixed(2).padStart(5, '0')
const options = [
  ['barbell', 'Barbell', Dumbbell],
  ['path', 'Bar path', Route],
  ['bones', 'Skeleton', Bone],
  ['guides', 'Angle guide', Radius],
] as const
const shortcuts = [
  ['Space', 'Play or pause'],
  ['← / →', 'Step one frame'],
  ['Home / End', 'First or last frame'],
  ['R', 'Reset camera'],
  ['Drag', 'Orbit'],
  ['Right drag', 'Pan'],
  ['Scroll', 'Zoom'],
]

function Spark({
  values,
  progress,
  active,
}: {
  values: number[]
  progress: number
  active: boolean
}) {
  const y = (a: number) => 31 - (a / 180) * 26
  const x = progress * 120
  const color = active ? '#c1fa60' : '#a6afb8'
  return (
    <svg width="105" height="34" viewBox="-3 0 126 34" aria-hidden>
      <polyline
        points={values.map((a, i) => i + ',' + y(a)).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d={`M${x},1v32`} stroke={color} opacity=".55" />
      <circle cx={x} cy={y(values[Math.round(x)])} r="3.5" fill={color} />
    </svg>
  )
}

function App() {
  const [clips, setClips] = useState<Recording[]>([])
  const [selected, setSelected] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    loadClips()
      .then((list) => {
        setClips(list)
        if (list.length) setSelected(list.reduce((a, b) => (a.missing <= b.missing ? a : b)).name)
      })
      .catch(() => setFailed(true))
  }, [])
  return (
    <Player
      key={selected}
      clip={clips.find((c) => c.name === selected)}
      {...{ clips, setSelected, failed }}
    />
  )
}

function Player({
  clip,
  clips,
  setSelected,
  failed,
}: {
  clip?: Recording
  clips: Recording[]
  setSelected: (name: string) => void
  failed: boolean
}) {
  const duration = clip?.duration ?? sampleDuration
  const at = clip?.at ?? sample
  const clamp = (n: number) => Math.max(0, Math.min(duration, n))
  const [time, setTime] = useState(clip ? duration * 0.43 : 2.53)
  const [side, setSide] = useState(clip?.side ?? 1)
  const [source, setSource] = useState(true)
  const frame = clip?.frames[clip.nearest(time)]
  const curves = useMemo(
    () =>
      joints.map((joint) =>
        Array.from({ length: 121 }, (_, i) => angle(at((i / 120) * duration), joint, side)),
      ),
    [at, duration, side],
  )
  const images = useMemo(
    () =>
      clip?.frames.map((f) => {
        const img = new Image()
        img.src = f.src
        return img
      }),
    [clip],
  )
  const sourceCanvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = sourceCanvas.current
    if (!canvas || !clip || !images || !frame) return
    const img = images[clip.nearest(frame.time)]
    const paint = () => {
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d')?.drawImage(img, 0, 0)
    }
    if (img.complete && img.naturalWidth) paint()
    else {
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
      img.addEventListener('load', paint)
    }
    return () => img.removeEventListener('load', paint)
  }, [frame, clip, images, source])

  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(true)
  const [joint, setJoint] = useState<Joint>('Knee')
  const [layers, setLayers] = useState<Layers>({
    barbell: !clip,
    path: false,
    bones: false,
    guides: true,
  })
  const [request, setRequest] = useState<CameraRequest>({ view: '3D' })
  const [focus, setFocus] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const clock = useRef(time)
  const pose = frame?.pose ?? sample(time)
  const phase = phaseAt(time)
  const rotate = useCallback(() => setCustom(true), [])
  const [custom, setCustom] = useState(false)

  function seek(t: number) {
    clock.current = clamp(t)
    setTime(clock.current)
  }
  function pauseAt(t: number) {
    setPlaying(false)
    seek(t)
  }
  function step(frames: number) {
    if (clip) {
      const i = Math.max(0, Math.min(clip.frames.length - 1, clip.nearest(clock.current) + frames))
      pauseAt(clip.frames[i].time)
      return
    }
    pauseAt((Math.round(clock.current * fps) + frames) / fps)
  }
  function toggle() {
    if (!playing && clock.current >= duration) seek(0)
    setPlaying(!playing)
  }
  function camera(view: View) {
    setRequest({ view })
    setCustom(false)
  }
  useEffect(() => {
    if (!playing) return
    let last = performance.now(),
      frame: number
    function tick(now: number) {
      const next = clock.current + (Math.max(0, now - last) * speed) / 1000
      last = now
      if (next >= duration && !loop) {
        pauseAt(duration)
        return
      }
      seek(next % duration)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, loop])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        dialog.current?.open ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.target instanceof HTMLSelectElement
      )
        return
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
      switch (e.code) {
        case 'Space':
          toggle()
          break
        case 'ArrowRight':
          step(1)
          break
        case 'ArrowLeft':
          step(-1)
          break
        case 'Home':
          pauseAt(0)
          break
        case 'End':
          pauseAt(duration)
          break
        case 'KeyR':
          camera('3D')
          break
        case 'Escape':
          setFocus(false)
          break
        default:
          return
      }
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [playing])

  return (
    <div
      onClick={(e) => {
        if (e.detail && document.activeElement instanceof HTMLButtonElement)
          document.activeElement.blur()
      }}
    >
      <header>
        <div className="brand">
          <svg width="35" height="29" viewBox="0 0 35 29" aria-hidden>
            <path fill="currentColor" d="M0 26 13 3h7L7 26zm11 0L24 3h7L18 26zm11 0 6-11 6 11z" />
          </svg>
          Liftlab
        </div>
        <span className="divider" /> <span className="section">Motion analysis</span>
        {clips.length > 0 && (
          <select
            className="clipSelect"
            aria-label="Motion source"
            value={clip?.name ?? ''}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">Sample motion</option>
            {clips.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} · 3D estimate
              </option>
            ))}
          </select>
        )}
        {failed && <span role="alert">Could not load local clips</span>}
        <button className="keys" onClick={() => dialog.current?.showModal()}>
          <Keyboard size={17} /> Shortcuts
        </button>
      </header>
      <main className={focus ? 'focus' : ''}>
        <div className="workspace">
          <section className="stage panel" aria-label="3D snatch viewer">
            {frame && source && (
              <div className="reference">
                <canvas ref={sourceCanvas} aria-label="Source footage" />
                <span>Source · Frame {frame.index}</span>
              </div>
            )}
            <div className="canvas">
              <Scene {...{ pose, layers, joint, request, side }} onRotate={rotate} />
            </div>
            <div className="stageHead">
              <div>
                <h1>Snatch</h1>
                <span className="sample">
                  <Box size={14} /> {clip ? 'Estimated 3D · ' + clip.name : 'Sample motion'}
                </span>
              </div>
              <div className="views">
                {(Object.keys(views) as View[]).map((view) => (
                  <button
                    key={view}
                    aria-pressed={custom ? view === '3D' : request.view === view}
                    onClick={() => camera(view)}
                  >
                    {view === '3D' && <Rotate3D size={15} />}
                    {view}
                  </button>
                ))}
              </div>
            </div>
            <div className="phaseTag">
              {frame ? (
                <>
                  <i className={limited(frame.visibility, joint, side) ? 'warn' : ''} />
                  {!frame.visibility
                    ? 'Gap filled'
                    : limited(frame.visibility, joint, side)
                      ? joint + ' · Limited visibility'
                      : 'Pose detected'}
                </>
              ) : (
                <>
                  <i />
                  {phases[phase].name}
                </>
              )}
            </div>
            <div className="tools">
              <button title="Zoom in" onClick={() => setRequest({ ...request, action: 'in' })}>
                <Plus />
              </button>
              <button title="Zoom out" onClick={() => setRequest({ ...request, action: 'out' })}>
                <Minus />
              </button>
              <button title="Reset camera (R)" onClick={() => camera('3D')}>
                <Scan />
              </button>
              <button
                title={focus ? 'Exit focus mode' : 'Focus mode'}
                onClick={() => setFocus(!focus)}
              >
                {focus ? <Minimize /> : <Maximize />}
              </button>
            </div>
          </section>
          <aside>
            <section className="panel metrics">
              <h2>
                <Activity />
                Joint angles
              </h2>
              {joints.map((name, i) => (
                <button
                  key={name}
                  title={
                    frame && limited(frame.visibility, name, side)
                      ? 'Estimated from low-visibility or missing landmarks'
                      : undefined
                  }
                  aria-pressed={layers.guides && joint === name}
                  onClick={() => {
                    setJoint(name)
                    setLayers({ ...layers, guides: true })
                  }}
                >
                  <span>
                    {name}
                    <strong>
                      {frame && limited(frame.visibility, name, side) ? '≈' : ''}
                      {Math.round(angle(pose, name, side))}°
                    </strong>
                  </span>
                  <Spark
                    values={curves[i]}
                    progress={time / duration}
                    active={layers.guides && joint === name}
                  />
                </button>
              ))}
            </section>
            <section className="panel layers">
              <h2>
                <LayersIcon />
                Display
              </h2>
              {clip && (
                <>
                  <button role="switch" aria-checked={source} onClick={() => setSource(!source)}>
                    <Box />
                    Source frames
                    <span className="switch" />
                  </button>
                  <div className="sideSelect">
                    Angles{' '}
                    {['Right', 'Left'].map((label, i) => (
                      <button key={label} aria-pressed={side === i} onClick={() => setSide(i)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {options
                .filter(([id]) => !clip || (id !== 'barbell' && id !== 'path'))
                .map(([id, label, Icon]) => (
                  <button
                    key={id}
                    role="switch"
                    aria-checked={layers[id]}
                    onClick={() => setLayers({ ...layers, [id]: !layers[id] })}
                  >
                    <Icon />
                    {label}
                    <span className="switch" />
                  </button>
                ))}
            </section>
          </aside>
        </div>
        <section className="panel playback" aria-label="Playback">
          <div className="transport">
            <output>
              {format(time)} <span>/ &nbsp;{format(duration)}</span>
            </output>
            <div className="controls">
              <button title="Previous frame" disabled={time <= 0} onClick={() => step(-1)}>
                <StepBack fill="currentColor" />
              </button>
              <button className="play" title={playing ? 'Pause' : 'Play'} onClick={toggle}>
                {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
              </button>
              <button title="Next frame" disabled={time >= duration} onClick={() => step(1)}>
                <StepForward fill="currentColor" />
              </button>
            </div>
            <div className="speed">
              <button title="Loop" aria-pressed={loop} onClick={() => setLoop(!loop)}>
                <Repeat />
              </button>
              <label>
                <select
                  aria-label="Playback speed"
                  value={speed}
                  onChange={(e) => {
                    setSpeed(+e.target.value)
                    e.target.blur()
                  }}
                >
                  {[0.25, 0.5, 0.75, 1, 1.5, 2].map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
            </div>
          </div>
          <div className="track">
            <div className="ticks" />
            {clip ? (
              <div className="film" aria-label="Source frames">
                {Array.from({ length: 12 }, (_, i) => {
                  const shot = clip.frames[clip.nearest((duration * (i + 0.5)) / 12)]
                  return (
                    <button
                      key={i}
                      title={'Go to frame ' + shot.index}
                      onClick={() => pauseAt(shot.time)}
                    >
                      <img alt="" src={shot.src} />
                    </button>
                  )
                })}
                {clip.frames
                  .filter((f) => !f.visibility)
                  .map((f) => (
                    <i
                      key={f.index}
                      title="Missing pose"
                      style={{
                        left: (100 * f.time) / duration + '%',
                        width: 100 / clip.frames.length + '%',
                      }}
                    />
                  ))}
              </div>
            ) : (
              <div className="segments">
                {phases.map(({ name, start }, i) => (
                  <button
                    key={name}
                    aria-current={i === phase ? 'step' : undefined}
                    style={{ flex: (phases[i + 1]?.start ?? duration) - start }}
                    onClick={() => pauseAt(start)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            <div className="cursor" style={{ left: (100 * time) / duration + '%' }} />
            <input
              type="range"
              aria-label="Scrub lift"
              min={0}
              max={duration}
              step="0.001"
              value={time}
              onChange={(e) => pauseAt(+e.target.value)}
            />
          </div>
        </section>
      </main>
      <dialog ref={dialog} aria-label="Keyboard and mouse shortcuts">
        <h2>
          Controls
          <button title="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </h2>
        {shortcuts.map(([key, label]) => (
          <div key={key}>
            {label}
            <kbd>{key}</kbd>
          </div>
        ))}
      </dialog>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
