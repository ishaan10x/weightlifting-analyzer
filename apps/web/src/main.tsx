import { useCallback, useEffect, useRef, useState } from 'react'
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
import { angle, sample, joints, type Joint, duration, fps, phases, phaseAt } from './motion'
import './style.css'

const clamp = (n: number) => Math.max(0, Math.min(duration, n))
const format = (n: number) => '0:' + n.toFixed(2).padStart(5, '0')
const curves = joints.map((joint) =>
  Array.from({ length: 121 }, (_, i) => angle(sample((i / 120) * duration), joint)),
)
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

function Spark({ index, time, active }: { index: number; time: number; active: boolean }) {
  const values = curves[index]
  const y = (a: number) => 31 - (a / 180) * 26
  const x = (time / duration) * 120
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
  const [time, setTime] = useState(2.53)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(true)
  const [joint, setJoint] = useState<Joint>('Knee')
  const [layers, setLayers] = useState<Layers>({
    barbell: true,
    path: false,
    bones: false,
    guides: true,
  })
  const [request, setRequest] = useState<CameraRequest>({ view: '3D' })
  const [focus, setFocus] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const clock = useRef(time)
  const pose = sample(time)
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
        <button className="keys" onClick={() => dialog.current?.showModal()}>
          <Keyboard size={17} /> Shortcuts
        </button>
      </header>
      <main className={focus ? 'focus' : ''}>
        <div className="workspace">
          <section className="stage panel" aria-label="3D snatch viewer">
            <div className="canvas">
              <Scene {...{ pose, layers, joint, request }} onRotate={rotate} />
            </div>
            <div className="stageHead">
              <div>
                <h1>Snatch</h1>
                <span className="sample">
                  <Box size={14} /> Sample motion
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
              <i />
              {phases[phase].name}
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
                  aria-pressed={layers.guides && joint === name}
                  onClick={() => {
                    setJoint(name)
                    setLayers({ ...layers, guides: true })
                  }}
                >
                  <span>
                    {name}
                    <strong>{Math.round(angle(pose, name))}°</strong>
                  </span>
                  <Spark index={i} time={time} active={layers.guides && joint === name} />
                </button>
              ))}
            </section>
            <section className="panel layers">
              <h2>
                <LayersIcon />
                Display
              </h2>
              {options.map(([id, label, Icon]) => (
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
                  onChange={(e) => setSpeed(+e.target.value)}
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
