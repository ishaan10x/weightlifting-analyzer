import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { localAnalysis } from '../localAnalysis.mjs'

test(
  'local analysis accepts a single same-origin job and only publishes completed previews',
  { skip: process.platform === 'win32', timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'liftlab-test-'))
    const runner = join(dir, 'worker')
    const folder = join(dir, 'results')
    const server = createServer()
    t.after(async () => {
      server.closeAllConnections()
      server.close()
      await rm(dir, { recursive: true, force: true })
    })
    await writeFile(
      runner,
      `#!/bin/sh
set -e
if [ "$(cat "$1")" = "bad" ]; then
 echo "Invalid clip" > "$2/progress.txt"
 exit 1
fi
if [ "$(cat "$1")" = "trim" ]; then
 test "$4" = '1.75'
 test "$5" = '5.25'
else
 test "$#" -eq 3
fi
echo "Tracking" > "$2/progress.txt"
sleep 0.25
echo 'preview' > "$2/0.jpg"
echo '{"frames":[{"index":0},{"index":1}]}' > "$2/motion.json"
`,
      { mode: 0o700 },
    )
    localAnalysis({ folder, runner }).configureServer({
      httpServer: server,
      middlewares: {
        use(prefix, handler) {
          assert.equal(prefix, '/analysis')
          server.on('request', handler)
        },
      },
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const post = (body, origin = url, extra = {}) =>
      fetch(url, {
        method: 'POST',
        headers: { ...extra, origin, 'Content-Type': 'application/octet-stream' },
        body,
      })
    const status = async () => (await fetch(url)).json()
    async function finish() {
      for (let i = 0; i < 100; i++) {
        const info = await status()
        if (info.job?.state !== 'running') return info
        await delay(25)
      }
      assert.fail('worker timed out')
    }
    assert.deepEqual((await status()).clips, [])
    assert.equal((await post('clip', 'https://other.example')).status, 403)
    assert.equal((await post('')).status, 413)
    for (const [a, b] of [
      ['1', '1.1'],
      ['-1', '5'],
      ['0', '21'],
      ['2', '1'],
      ['1', 'NaN'],
      ['', '2'],
    ]) {
      assert.equal((await post('trim', url, { 'X-Clip-Start': a, 'X-Clip-End': b })).status, 400)
    }
    assert.equal((await post('trim', url, { 'X-Clip-Start': '1' })).status, 400)
    const upload = await post('clip')
    assert.equal(upload.status, 202)
    const { id } = await upload.json()
    assert.equal((await post('second')).status, 409)
    assert.equal((await fetch(url + '/' + id + '/source.video')).status, 404)
    assert.deepEqual((await status()).clips, [])
    assert.deepEqual((await finish()).clips, [id])
    assert.equal(await (await fetch(url + '/' + id + '/0.jpg')).text(), 'preview\n')
    assert.equal((await fetch(url + '/' + id + '/progress.txt')).status, 404)
    assert.ok(!(await readdir(join(folder, id))).includes('source.video'))
    assert.equal((await post('bad')).status, 202)
    const fail = await finish()
    assert.equal(fail.job.state, 'error')
    assert.match(fail.job.progress, /Invalid clip/)
    assert.deepEqual(fail.clips, [id])
    assert.deepEqual(await readdir(folder), [id])
    const trimmed = await post('trim', url, { 'X-Clip-Start': '1.75', 'X-Clip-End': '5.25' })
    assert.equal(trimmed.status, 202)
    assert.equal((await finish()).job.state, 'ready')
  },
)

test(
  'cancels only the owned active job, waits for shutdown and does not publish partial outputs',
  { skip: process.platform === 'win32', timeout: 15000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'liftlab-cancel-'))
    const runner = join(dir, 'worker')
    const folder = join(dir, 'results')
    const server = createServer()
    const term = join(dir, 'signal.txt')
    const release = join(dir, 'release.txt')
    t.after(async () => {
      server.closeAllConnections()
      server.close()
      await rm(dir, { recursive: true, force: true })
    })
    await writeFile(
      runner,
      '#!' + process.execPath + '\n' +
      'const { existsSync, readFileSync, writeFileSync } = require("node:fs")\n' +
      'const { join } = require("node:path")\n' +
      'const [input, dest] = process.argv.slice(2)\n' +
      'const body = readFileSync(input, "utf8")\n' +
      'process.on("SIGTERM", () => {\n' +
      '  writeFileSync(join(__dirname, "signal.txt"), body)\n' +
      '  if (body === "slow") setInterval(() => {\n' +
      '    if (existsSync(join(__dirname, "release.txt"))) {\n' +
      '      writeFileSync(join(__dirname, "graceful.txt"), "exited")\n' +
      '      process.exit(0)\n' +
      '    }\n' +
      '  }, 25)\n' +
      '  else if (body !== "ignore") setTimeout(() => process.exit(0), 350)\n' +
      '})\n' +
      'writeFileSync(join(dest, "motion.json"), JSON.stringify({frames:[{index:0},{index:1}]}))\n' +
      'writeFileSync(join(dest, "0.jpg"), "preview")\n' +
      'writeFileSync(join(dest, "1.jpg"), "preview")\n' +
      'writeFileSync(join(dest, "999.jpg"), "private")\n' +
      'writeFileSync(join(dest, "progress.txt"), "Holding")\n' +
      'if (body === "quick") setTimeout(() => process.exit(0), 100)\n' +
      'else setInterval(() => {}, 1000)\n',
      { mode: 0o700 },
    )
    // This private staging directory survived a previous server process.
    // It and an older unpublished directory must remain inaccessible and intact.
    const orphan = join(folder, '.analysis-orphan')
    const incomplete = join(folder, 'incomplete')
    await mkdir(orphan, { recursive: true })
    await mkdir(incomplete)
    for (const path of [orphan, incomplete]) {
      await writeFile(join(path, 'motion.json'), '{"frames":[{"index":0},{"index":1}]}')
      await writeFile(join(path, '0.jpg'), 'private')
      await writeFile(join(path, 'private.txt'), 'private')
    }
    await writeFile(join(incomplete, 'source.video'), 'private')
    // Even an otherwise valid final directory must not serve a symlinked image.
    const legacy = join(folder, 'legacy')
    await mkdir(legacy)
    await writeFile(join(legacy, 'motion.json'), '{"frames":[{"index":0},{"index":1}]}')
    await writeFile(join(legacy, '0.jpg'), 'legacy preview')
    await symlink(join(incomplete, 'source.video'), join(legacy, '1.jpg'))

    localAnalysis({ folder, runner }).configureServer({
      httpServer: server,
      middlewares: {
        use(prefix, handler) {
          assert.equal(prefix, '/analysis')
          server.on('request', handler)
        },
      },
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port
    const post = (body) => fetch(url, {
      method: 'POST',
      headers: { origin: url, 'Content-Type': 'application/octet-stream' },
      body,
    })
    const cancel = (id, origin = url) => fetch(url + '/' + id + '/cancel', {
      method: 'POST',
      headers: origin ? { origin } : {},
    })
    const status = async () => (await fetch(url)).json()
    async function waitFor(predicate) {
      for (let i = 0; i < 200; i++) {
        const info = await status()
        if (predicate(info)) return info
        await delay(25)
      }
      assert.fail('status timed out')
    }
    assert.deepEqual((await status()).clips, ['legacy'])
    const oversized = await new Promise((resolve, reject) => {
      const req = request(url, {
        method: 'POST',
        agent: false,
        headers: {
          origin: url,
          'Content-Type': 'application/octet-stream',
          'Content-Length': 150 * 1024 ** 2 + 1,
        },
      }, (res) => { resolve(res.statusCode); res.resume() })
      req.on('error', reject)
      req.end()
    })
    assert.equal(oversized, 413)
    for (const path of ['/.analysis-orphan/0.jpg', '/incomplete/0.jpg', '/incomplete/motion.json', '/legacy/1.jpg']) {
      assert.equal((await fetch(url + path)).status, 404)
    }
    assert.equal(await (await fetch(url + '/legacy/0.jpg')).text(), 'legacy preview')

    const begin = Date.now()
    const upload = await post('slow')
    assert.equal(upload.status, 202)
    const { id, startedAt } = await upload.json()
    assert.ok(Number.isSafeInteger(startedAt) && startedAt >= begin && startedAt <= Date.now())
    await waitFor((info) => info.job?.progress === 'Holding')
    assert.equal((await fetch(url + '/' + id + '/motion.json')).status, 404)
    assert.equal((await fetch(url + '/' + id + '/0.jpg')).status, 404)
    assert.equal((await fetch(url + '/.analysis-' + id + '/motion.json')).status, 404)
    assert.equal((await fetch(url + '/.analysis-' + id + '/0.jpg')).status, 404)
    assert.deepEqual((await status()).clips, ['legacy'])
    assert.equal((await cancel('legacy')).status, 404)
    assert.equal((await cancel('stale-id')).status, 404)
    assert.equal((await cancel(id, 'https://other.invalid')).status, 403)
    assert.equal((await cancel(id, null)).status, 403)
    assert.equal((await status()).job.cancelRequested, undefined)

    const cancelled = await cancel(id)
    assert.equal(cancelled.status, 202)
    assert.equal((await cancelled.json()).cancelRequested, true)
    const waiting = await status()
    assert.equal(waiting.job.state, 'running')
    assert.match(waiting.job.progress, /Cancelling/)
    assert.equal((await cancel(id)).status, 202)
    assert.equal((await post('quick')).status, 409)
    await writeFile(release, 'release')
    const done = await waitFor((info) => info.job?.state === 'cancelled')
    assert.equal(done.job.startedAt, startedAt)
    assert.equal(done.job.progress, 'Analysis cancelled.')
    assert.deepEqual(done.clips, ['legacy'])
    assert.equal(await readFile(term, 'utf8'), 'slow')
    assert.equal(await readFile(join(dir, 'graceful.txt'), 'utf8'), 'exited')
    assert.equal((await cancel(id)).status, 404)
    assert.equal((await fetch(url + '/' + id + '/0.jpg')).status, 404)
    assert.deepEqual((await readdir(folder)).sort(), ['.analysis-orphan', 'incomplete', 'legacy'])

    // An uncooperative owned process is escalated only after the grace period.
    const stubborn = await post('ignore')
    const { id: stubbornId } = await stubborn.json()
    await waitFor((info) => info.job?.id === stubbornId && info.job.progress === 'Holding')
    const startCancel = Date.now()
    assert.equal((await cancel(stubbornId)).status, 202)
    assert.equal((await post('quick')).status, 409)
    await waitFor((info) => info.job?.id === stubbornId && info.job.state === 'cancelled')
    assert.ok(Date.now() - startCancel >= 1800)
    assert.equal(await readFile(term, 'utf8'), 'ignore')
    assert.deepEqual((await readdir(folder)).sort(), ['.analysis-orphan', 'incomplete', 'legacy'])

    const next = await post('quick')
    assert.equal(next.status, 202)
    const { id: nextId } = await next.json()
    const ready = await waitFor((info) => info.job?.id === nextId && info.job.state === 'ready')
    assert.deepEqual(ready.clips, [nextId, 'legacy'])
    assert.equal((await cancel(nextId)).status, 404)
    assert.equal(await (await fetch(url + '/' + nextId + '/0.jpg')).text(), 'preview')
    assert.equal((await fetch(url + '/' + nextId + '/999.jpg')).status, 404)
    assert.equal((await fetch(url + '/' + nextId + '/source.video')).status, 404)
    assert.equal(await readFile(join(orphan, 'private.txt'), 'utf8'), 'private')
    assert.equal(await readFile(join(incomplete, 'source.video'), 'utf8'), 'private')

    // A socket which disappears midway through its declared upload cannot
    // leave the server busy or publish its staging directory.
    const partial = request(url, {
      method: 'POST',
      agent: false,
      headers: { origin: url, 'Content-Type': 'application/octet-stream', 'Content-Length': 100 },
    })
    partial.on('error', () => {})
    partial.write('partial')
    await waitFor((info) => info.job?.state === 'running' && info.job.id !== nextId)
    partial.destroy()
    await waitFor((info) => info.job?.state === 'cancelled')
    assert.deepEqual((await readdir(folder)).sort(), ['.analysis-orphan', 'incomplete', 'legacy', nextId].sort())
    const final = await post('quick')
    assert.equal(final.status, 202)
    const { id: finalId } = await final.json()
    await waitFor((info) => info.job?.id === finalId && info.job.state === 'ready')

    // Cancel while the upload socket is still open, before a child exists.
    const uploading = request(url, {
      method: 'POST',
      agent: false,
      headers: { origin: url, 'Content-Type': 'application/octet-stream', 'Content-Length': 100 },
    })
    uploading.on('error', () => {})
    uploading.write('partial')
    const inFlight = await waitFor((info) => info.job?.state === 'running' && info.job.id !== finalId)
    assert.equal((await cancel(inFlight.job.id)).status, 202)
    await waitFor((info) => info.job?.id === inFlight.job.id && info.job.state === 'cancelled')
    uploading.destroy()
    assert.ok(!(await readdir(folder)).includes('.analysis-' + inFlight.job.id))

    // Closing the development server requests the same graceful cancellation.
    const shutdown = await post('shutdown')
    const { id: shutdownId } = await shutdown.json()
    await waitFor((info) => info.job?.id === shutdownId && info.job.progress === 'Holding')
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    for (let i = 0; i < 100 && (await readdir(folder)).includes('.analysis-' + shutdownId); i++)
      await delay(25)
    assert.equal(await readFile(term, 'utf8'), 'shutdown')
    assert.ok(!(await readdir(folder)).includes('.analysis-' + shutdownId))
    assert.ok(!(await readdir(folder)).includes(shutdownId))
  },
)
