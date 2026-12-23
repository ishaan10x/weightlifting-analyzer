# Browser smoke test

Requires Node 24+, a running local Vite development server with analysis enabled, and optional Playwright. The test intercepts clip and analysis endpoints and supplies synthetic motion and images in memory. No worker or private clips are needed.

From `apps/web`, install Playwright outside the project and run its Chromium installer.

```sh
npm install --prefix /tmp/liftlab-qa playwright@1.63.0
/tmp/liftlab-qa/node_modules/.bin/playwright install chromium
```

Start a separate development server with analysis UI enabled. The placeholder paths are never executed by this test.

```sh
LIFTLAB_ANALYZER=unused LIFTLAB_RUNS=unused npm run dev -- --host 127.0.0.1 --port 5174
```

In another terminal run

```sh
NODE_PATH=/tmp/liftlab-qa/node_modules node qa/smoke.mjs
```

Set `LIFTLAB_QA_URL` to use another loopback address. The test covers repetition selection, profile saving, overlays, expanded source stepping, upload cancellation, job cancellation and narrow layout.
