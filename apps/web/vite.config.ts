import { localAnalysis } from './localAnalysis.mjs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

// Serve only the generated preview files during local development.
// Vite production builds never copy the athlete's files.
function localClips(): Plugin {
  const folder = fileURLToPath(new URL('../../data/viewer/', import.meta.url))
  return {
    name: 'local-snatch-clips',
    configureServer(server) {
      server.middlewares.use('/local-clips', async (req, res) => {
        const path = req.url ?? ''
        res.setHeader('Cache-Control', 'private, no-store')
        res.setHeader('Content-Type', 'application/json')
        try {
          if (path === '/') {
            const dirs = await readdir(folder, { withFileTypes: true })
            const clips = []
            for (const d of dirs) {
              if (!d.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(d.name)) continue
              if ((await readdir(join(folder, d.name))).includes('motion.json')) clips.push(d.name)
            }
            res.end(JSON.stringify(clips.sort()))
            return
          }
          const match = path.match(/^\/([a-zA-Z0-9_-]+)\/(motion\.json|\d+\.jpg)$/)
          if (match) {
            const data = await readFile(join(folder, match[1], match[2]))
            if (path.endsWith('.jpg')) res.setHeader('Content-Type', 'image/jpeg')
            res.end(data)
            return
          }
        } catch (error) {
          if (path === '/' && (error as NodeJS.ErrnoException).code === 'ENOENT') {
            res.end('[]')
            return
          }
        }
        res.statusCode = 404
        res.end()
      })
    },
  }
}
const runner = process.env.LIFTLAB_ANALYZER
const folder = process.env.LIFTLAB_RUNS
const enabled = Boolean(runner && folder)
export default defineConfig(({ command }) => ({
  define: { 'import.meta.env.LOCAL_ANALYSIS': JSON.stringify(enabled && command === 'serve') },
  plugins: [
    react(),
    localClips(),
    runner && folder && command === 'serve' && localAnalysis({ runner, folder }),
  ],
}))
