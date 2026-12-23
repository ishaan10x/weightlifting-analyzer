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
import { Analysis } from './Analysis'
import { BodyControls, readProfile } from './BodyControls'
import { fitTrack } from './calibration'
import { Evidence } from './Evidence'
import { detectEvents, makeReference, type Marks } from './reference'
import { Timing, readTiming } from './Timing'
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

function angleDifference(value: number, example: number) {
  const diff = Math.round(value) - Math.round(example)
  return (diff > 0 ? '+' : '') + diff + '°'
}

function Spark({
  reference,
  values,
  progress,
  active,
}: {
  reference?: (number | null)[]
  values: number[]
  progress: number
  active: boolean
}) {
  const y = (a: number) => 31 - (a / 180) * 26
  const x = progress * 120
  const color = active ? '#c1fa60' : '#a6afb8'
  return (
    <svg width="105" height="34" viewBox="-3 0 126 34" aria-hidden>
      {reference && (
        <path
          d={reference
            .map((v, i) =>
              v === null ? '' : (i && reference[i - 1] !== null ? 'L' : 'M') + i + ',' + y(v),
            )
            .join(' ')}
          fill="none"
          stroke="#68ddff"
          strokeDasharray="4 3"
          strokeWidth="1.6"
          opacity=".95"
        />
      )}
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
  const [runs, setRuns] = useState<Recording[]>([])
  const onClip = useCallback((item: Recording, select: boolean) => {
    setRuns((old) => [item, ...old.filter((c) => c.name !== item.name)])
    if (select) setSelected(item.name)
  }, [])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    loadClips()
      .then((list) => {
        setClips(list)
        if (list.length)
          setSelected((old) => old || list.reduce((a, b) => (a.missing <= b.missing ? a : b)).name)
      })
      .catch(() => setFailed(true))
  }, [])
  const all = [...runs, ...clips]
  return (
    <>
      {import.meta.env.DEV && import.meta.env.LOCAL_ANALYSIS && <Analysis onClip={onClip} />}
      <Player
        key={selected}
        clip={all.find((c) => c.name === selected)}
        clips={all}
        {...{ setSelected, failed }}
      />
    </>
  )
}

function Player({
  clip: primary,
  clips,
  setSelected,
  failed,
}: {
  clip?: Recording
  clips: Recording[]
  setSelected: (name: string) => void
  failed: boolean
}) {
  const [compare, setCompare] = useState(false)
  const raw = compare && primary?.comparison ? primary.comparison : primary
  const [profile, setProfile] = useState(() => readProfile(primary?.name ?? ''))
  const [fitted, setFitted] = useState(
    () => !!primary?.frames.some((f) => f.plate) || !!Object.keys(profile).length,
  )
  const clip = useMemo(() => (raw && fitted ? fitTrack(raw, profile) : raw), [raw, profile, fitted])
  const [showRef, showReference] = useState(
    () => new URLSearchParams(location.search).get('reference') === '1',
  )
  const [savedMarks, updateMarks] = useState<Marks | null>(() =>
    primary ? readTiming(primary) : null,
  )
  // Both reconstruction models share the same source clock and landmark frames.
  const marks = useMemo(
    () => savedMarks ?? (primary ? detectEvents(primary) : []),
    [primary, savedMarks],
  )
  const reference = useMemo(
    () => (showRef && clip ? makeReference(clip, marks) : null),
    [showRef, clip, marks],
  )
  const barTrack = useMemo(
    () =>
      clip?.frames.some((f) => f.plate)
        ? clip.frames.map((f) => (f.plate ? f.pose.bar : null))
        : undefined,
    [clip],
  )
  const duration = clip?.duration ?? sampleDuration
  const at = clip?.at ?? sample
  const clamp = (n: number) => Math.max(0, Math.min(duration, n))
  const [time, setTime] = useState(clip ? duration * 0.43 : 2.53)
  const [side, setSide] = useState(clip?.side ?? 1)
  const [source, setSource] = useState(true)
  const frame = clip?.frames[clip.nearest(time)]
  const ghost = useMemo(
    () => (reference && frame ? reference.at(frame.time) : null),
    [frame, reference],
  )
  const refCurves = useMemo(() => {
    if (!reference) return
    const poses = Array.from({ length: 121 }, (_, i) => reference.at((i * duration) / 120))
    return joints.map((j) => poses.map((p) => (p ? angle(p, j, side) : null)))
  }, [reference, duration, side])
  const uncertain = (name: Joint) =>
    frame &&
    (limited(frame.visibility, name, side) || (name === 'Elbow' && frame.inferredArm === side))
  const curves = useMemo(
    () =>
      joints.map((joint) =>
        Array.from({ length: 121 }, (_, i) => angle(at((i / 120) * duration), joint, side)),
      ),
    [at, duration, side],
  )
  const images = useMemo(
    () =>
      primary?.frames.map((f) => {
        const img = new Image()
        img.src = f.src
        return img
      }),
    [primary],
  )
  const [layers, setLayers] = useState<Layers>({
    barbell: !clip || !!barTrack,
    path: false,
    bones: false,
    guides: true,
  })
  const sourceCanvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = sourceCanvas.current
    if (!canvas || !clip || !images || !frame) return
    const img = images[clip.nearest(frame.time)]
    const paint = () => {
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(img, 0, 0)
      if (layers.path && barTrack) {
        ctx.beginPath()
        let drawing = false
        for (const f of clip.frames) {
          if (!f.plate) {
            drawing = false
            continue
          }
          if (!drawing) ctx.moveTo(...f.plate.pixel)
          else ctx.lineTo(...f.plate.pixel)
          drawing = true
        }
        ctx.strokeStyle = '#c1fa60bb'
        ctx.lineWidth = 3
        ctx.stroke()
      }
      if (frame.plate && (layers.barbell || layers.path)) {
        const [x, y] = frame.plate.pixel
        ctx.beginPath()
        ctx.arc(x, y, 10, 0, Math.PI * 2)
        ctx.strokeStyle = '#172115'
        ctx.lineWidth = 6
        ctx.stroke()
        ctx.strokeStyle = frame.plate.interpolated ? '#ffbc60' : '#c1fa60'
        ctx.lineWidth = 3
        ctx.stroke()
      }
    }
    if (img.complete && img.naturalWidth) paint()
    else {
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
      img.addEventListener('load', paint)
    }
    return () => img.removeEventListener('load', paint)
  }, [frame, clip, images, source, layers.path, layers.barbell, barTrack])

  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(true)
  const [joint, setJoint] = useState<Joint>('Knee')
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
        (document.querySelector('dialog[open]') &&
          !(
            document.querySelector('.scoresDialog[open],.alignDialog[open]') &&
            ['ArrowLeft', 'ArrowRight'].includes(e.code)
          )) ||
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
  }, [playing, clip])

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
        {primary?.comparison && (
          <div className="modelSelect" role="group" aria-label="Reconstruction">
            {[primary.model, primary.comparison.model].map((model, i) => (
              <button
                key={model}
                aria-pressed={compare === Boolean(i)}
                onClick={() => setCompare(Boolean(i))}
              >
                {model}
              </button>
            ))}
          </div>
        )}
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
                {c.title} · {c.comparison ? 'Compare' : c.model}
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
                {barTrack && (layers.path || layers.barbell) && (
                  <small
                    className={frame.plate && !frame.plate.interpolated ? 'tracked' : 'uncertain'}
                  >
                    {!frame.plate
                      ? 'Plate not visible'
                      : frame.plate.interpolated
                        ? 'Plate · Interpolated'
                        : 'Plate · Tracked'}
                  </small>
                )}
              </div>
            )}
            <div className="canvas">
              <Scene
                {...{ pose, joint, request, side, barTrack }}
                layers={{
                  ...layers,
                  barbell: layers.barbell && (!clip || !!frame?.plate),
                  path: layers.path && (!clip || !!barTrack),
                }}
                reference={ghost}
                tracked={!!frame?.plate}
                inferredArm={frame?.inferredArm}
                evidence={frame?.visibility}
                onRotate={rotate}
              />
            </div>
            <div className="stageHead">
              <div>
                <h1>Snatch</h1>
                <span className="sample">
                  <Box size={14} /> {clip ? clip.model + ' · 3D estimate' : 'Sample motion'}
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
            {raw && (
              <BodyControls
                clip={raw}
                profile={profile}
                apply={setProfile}
                fitted={fitted}
                select={setFitted}
                pause={() => setPlaying(false)}
              />
            )}
            {frame && clip && (
              <Evidence
                frame={frame}
                model={clip.model}
                pause={() => setPlaying(false)}
                step={step}
                first={frame === clip.frames[0]}
                last={frame === clip.frames[clip.frames.length - 1]}
              />
            )}
            <div className="phaseTag">
              {frame ? (
                <>
                  <i
                    className={uncertain(joint) || frame.inferredArm !== undefined ? 'warn' : ''}
                  />
                  {!frame.visibility
                    ? 'Gap filled'
                    : frame.inferredArm !== undefined
                      ? (frame.inferredArm === 0 ? 'Right' : 'Left') + ' arm inferred'
                      : uncertain(joint)
                        ? joint + ' · Limited visibility'
                        : '3D estimate'}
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
                {clip && (
                  <button
                    className="refToggle"
                    aria-pressed={showRef}
                    title="Overlay the illustrated sample snatch scaled to this lifter"
                    onClick={() => showReference(!showRef)}
                  >
                    <i />
                    Reference
                  </button>
                )}
              </h2>
              {joints.map((name, i) => (
                <button
                  key={name}
                  title={
                    uncertain(name)
                      ? 'Estimated with limited image evidence or a grip constraint'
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
                      {uncertain(name) ? '≈' : ''}
                      {Math.round(angle(pose, name, side))}°
                    </strong>
                  </span>
                  {reference && (
                    <span
                      className="refValue"
                      title={
                        ghost
                          ? uncertain(name)
                            ? 'Comparison withheld for limited evidence'
                            : 'Difference from sample, lifter minus sample'
                          : 'Outside sample range'
                      }
                    >
                      {ghost ? Math.round(angle(ghost, name, side)) + '°' : '—'}
                      <small>
                        {!ghost
                          ? ''
                          : uncertain(name)
                            ? 'Low signal'
                            : angleDifference(angle(pose, name, side), angle(ghost, name, side))}
                      </small>
                    </span>
                  )}
                  <Spark
                    reference={refCurves?.[i]}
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
                .filter(([id]) => !clip || barTrack || (id !== 'barbell' && id !== 'path'))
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
          {primary && reference && (
            <Timing
              clip={primary}
              index={primary.nearest(time)}
              marks={marks}
              manual={!!savedMarks}
              aligned={!!ghost}
              change={updateMarks}
              seek={(i) => pauseAt(primary.frames[i].time)}
              pause={() => setPlaying(false)}
            />
          )}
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
