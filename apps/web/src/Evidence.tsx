import { useRef } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { uncertainGrip, type Recording } from './recording'
import { downloadRepCsv, type CsvSelection } from './repCsv'
import './evidenceCsv.css'

type Frame = Recording['frames'][number]
const joints = ['Hip', 'Knee', 'Ankle', 'Toe', 'Shoulder', 'Elbow', 'Wrist']

export function Evidence({
  unified,
  csv,
  imageAvailable,
  useImage,
  setImage,
  frame,
  model,
  pause,
  step,
  first,
  last,
}: {
  unified: boolean
  csv?: CsvSelection
  imageAvailable: boolean
  useImage: boolean
  setImage: (enabled: boolean) => void
  frame: Frame
  model: string
  pause: () => void
  step: (n: number) => void
  first: boolean
  last: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const gv = model === 'GVHMR'
  return (
    <>
      <button
        className="scoresButton"
        onClick={() => {
          pause()
          ref.current?.showModal()
        }}
      >
        2D scores
      </button>
      <dialog className="scoresDialog" aria-label="2D joint scores" ref={ref}>
        <h2>
          2D joint scores
          <button aria-label="Close scores" onClick={() => ref.current?.close()}>
            <X />
          </button>
        </h2>
        <div className="framePicker">
          <button disabled={first} aria-label="Previous score frame" onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          Frame {frame.index}
          <button disabled={last} aria-label="Next score frame" onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </div>
        {unified && (
          <p>
            Unified uses one camera and level floor for the full clip. Distances use estimated body
            scale. Hidden joints have less influence.
          </p>
        )}
        {unified && frame.unifiedSwaps?.some(Boolean) && (
          <p className="weak">
            Left and right labels adjusted for this frame. Raw shows the detector labels.
          </p>
        )}
        {imageAvailable && (
          <label className="imageFitControl">
            <input
              type="checkbox"
              checked={useImage}
              onChange={(e) => setImage(e.target.checked)}
            />
            <span>
              Refine from video
              <small>
                Experimental. Uses nearby frames and 2D evidence in Fitted mode. Hidden joints can
                still be wrong.
              </small>
            </span>
          </label>
        )}
        <p>
          Head ·{' '}
          {frame.head?.source === 'face'
            ? 'Face landmarks'
            : frame.head?.source === 'pose'
              ? 'Body landmarks'
              : frame.head
                ? 'Interpolated'
                : 'Estimated from torso'}
          . Head direction is approximate.
        </p>
        <table>
          <thead>
            <tr>
              <th>Joint</th>
              <th>Right</th>
              <th>Left</th>
            </tr>
          </thead>
          <tbody>
            {joints.map((label, i) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {[0, 1].map((j) => {
                  const v = gv && i === 3 ? undefined : frame.visibility?.[2 * i + j]
                  const inferred = frame.inferredArm === j && i >= 5
                  const hidden = frame.occluded?.[2 * i + j]
                  return (
                    <td key={j} className={v !== undefined && v < 0.5 ? 'weak' : ''}>
                      {inferred && <span title="Fitted using bar contact">*</span>}{' '}
                      {v === undefined ? '—' : v.toFixed(2)}
                      {hidden && (
                        <span
                          className="evidenceHidden"
                          role="img"
                          aria-label="Likely hidden"
                          title="Likely hidden"
                        >
                          ○
                        </span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {(frame.occluded?.some(Boolean) ||
          !frame.visibility ||
          frame.visibility.filter((v, i) => i !== 6 && i !== 7 && v < 0.5).length >= 3) && (
          <p>
            For a clearer view, try a level tripod 30–45° off front. Include both plates, the feet
            and the overhead position.
          </p>
        )}
        {frame.occluded?.some(Boolean) && (
          <p className="evidenceOcclusionLegend">
            ○ Likely hidden from this camera · estimated from body and plate geometry
          </p>
        )}
        {[0, 1].some((i) => uncertainGrip(frame, i)) && (
          <p className="weak">
            Grip uncertain ·{' '}
            {['Right', 'Left'].filter((_, i) => uncertainGrip(frame, i)).join(' and ')} wrist
            estimate outside the grip range. This can also happen during a release.
          </p>
        )}
        {frame.inferredArm !== undefined && (
          <p className="weak">
            * The fitted {frame.inferredArm === 0 ? 'right' : 'left'} elbow and wrist use the bar
            and opposite arm to estimate the grip.
          </p>
        )}
        <p>
          {gv ? 'ViTPose detection strength' : 'Landmark visibility'} ranges from 0 to 1. Amber
          marks scores below 0.50. A dash means no score is available.
        </p>
        {csv && csv.frames.length > 0 && (
          <>
            <button className="evidenceCsv" onClick={() => downloadRepCsv(csv)}>
              Download rep CSV
            </button>
            <p>Exports this rep's current mode, angles, evidence and bar measurements.</p>
          </>
        )}
        <p>
          Scores describe image evidence. Even a high score can miss occlusion or depth. Raw and
          Fitted share these scores.
        </p>
      </dialog>
    </>
  )
}
