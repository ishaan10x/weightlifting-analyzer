/// <reference types="vite/client" />
import { useCallback, useMemo, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  Grid2X2,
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
import { dimensions } from './dimensions'
import { PlateControls } from './PlateControls'
import type { PlateStack } from './Barbell'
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
import { limitedAngle, uncertainGrip, visibleScores, loadClips, type Recording } from './recording'
import { Analysis } from './Analysis'
import { BodyControls, readProfile } from './BodyControls'
import { fitTrack, unifiedTrack } from './calibration'
import { Evidence } from './Evidence'
import { detectEvents, makeReference, type Marks } from './reference'
import { Timing, readTiming } from './Timing'
import { RepPicker } from './RepPicker'
import { detectReps, sliceRecording, type Rep } from './reps'
import { SourceView } from './SourceView'
import { ReferenceSelector } from './ReferenceSelector'
import {
  makeRecordedReference,
  resolveRecordedReference,
  type RecordedChoice,
} from './recordedReference'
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
      <SetPlayer
        key={selected}
        clip={all.find((c) => c.name === selected)}
        clips={all}
        {...{ setSelected, failed }}
      />
    </>
  )
}

type Selection = {
  clip?: Recording
  clips: Recording[]
  setSelected: (name: string) => void
  failed: boolean
}

function SetPlayer(props: Selection) {
  const full = props.clip
  const reps = useMemo(() => (full ? detectReps(full) : []), [full])
  const [selected, select] = useState<number | null>(() => (reps.length > 1 ? 0 : null))
  const segment = selected === null ? undefined : reps[selected]
  const primary = useMemo(
    () => (full && segment ? sliceRecording(full, segment.start, segment.end) : full),
    [full, segment],
  )
  const [compare, setCompare] = useState(false)
  const [showRef, showReference] = useState(
    () => new URLSearchParams(location.search).get('reference') === '1',
  )
  return (
    <Player
      key={selected ?? 'set'}
      {...props}
      clip={primary}
      {...{ full, reps, selected, select, compare, setCompare, showRef, showReference }}
    />
  )
}

function Player({
  clip: primary,
  clips,
  setSelected,
  failed,
  full,
  reps,
  selected,
  select,
  compare,
  setCompare,
  showRef,
  showReference,
}: Selection & {
  full?: Recording
  reps: Rep[]
  selected: number | null
  select: (i: number | null) => void
  compare: boolean
  setCompare: (value: boolean) => void
  showRef: boolean
  showReference: (value: boolean) => void
}) {
  const raw = compare && primary?.comparison ? primary.comparison : primary
  const wholeSet = selected === null && reps.length > 1
  const [profile, setProfile] = useState(() => readProfile(primary?.name ?? ''))
  const [fitted, setFitted] = useState(
    () =>
      !!primary?.frames[0]?.unifiedPose ||
      !!primary?.frames.some((f) => f.plate) ||
      !!Object.keys(profile).length,
  )
  const [grid, setGrid] = useState(false)
  const [useUnified, setUnified] = useState(true)
  const unifiedAvailable = !!raw?.frames[0]?.unifiedPose
  const unified = fitted && unifiedAvailable && useUnified
  const [useImage, setImage] = useState(false)
  const imageAvailable = !!raw?.frames[0]?.imagePose
  const clip = useMemo(
    () =>
      raw && fitted
        ? unified
          ? unifiedTrack(raw, profile)
          : fitTrack(raw, profile, useImage)
        : raw,
    [raw, profile, fitted, useImage, unified],
  )
  const [savedMarks, updateMarks] = useState<Marks | null>(() =>
    primary ? readTiming(primary) : null,
  )
  // Both reconstruction models share the same source clock and landmark frames.
  const marks = useMemo(() => {
    if (savedMarks) return savedMarks
    const rep = selected === null ? undefined : reps[selected]
    if (rep) return rep.marks.map((i) => (i === null ? null : i - rep.start))
    return primary ? detectEvents(primary) : []
  }, [primary, savedMarks, reps, selected])
  const [choice, choose] = useState<RecordedChoice | null>(null)
  const reference = useMemo(() => {
    if (!showRef || !clip || wholeSet) return null
    if (choice) {
      const source = resolveRecordedReference(clips, choice, readTiming)
      if (source) {
        const other = fitted
          ? {
              ...source.clip,
              ...(unified
                ? unifiedTrack(source.clip, readProfile(source.clip.name))
                : fitTrack(source.clip, readProfile(source.clip.name), useImage)),
            }
          : source.clip
        return makeRecordedReference(clip, marks, other, source.marks)
      }
    }
    return { ...makeReference(clip, marks), limited: () => false, reason: null }
  }, [showRef, clip, marks, wholeSet, choice, clips, fitted, useImage, unified])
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
  const uncertain = (name: Joint) => frame && limitedAngle(frame, name, side)
  const hiddenArm =
    frame && [0, 1].find((i) => frame.occluded?.[10 + i] && frame.occluded?.[12 + i])
  const gripWarning = frame && [0, 1].some((i) => uncertainGrip(frame, i))
  const limitedComparison = (name: Joint) =>
    uncertain(name) || (frame && reference?.limited(frame.time, name, side))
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
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(true)
  const [joint, setJoint] = useState<Joint>('Knee')
  const [request, setRequest] = useState<CameraRequest>({ view: '3D' })
  const [focus, setFocus] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const clock = useRef(time)
  const pose = frame?.pose ?? sample(time)
  const build = useMemo(() => dimensions(clip, sample(0)), [clip])
  const [manualPlates, setManualPlates] = useState<PlateStack>()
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
            document.querySelector('.scoresDialog[open],.alignDialog[open],.sourceDialog[open]') &&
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
        {full && <RepPicker clip={full} {...{ reps, selected, select }} />}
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
            {frame && source && images && clip && (
              <SourceView
                floorProjection={grid ? clip.floorProjection : undefined}
                {...{ clip, frame, images, layers, step }}
                pause={() => setPlaying(false)}
              />
            )}
            <div className="canvas">
              <Scene
                build={build}
                head={frame?.head}
                stack={manualPlates ?? clip?.plates}
                grid={grid}
                {...{ pose, joint, request, side, barTrack }}
                layers={{
                  ...layers,
                  barbell: layers.barbell && (!clip || !!frame?.plate),
                  path: layers.path && (!clip || !!barTrack),
                }}
                reference={ghost}
                sampleReference={!choice}
                tracked={!!frame?.plate}
                inferredArm={frame?.inferredArm}
                evidence={frame ? visibleScores(frame) : undefined}
                onRotate={rotate}
              />
            </div>
            <div className="stageHead">
              <div>
                <h1>Snatch</h1>
                <span className="sample">
                  <Box size={14} />{' '}
                  {clip
                    ? clip.model +
                      (unified
                        ? ' · Unified fit'
                        : useImage && imageAvailable && fitted
                          ? ' · Image fit'
                          : ' · 3D estimate')
                    : 'Sample motion'}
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
            <div className="fitRail">
              {raw && (
                <BodyControls
                  imageFit={fitted && useImage && imageAvailable}
                  unified={unified}
                  onUnified={
                    unifiedAvailable
                      ? () => {
                          setFitted(true)
                          setUnified(true)
                        }
                      : undefined
                  }
                  clip={raw}
                  profile={profile}
                  apply={setProfile}
                  fitted={fitted}
                  select={(enabled) => {
                    setFitted(enabled)
                    setUnified(false)
                  }}
                  pause={() => setPlaying(false)}
                />
              )}
              {frame && clip && (
                <Evidence
                  csv={
                    wholeSet
                      ? undefined
                      : {
                          frames: clip.frames,
                          mode: !fitted
                            ? 'raw'
                            : unified
                              ? 'unified'
                              : imageAvailable && useImage
                                ? 'image'
                                : 'fitted',
                        }
                  }
                  unified={unified}
                  imageAvailable={imageAvailable && !unified}
                  useImage={useImage && fitted}
                  setImage={(enabled) => {
                    if (enabled) setFitted(true)
                    setImage(enabled)
                  }}
                  frame={frame}
                  model={clip.model}
                  pause={() => setPlaying(false)}
                  step={step}
                  first={frame === clip.frames[0]}
                  last={frame === clip.frames[clip.frames.length - 1]}
                />
              )}
            </div>
            {choice && reference && !ghost && (
              <div className="compareNote">{reference.reason ?? 'Outside shared lift phases'}</div>
            )}
            <div className="phaseTag">
              {frame ? (
                <>
                  <i
                    className={
                      hiddenArm !== undefined ||
                      gripWarning ||
                      uncertain(joint) ||
                      frame.inferredArm !== undefined
                        ? 'warn'
                        : ''
                    }
                  />
                  {!frame.visibility
                    ? 'Gap filled'
                    : gripWarning
                      ? 'Grip uncertain'
                      : frame.inferredArm !== undefined
                        ? (frame.inferredArm === 0 ? 'Right' : 'Left') + ' arm inferred'
                        : hiddenArm !== undefined
                          ? (hiddenArm === 0 ? 'Right' : 'Left') + ' arm likely hidden'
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
              {clip && barTrack && (
                <PlateControls
                  clipName={clip.name}
                  detected={clip.plates}
                  onChange={setManualPlates}
                  pause={() => setPlaying(false)}
                />
              )}
              <button
                title="Estimated floor grid · 0.5 m"
                aria-label="Floor grid"
                aria-pressed={grid}
                onClick={() => setGrid(!grid)}
              >
                <Grid2X2 />
              </button>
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
                    aria-pressed={showRef && !wholeSet}
                    title={
                      wholeSet
                        ? 'Open the first rep to compare it'
                        : 'Overlay a snatch scaled to this lifter'
                    }
                    onClick={() => {
                      if (wholeSet) {
                        select(0)
                        showReference(true)
                      } else showReference(!showRef)
                    }}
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
                  data-limited={!!uncertain(name)}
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
                          ? limitedComparison(name)
                            ? 'Comparison withheld for limited evidence'
                            : 'Difference from reference, lifter minus reference'
                          : 'Outside comparison range'
                      }
                    >
                      {ghost ? Math.round(angle(ghost, name, side)) + '°' : '—'}
                      <small>
                        {!ghost
                          ? ''
                          : limitedComparison(name)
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
          {primary && full && reference && (
            <Timing
              selector={
                <ReferenceSelector
                  clips={clips}
                  target={full}
                  rep={selected}
                  value={choice}
                  onChange={(next) => {
                    setPlaying(false)
                    choose(next)
                  }}
                />
              }
              recorded={!!choice}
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
