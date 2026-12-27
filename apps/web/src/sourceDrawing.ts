import type { Recording } from './recording.ts'

type Track = NonNullable<Recording['comparison']>
type Frame = Recording['frames'][number]

export function observationIndex(side: number, joint: number) {
  // Both arrays alternate right and left. Visibility also includes toes.
  return (joint < 3 ? joint : joint + 1) * 2 + side
}

export function drawSource(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  clip: Track,
  frame: Frame,
  showPath: boolean,
  showPlate: boolean,
  showJoints: boolean,
) {
  const w = img.naturalWidth,
    h = img.naturalHeight
  if (!w || !h) return
  ctx.drawImage(img, 0, 0)
  ctx.save()
  if (showPath) {
    for (const secondary of [false, true]) {
      ctx.beginPath()
      let drawing = false,
        any = false
      for (const f of clip.frames) {
        const p = secondary ? f.plate?.secondaryPixel : f.plate?.pixel
        if (!p) {
          drawing = false
          continue
        }
        if (drawing) ctx.lineTo(...p)
        else ctx.moveTo(...p)
        drawing = true
        any = true
      }
      if (any) {
        ctx.strokeStyle = secondary ? '#c1fa6066' : '#c1fa60bb'
        ctx.lineWidth = secondary ? 2 : 3
        ctx.stroke()
      }
    }
  }
  if (frame.plate && (showPlate || showPath)) {
    const { pixel, secondaryPixel, interpolated } = frame.plate
    if (secondaryPixel) {
      ctx.beginPath()
      ctx.moveTo(...pixel)
      ctx.lineTo(...secondaryPixel)
      ctx.strokeStyle = '#c1fa6055'
      ctx.lineWidth = 2
      ctx.stroke()
    }
    function marker(p: [number, number], radius: number) {
      ctx.beginPath()
      ctx.arc(...p, radius, 0, Math.PI * 2)
      ctx.strokeStyle = '#172115'
      ctx.lineWidth = 6
      ctx.stroke()
      ctx.strokeStyle = interpolated ? '#ffbc60' : '#c1fa60'
      ctx.lineWidth = 3
      ctx.stroke()
    }
    marker(pixel, secondaryPixel ? 7 : 10)
    if (secondaryPixel) marker(secondaryPixel, 7)
  }
  if (showJoints && frame.observations) {
    // Draw right and left chains separately, preserving the detector order on disk.
    const observations = frame.observations
    if (frame.head?.nose) {
      const [u, v] = frame.head.nose
      ctx.beginPath()
      ctx.arc(u * w, v * h, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = frame.head.source === 'face' ? '#c1fa60' : '#78dbfb'
      ctx.fill()
      ctx.strokeStyle = '#152431'
      ctx.lineWidth = 1.25
      ctx.stroke()
    }
    const points = [0, 2, 4, 6, 8, 10, 1, 3, 5, 7, 9, 11].map((i) => {
      const [u, v] = observations[i]
      return [u * w, v * h] as const
    })
    const strong = (i: number) => {
      const side = Math.floor(i / 6),
        joint = i % 6
      const index = observationIndex(side, joint)
      return !frame.occluded?.[index] && (frame.visibility?.[index] ?? 0) >= 0.5
    }
    const links = [
      [0, 1],
      [1, 2],
      [0, 3],
      [3, 4],
      [4, 5],
      [6, 7],
      [7, 8],
      [6, 9],
      [9, 10],
      [10, 11],
      [0, 6],
      [3, 9],
    ]
    for (const [a, b] of links) {
      ctx.beginPath()
      ctx.moveTo(...points[a])
      ctx.lineTo(...points[b])
      const visible = strong(a) && strong(b)
      ctx.globalAlpha = visible ? 1 : 0.42
      ctx.strokeStyle = visible ? '#72e8ffcc' : '#ffbc60'
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    points.forEach(([x, y], i) => {
      ctx.beginPath()
      ctx.arc(x, y, 5, 0, Math.PI * 2)
      const visible = strong(i)
      ctx.globalAlpha = visible ? 1 : 0.4
      ctx.fillStyle = visible ? '#72e8ff' : '#ffbc60'
      ctx.fill()
      ctx.strokeStyle = '#182126'
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.globalAlpha = 1
    })
  }
  ctx.restore()
}
