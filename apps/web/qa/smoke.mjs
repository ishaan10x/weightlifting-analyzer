import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { sample } from '../src/motion.ts'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const base = new URL(process.env.LIFTLAB_QA_URL || 'http://127.0.0.1:5174')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname), 'Use a loopback server')

// Two authored lifts at 30 Hz, with synthetic 2D evidence.
const frames = Array.from({ length: 242 }, (_, i) => {
  const pose = sample((i % 121) / 30)
  const limbs = pose.limbs.map((l) =>
    Object.fromEntries(Object.entries(l).map(([key, v]) => [key, v.toArray()])),
  )
  return {
    index: i,
    time: i / 30,
    limbs,
    visibility: Array(14).fill(0.9),
    observations: Array.from({ length: 12 }, (_, j) => [
      0.35 + Math.floor(j / 6) * 0.3,
      0.2 + (j % 6) * 0.1,
    ]),
    plate: {
      center: pose.limbs[0].wrist.clone().lerp(pose.limbs[1].wrist, 0.5).toArray(),
      pixel: [180, 180],
      secondaryPixel: [460, 180],
      score: 0.9,
    },
  }
})
const repFrames = frames
const motion = {
  version: 1,
  fps: 30,
  title: 'Synthetic session',
  model: 'Synthetic A',
  frames: repFrames,
  comparison: { version: 1, fps: 30, model: 'GVHMR', frames: repFrames },
}
const picture =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#29323a"/><path d="M0 300H640" stroke="#82909a"/></svg>'

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] })
try {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    const context = await browser.newContext({ viewport })
    const page = await context.newPage()
    // Avoid development hot reloads interrupting an active test.
    await page.routeWebSocket(/.*/, (ws) => ws.close())
    let job = null
    let posts = 0
    await page.route('**/local-clips/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path.endsWith('/local-clips/')) return route.fulfill({ json: ['synthetic'] })
      if (path.endsWith('/synthetic/motion.json')) return route.fulfill({ json: motion })
      if (/\/synthetic\/\d+\.jpg$/.test(path))
        return route.fulfill({ contentType: 'image/svg+xml', body: picture })
      return route.fulfill({ status: 404 })
    })
    await page.route('**/analysis/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/analysis/' && request.method() === 'GET')
        return route.fulfill({ json: { clips: [], job } })
      if (path === '/analysis/' && request.method() === 'POST') {
        posts++
        job = {
          id: 'qa-job',
          title: 'Synthetic',
          state: 'running',
          progress: 'Tracking',
          startedAt: Date.now() - 65000,
        }
        return route.fulfill({ status: 202, json: { id: job.id } })
      }
      if (path === '/analysis/qa-job/cancel' && request.method() === 'POST') {
        posts++
        const reply = { ...job, cancelRequested: true, progress: 'Cancelling analysis…' }
        job = { ...reply, state: 'cancelled', progress: 'Analysis cancelled.' }
        return route.fulfill({ status: 202, json: reply })
      }
      return route.fulfill({ status: 404 })
    })
    await page.goto(new URL('/?clip=synthetic', base).href, { waitUntil: 'domcontentloaded' })
    const reps = page.getByLabel('Repetition')
    await reps.waitFor({ timeout: 30000 })
    await reps.selectOption('')
    await reps.selectOption('1')
    assert.equal(await reps.inputValue(), '1')
    await page.getByRole('button', { name: 'Body & grip' }).click()
    const body = page.getByRole('dialog', { name: 'Body and grip measurements' })
    await body.getByLabel('Standing height').fill('180')
    await body.getByLabel('Profile name').fill('QA athlete')
    await body.getByRole('button', { name: 'Save as new' }).click()
    await body.getByRole('button', { name: 'Apply fit' }).click()
    await page.getByRole('switch', { name: 'Bar path' }).click()
    await page.getByRole('switch', { name: 'Skeleton' }).click()
    await page.getByRole('button', { name: '2D joints' }).click()
    assert.equal(
      await page.getByRole('button', { name: '2D joints' }).getAttribute('aria-pressed'),
      'true',
    )
    await page.getByRole('button', { name: 'Expand source footage' }).click()
    const source = page.getByRole('dialog', { name: 'Expanded source footage' })
    await source.getByRole('button', { name: 'Next source frame' }).click()
    await source.getByRole('button', { name: 'Close expanded source' }).click()
    const upload = page.locator('input[type=file]')
    const file = {
      name: 'synthetic.mov',
      mimeType: 'video/quicktime',
      buffer: Buffer.from('unsupported fixture'),
    }
    await upload.setInputFiles(file)
    await page
      .getByRole('dialog', { name: 'Prepare video' })
      .getByRole('button', { name: 'Cancel' })
      .click()
    assert.equal(posts, 0)
    await upload.setInputFiles(file)
    await page.getByRole('button', { name: 'Start analysis' }).click()
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await page.getByRole('button', { name: 'Keep', exact: true }).click()
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm stop' }).click()
    await page.getByText('Analysis cancelled.', { exact: true }).waitFor()
    assert.equal(posts, 2)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
    console.log('Passed', viewport.width + 'px')
    await context.close()
  }
} finally {
  await browser.close()
}
