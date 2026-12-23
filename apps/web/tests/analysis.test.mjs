import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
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
echo '{"frames":[{},{}]}' > "$2/motion.json"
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
