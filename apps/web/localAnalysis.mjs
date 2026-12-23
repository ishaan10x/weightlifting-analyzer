import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, readdir, stat, unlink, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const maxBytes = 150 * 1024 ** 2
const validId = /^[a-zA-Z0-9_-]+$/

// This development-only bridge never imports a model. The executable and
// private output root come from the operator, never from the HTTP request.
export function localAnalysis({ runner, folder }) {
  if (!isAbsolute(runner) || !isAbsolute(folder)) throw Error('Expected absolute analyzer paths')
  let job = null
  let child = null

  async function launch(input, dest, title, current, trim) {
    try {
      await new Promise((resolve, reject) => {
        child = spawn(runner, [input, dest, title, ...trim], {
          stdio: ['ignore', 'ignore', 'inherit'],
        })
        child.once('error', reject)
        child.once('close', (code) =>
          code === 0 ? resolve() : reject(Error('Worker exited ' + code)),
        )
      })
      const motion = JSON.parse(await readFile(join(dest, 'motion.json'), 'utf8'))
      if (!Array.isArray(motion.frames) || motion.frames.length < 2) throw Error('No motion data')
      await unlink(input)
      current.state = 'ready'
    } catch (error) {
      console.error('Analysis failed', error)
      current.message = await readFile(join(dest, 'progress.txt'), 'utf8').catch(() => '')
      // Only discard the scratch directory created for this failed job.
      await rm(dest, { recursive: true, force: true }).catch(console.error)
      current.state = 'error'
    } finally {
      child = null
    }
  }

  async function handle(req, res) {
    const url = req.url ?? ''
    const host = req.headers.host
    const send = (code, value) => {
      res.statusCode = code
      res.end(JSON.stringify(value))
    }
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (
      !loopback.has(req.socket.remoteAddress) ||
      !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host ?? '') ||
      (req.headers.origin && req.headers.origin !== 'http://' + host) ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    )
      return send(403, 'Local use only')
    if (req.method === 'POST' && url === '/') {
      if (
        req.headers.origin !== 'http://' + host ||
        req.headers['content-type'] !== 'application/octet-stream'
      )
        return send(403, 'Use the local viewer')
      const bytes = Number(req.headers['content-length'])
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxBytes)
        return send(413, 'Choose a video under 150 MB.')
      if (job?.state === 'running') return send(409, 'Another lift is processing.')
      const from = req.headers['x-clip-start']
      const to = req.headers['x-clip-end']
      const trim = []
      if (from !== undefined || to !== undefined) {
        const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?$/
        if (!decimal.test(from ?? '') || !decimal.test(to ?? ''))
          return send(400, 'Select a valid start and end time.')
        const a = Number(from),
          b = Number(to)
        if (!Number.isFinite(b) || a < 0 || b - a < 0.5 - 1e-6 || b - a > 20 + 1e-6)
          return send(400, 'Choose a section between 0.5 and 20 seconds.')
        trim.push(String(a), String(b))
      }
      const id = randomUUID()
      const title =
        String(req.headers['x-clip-title'] ?? '')
          .replace(/[^a-zA-Z0-9 _-]/g, '')
          .trim()
          .slice(0, 48) || 'New lift'
      const dest = join(folder, id)
      const input = join(dest, 'source.video')
      const current = { id, title, state: 'running' }
      let created = false
      job = current
      try {
        await mkdir(folder, { recursive: true, mode: 0o700 })
        await mkdir(dest, { mode: 0o700 })
        created = true
        await pipeline(req, createWriteStream(input, { flags: 'wx', mode: 0o600 }))
      } catch (error) {
        if (created) await rm(dest, { recursive: true, force: true }).catch(console.error)
        current.state = 'error'
        throw error
      }
      void launch(input, dest, title, current, trim)
      return send(202, current)
    }
    if (req.method !== 'GET') return send(405, 'Unsupported method')
    if (url === '/') {
      const entries = await readdir(folder, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      const clips = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !validId.test(entry.name)) continue
        if (job?.id === entry.name && job.state !== 'ready') continue
        const s = await stat(join(folder, entry.name, 'motion.json')).catch(() => null)
        if (s?.isFile()) clips.push({ id: entry.name, mtime: s.mtimeMs })
      }
      const progress =
        job?.state === 'running'
          ? await readFile(join(folder, job.id, 'progress.txt'), 'utf8').catch(() => '')
          : ''
      return send(200, {
        clips: clips.sort((a, b) => b.mtime - a.mtime).map((c) => c.id),
        job: job && { ...job, progress: job.message || progress },
      })
    }
    const match = url.match(/^\/([a-zA-Z0-9_-]+)\/(motion\.json|\d+\.jpg)$/)
    if (match && (job?.id !== match[1] || job.state === 'ready')) {
      const data = await readFile(join(folder, match[1], match[2])).catch(() => null)
      if (data) {
        if (url.endsWith('.jpg')) res.setHeader('Content-Type', 'image/jpeg')
        return res.end(data)
      }
    }
    send(404, 'Recording not found')
  }
  return {
    name: 'local-analysis',
    configureServer(server) {
      server.httpServer?.once('close', () => child?.kill())
      server.middlewares.use('/analysis', (req, res) => {
        handle(req, res).catch((error) => {
          console.error(error)
          if (!res.headersSent) res.statusCode = 500
          res.end(JSON.stringify('Could not process the video locally.'))
        })
      })
    },
  }
}
