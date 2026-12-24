import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Recording } from './recording'
import type { Layers } from './Scene'
import { drawSource } from './sourceDrawing'
import { drawProjectedFloor, projectFloor } from './projectFloor'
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
}: Omit<Props, 'step' | 'pause' | 'floorProjection'> & {
  joints: boolean
  floor: ReturnType<typeof projectFloor>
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
    }
    if (img.complete && img.naturalWidth) paint()
    else {
      el.getContext('2d')?.clearRect(0, 0, el.width, el.height)
      img.addEventListener('load', paint)
    }
    return () => img.removeEventListener('load', paint)
  }, [clip, frame, images, layers.path, layers.barbell, joints, floor])
  return <canvas ref={canvas} aria-label="Source footage" />
}

export function SourceView({ clip, frame, images, layers, floorProjection, step, pause }: Props) {
  const [joints, setJoints] = useState(false)
  const [expanded, setExpanded] = useState(false)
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
            <SourceCanvas {...canvasProps} />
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
            {joints && (
              <p>2D detector observations · amber indicates weak evidence or likely occlusion.</p>
            )}
          </>
        )}
      </dialog>
    </div>
  )
}
