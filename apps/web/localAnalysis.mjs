import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdir, readFile, readdir, rename, unlink, rm } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const maxBytes = 150 * 1024 ** 2
const validId = /^[a-zA-Z0-9_-]+$/
const cancelGraceMs = 2000

async function fileInfo(path) {
  const info = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  return info
}

async function workerProgress(dir) {
  const path = join(dir, 'progress.txt')
  try {
    return (await fileInfo(path))?.isFile() ? await readFile(path, 'utf8') : ''
  } catch {
    return ''
  }
}

async function readMotion(path) {
  if (!(await fileInfo(path))?.isFile()) throw Error('No motion data')
  const motion = JSON.parse(await readFile(path, 'utf8'))
  if (!Array.isArray(motion.frames) || motion.frames.length < 2) throw Error('No motion data')
  return motion.frames
}

// This development-only bridge never imports a model. The executable and
// private output root come from the operator, never from the HTTP request.
export function localAnalysis({ runner, folder }) {
  if (!isAbsolute(runner) || !isAbsolute(folder)) throw Error('Expected absolute analyzer paths')
  let job = null
  let active = null
  const validated = new Map()

  async function completedPreview(dir) {
    try {
      if (!(await fileInfo(dir))?.isDirectory() || (await fileInfo(join(dir, 'source.video'))))
        return null
      const path = join(dir, 'motion.json')
      const info = await fileInfo(path)
      if (!info?.isFile()) return null
      const fingerprint = [info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':')
      const old = validated.get(path)
      if (old?.fingerprint === fingerprint) return old
      const frames = await readMotion(path)
      const previews = new Set(frames
        .filter((frame) => Number.isSafeInteger(frame?.index) && frame.index >= 0)
        .map((frame) => frame.index + '.jpg'))
      const result = { fingerprint, mtime: info.mtimeMs, previews }
      validated.set(path, result)
      if (validated.size > 128) validated.delete(validated.keys().next().value)
      return result
    } catch {
      // Corrupt or unfinished legacy outputs are inaccessible.
      return null
    }
  }

  function cancel(current) {
    if (current.status.cancelRequested) return
    current.status.cancelRequested = true
    current.upload.abort()
    const worker = current.worker
    if (!worker || worker.exitCode !== null || worker.signalCode !== null) return
    try {
      worker.kill('SIGTERM')
    } catch (error) {
      console.error('Could not signal analysis worker', error)
    }
    current.killTimer = setTimeout(() => {
      if (active === current && current.worker === worker &&
          worker.exitCode === null && worker.signalCode === null) {
        try {
          worker.kill('SIGKILL')
        } catch (error) {
          console.error('Could not terminate analysis worker', error)
        }
      }
    }, cancelGraceMs)
    current.killTimer.unref()
  }

  async function finish(current, error) {
    clearTimeout(current.killTimer)
    let progress = ''
    if (error && !current.status.cancelRequested) {
      console.error('Analysis failed', error)
      if (current.created)
        progress = await workerProgress(current.stage)
    }
    // Only discard the scratch directory this process created for this job.
    let cleanupError
    if (current.created && !current.published) {
      try {
        await rm(current.stage, { recursive: true, force: true, maxRetries: 3 })
      } catch (error) {
        console.error('Analysis cleanup failed', error)
        cleanupError = error
      }
    }
    if (cleanupError) {
      current.status.message = 'Could not clean up the private analysis files.'
      current.status.state = 'error'
    } else if (current.status.cancelRequested) {
      current.status.message = 'Analysis cancelled.'
      current.status.state = 'cancelled'
    } else if (error) {
      current.status.message = progress || 'Could not process the video locally.'
      current.status.state = 'error'
    } else {
      current.status.state = 'ready'
    }
    active = null
  }

  async function launch(current, trim) {
    let error
    try {
      if (current.status.cancelRequested) return
      await new Promise((resolve, reject) => {
        const worker = spawn(runner, [current.input, current.stage, current.status.title, ...trim], {
          shell: false,
          stdio: ['ignore', 'ignore', 'inherit'],
        })
        current.worker = worker
        let spawnError
        worker.on('error', (err) => { spawnError = err })
        worker.once('close', (code) => {
          clearTimeout(current.killTimer)
          current.worker = null
          if (spawnError) reject(spawnError)
          else if (code === 0) resolve()
          else reject(Error('Worker exited ' + code))
        })
      })
      if (current.status.cancelRequested) return
      await readMotion(join(current.stage, 'motion.json'))
      await unlink(current.input)
      if (await fileInfo(current.dest)) throw Error('Analysis result already exists')
      if (current.status.cancelRequested) return
      // The final rename is the publication boundary. A completed job can
      // no longer be cancelled once that atomic operation has begun.
      current.publishing = true
      await rename(current.stage, current.dest)
      current.published = true
    } catch (err) {
      error = err
    } finally {
      await finish(current, error)
    }
  }

  async function handle(req, res) {
    const url = req.url ?? ''
    const host = req.headers.host
    const send = (code, value) => {
      if (res.destroyed || res.writableEnded) return
      res.statusCode = code
      // Rejecting an upload before its body arrives must not leave that
      // incomplete HTTP message on a reusable connection.
      if (req.method === 'POST' && !req.complete) res.setHeader('Connection', 'close')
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

    const cancellation = url.match(/^\/([a-zA-Z0-9_-]+)\/cancel$/)
    if (req.method === 'POST' && cancellation) {
      if (req.headers.origin !== 'http://' + host) return send(403, 'Use the local viewer')
      if (!active || active.status.id !== cancellation[1]) return send(404, 'Analysis is not running')
      if (active.publishing) return send(409, 'Analysis is already finishing')
      cancel(active)
      return send(202, active.status)
    }

    if (req.method === 'POST' && url === '/') {
      if (
        req.headers.origin !== 'http://' + host ||
        req.headers['content-type'] !== 'application/octet-stream'
      )
        return send(403, 'Use the local viewer')
      const bytes = Number(req.headers['content-length'])
      if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxBytes)
        return send(413, 'Choose a video under 150 MB.')
      if (active) return send(409, 'Another lift is processing.')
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
      // A leading dot excludes staging from listing and route matching,
      // even if the server restarts before this job completes.
      const stage = join(folder, '.analysis-' + id)
      const current = {
        status: { id, title, state: 'running', startedAt: Date.now() },
        stage,
        dest: join(folder, id),
        input: join(stage, 'source.video'),
        upload: new AbortController(),
        created: false,
        published: false,
      }
      active = current
      job = current.status
      try {
        await mkdir(folder, { recursive: true, mode: 0o700 })
        await mkdir(stage, { mode: 0o700 })
        current.created = true
        await pipeline(req, createWriteStream(current.input, { flags: 'wx', mode: 0o600 }), {
          signal: current.upload.signal,
        })
        if ((await fileInfo(current.input))?.size !== bytes) throw Error('Incomplete upload')
      } catch (error) {
        if (req.aborted) current.status.cancelRequested = true
        await finish(current, error)
        return send(current.status.state === 'cancelled' ? 409 : 500, current.status.message)
      }
      void launch(current, trim)
      return send(202, current.status)
    }

    if (req.method !== 'GET') return send(405, 'Unsupported method')
    if (url === '/') {
      const status = job && { ...job }
      const current = active
      const entries = await readdir(folder, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      const clips = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !validId.test(entry.name) || current?.status.id === entry.name)
          continue
        const preview = await completedPreview(join(folder, entry.name))
        if (preview) clips.push({ id: entry.name, mtime: preview.mtime })
      }
      const progress =
        status?.state === 'running' && current?.status.id === status.id && current.created && !status.cancelRequested
          ? await workerProgress(current.stage)
          : ''
      return send(200, {
        clips: clips.sort((a, b) => b.mtime - a.mtime).map((c) => c.id),
        job: status && {
          ...status,
          progress: status.message || (status.state === 'running'
            ? status.cancelRequested ? 'Cancelling analysis…' : progress
            : ''),
        },
      })
    }
    const match = url.match(/^\/([a-zA-Z0-9_-]+)\/(motion\.json|\d+\.jpg)$/)
    if (match && active?.status.id !== match[1]) {
      const dir = join(folder, match[1])
      const preview = await completedPreview(dir)
      if (preview) {
        const path = join(dir, match[2])
        const motion = match[2] === 'motion.json'
        if (motion || (preview.previews.has(match[2]) && (await fileInfo(path))?.isFile())) {
          const data = await readFile(path).catch(() => null)
          if (data && !res.destroyed && !res.writableEnded) {
            if (!motion) res.setHeader('Content-Type', 'image/jpeg')
            return res.end(data)
          }
        }
      }
    }
    send(404, 'Recording not found')
  }

  return {
    name: 'local-analysis',
    configureServer(server) {
      server.httpServer?.once('close', () => {
        if (active && !active.publishing) cancel(active)
      })
      server.middlewares.use('/analysis', (req, res) => {
        handle(req, res).catch((error) => {
          console.error(error)
          if (res.destroyed || res.writableEnded) return
          if (!res.headersSent) res.statusCode = 500
          res.end(JSON.stringify('Could not process the video locally.'))
        })
      })
    },
  }
}
