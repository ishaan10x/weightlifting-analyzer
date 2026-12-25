import { angle, joints } from './motion.ts'
import { gripGap, limitedAngle, uncertainGrip, type Recording } from './recording.ts'

type Frame = Recording['frames'][number]
export type CsvSelection = { frames: Frame[]; mode: 'raw' | 'fitted' | 'image' | 'unified' }

const sides = ['right', 'left'] as const
const scoreJoints = ['hip', 'knee', 'ankle', 'toe', 'shoulder', 'elbow', 'wrist']
const sources = new Set(['plate-circle', 'plate-pair', 'plate-rim', 'plate-template'])
const number = (n: number | undefined) =>
  typeof n === 'number' && Number.isFinite(n) ? String(Number(n.toFixed(4))) : ''

export function repCsv({ frames, mode }: CsvSelection) {
  const headers = ['source_frame_index', 'rep_time_s', 'mode']
  for (const joint of joints)
    for (const side of sides) {
      const key = joint.toLowerCase() + '_' + side
      headers.push(key + '_deg', key + '_limited')
    }
  headers.push('right_arm_inferred', 'left_arm_inferred', 'image_evidence_available')
  for (const joint of scoreJoints)
    for (const side of sides) headers.push(joint + '_' + side + '_score')
  headers.push(
    'plate_source',
    'plate_interpolated',
    'plate_score',
    'bar_x_m',
    'bar_y_m',
    'bar_z_m',
    'plate_x_px',
    'plate_y_px',
    'secondary_plate_x_px',
    'secondary_plate_y_px',
  )
  for (const joint of scoreJoints)
    for (const side of sides) headers.push(joint + '_' + side + '_occluded')
  for (const side of sides) headers.push(side + '_wrist_gap_m', side + '_grip_uncertain')
  const rows = frames.map((frame) => {
    const row = [
      number(frame.index),
      number(frame.time),
      mode === 'unified'
        ? 'unified'
        : mode === 'image'
          ? 'image'
          : mode === 'fitted'
            ? 'fitted'
            : 'raw',
    ]
    for (const joint of joints)
      for (const side of [0, 1]) {
        const weak = limitedAngle(frame, joint, side)
        row.push(number(angle(frame.pose, joint, side)), weak ? '1' : '0')
      }
    row.push(
      frame.inferredArm === 0 ? '1' : '0',
      frame.inferredArm === 1 ? '1' : '0',
      frame.visibility ? '1' : '0',
    )
    for (let i = 0; i < scoreJoints.length * 2; i++) row.push(number(frame.visibility?.[i]))
    const p = frame.plate
    row.push(
      p?.source && sources.has(p.source) ? p.source : '',
      p ? (p.interpolated ? '1' : '0') : '',
      number(p?.score),
      number(p && frame.pose.bar.x),
      number(p && frame.pose.bar.y),
      number(p && frame.pose.bar.z),
      number(p?.pixel[0]),
      number(p?.pixel[1]),
      number(p?.secondaryPixel?.[0]),
      number(p?.secondaryPixel?.[1]),
    )
    for (let i = 0; i < scoreJoints.length * 2; i++) {
      const hidden = frame.occluded?.[i]
      row.push(hidden === undefined ? '' : hidden ? '1' : '0')
    }
    for (const side of [0, 1])
      row.push(
        number(p && gripGap(frame.pose.limbs[side].wrist, frame.pose.bar)),
        p ? (uncertainGrip(frame, side) ? '1' : '0') : '',
      )
    return row.join(',')
  })
  return [headers.join(','), ...rows].join('\r\n') + '\r\n'
}

export function downloadRepCsv(selection: CsvSelection) {
  const url = URL.createObjectURL(new Blob([repCsv(selection)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'liftlab-rep.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
