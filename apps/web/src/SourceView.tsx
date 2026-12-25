import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Recording } from './recording'
import type { Layers } from './Scene'
import { drawSource } from './sourceDrawing'
import {
  drawGroundRuler,
  drawProjectedFloor,
  groundPoint,
  projectFloor,
  type GroundPoint,
} from './projectFloor'
import './sourceView.css'

type Track = NonNullable<Recording['comparison']>
type Frame = Recording['frames'][number]
type Props = {
  clip: Track
  frame: Frame
  images: HTMLImageElement[]
  layers: Layers
  floorProjection?: number[][]
  step: (n: number) => void
  pause: () => void
}

function SourceCanvas({
  clip,
  frame,
  images,
  layers,
  joints,
  floor,
  ruler,
  pickGround,
}: Omit<Props, 'step' | 'pause' | 'floorProjection'> & {
  joints: boolean
  floor: ReturnType<typeof projectFloor>
  ruler?: GroundPoint[]
  pickGround?: (u: number, v: number) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current
    const img = images[clip.nearest(frame.time)]
    if (!el || !img) return
    const paint = () => {
      if (!img.naturalWidth || !img.naturalHeight) return
      el.width = img.naturalWidth
      el.height = img.naturalHeight
      const ctx = el.getContext('2d')
      if (!ctx) return
      drawSource(ctx, img, clip, frame, layers.path, layers.barbell, joints)
      if (floor) drawProjectedFloor(ctx, floor, el.clientWidth)
      if (ruler) drawGroundRuler(ctx, ruler, el.clientWidth)
    }
    if (img.complete && img.naturalWidth) paint()
    else {
      el.getContext('2d')?.clearRect(0, 0, el.width, el.height)
      img.addEventListener('load', paint)
    }
    return () => img.removeEventListener('load', paint)
  }, [clip, frame, images, layers.path, layers.barbell, joints, floor, ruler])
  return (
    <canvas
      ref={canvas}
      aria-label={pickGround ? 'Source footage with ground ruler' : 'Source footage'}
      className={pickGround ? 'groundRulerCanvas' : undefined}
      onClick={
        pickGround &&
        ((event) => {
          const img = images[clip.nearest(frame.time)]
          if (!img?.complete || !img.naturalWidth) return
          const rect = event.currentTarget.getBoundingClientRect()
          pickGround(
            (event.clientX - rect.left) / rect.width,
            (event.clientY - rect.top) / rect.height,
          )
        })
      }
    />
  )
}

export function SourceView({ clip, frame, images, layers, floorProjection, step, pause }: Props) {
  const [joints, setJoints] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [ruler, setRuler] = useState<GroundPoint[]>([])
  const [invalidGround, setInvalidGround] = useState(false)
  useEffect(() => {
    setRuler([])
    setInvalidGround(false)
  }, [floorProjection])
  const dialog = useRef<HTMLDialogElement>(null)
  const hasPlate = useMemo(() => clip.frames.some((f) => !!f.plate), [clip])
  useEffect(() => {
    const el = dialog.current
    if (expanded && el && !el.open) el.showModal()
    else if (!expanded && el?.open) el.close()
  }, [expanded])
  function move(n: number) {
    pause()
    step(n)
  }
  const floor = useMemo(() => projectFloor(floorProjection), [floorProjection])
  const canvasProps = { clip, frame, images, layers, joints, floor }
  function pickGround(u: number, v: number) {
    if (!floorProjection) return
    const point = groundPoint(floorProjection, [u, v])
    setInvalidGround(!point)
    if (point) setRuler((old) => (old.length === 1 ? [...old, point] : [point]))
  }
  const distance =
    ruler.length === 2
      ? Math.hypot(ruler[1].world[0] - ruler[0].world[0], ruler[1].world[1] - ruler[0].world[1])
      : null
  const controls = (
    <>
      {frame.observations && (
        <button type="button" aria-pressed={joints} onClick={() => setJoints(!joints)}>
          2D joints
        </button>
      )}
    </>
  )
  return (
    <div className="reference sourceView">
      <SourceCanvas {...canvasProps} />
      <span>Source · Frame {frame.index}</span>
      {hasPlate && (layers.path || layers.barbell) && (
        <small className={frame.plate && !frame.plate.interpolated ? 'tracked' : 'uncertain'}>
          {!frame.plate
            ? 'Plate not visible'
            : frame.plate.interpolated
              ? 'Plate · Interpolated'
              : frame.plate.source === 'plate-template'
                ? 'Plates · Reacquired'
                : 'Plate · Tracked'}
        </small>
      )}
      <div className="sourceActions">
        {controls}
        <button
          type="button"
          aria-label="Expand source footage"
          title="Expand source footage"
          onClick={() => {
            pause()
            setExpanded(true)
          }}
        >
          <Maximize2 />
        </button>
      </div>
      <dialog
        className="sourceDialog"
        ref={dialog}
        aria-label="Expanded source footage"
        onClose={() => setExpanded(false)}
      >
        {expanded && (
          <>
            <div className="sourceDialogHead">
              <strong>Source · Frame {frame.index}</strong>
              <button
                type="button"
                aria-label="Close expanded source"
                onClick={() => setExpanded(false)}
              >
                <X />
              </button>
            </div>
            <SourceCanvas
              {...canvasProps}
              ruler={floor ? ruler : undefined}
              pickGround={floor ? pickGround : undefined}
            />
            <div className="sourceDialogActions">
              <button
                type="button"
                aria-label="Previous source frame"
                disabled={frame.index === clip.frames[0].index}
                onClick={() => move(-1)}
              >
                <ChevronLeft />
              </button>
              <button
                type="button"
                aria-label="Next source frame"
                disabled={frame.index === clip.frames[clip.frames.length - 1].index}
                onClick={() => move(1)}
              >
                <ChevronRight />
              </button>
              {controls}
            </div>
            {floor && (
              <section className="groundRuler" aria-label="Ground ruler">
                <div>
                  <output aria-live="polite">
                    {invalidGround
                      ? 'Choose a point inside the floor grid, away from the horizon.'
                      : distance !== null
                        ? `About ${distance.toFixed(2)} m`
                        : ruler.length
                          ? 'Choose a second point.'
                          : 'Click two points on the grid.'}
                  </output>
                  <button
                    type="button"
                    disabled={!ruler.length && !invalidGround}
                    onClick={() => {
                      setRuler([])
                      setInvalidGround(false)
                    }}
                  >
                    Clear ruler
                  </button>
                </div>
                <small>Scale is estimated. Measure only on level ground.</small>
              </section>
            )}
            {joints && (
              <p>2D detector observations · amber indicates weak evidence or likely occlusion.</p>
            )}
          </>
        )}
      </dialog>
    </div>
  )
}
