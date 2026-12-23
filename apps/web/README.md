# Liftlab • Olympic snatch viewer

The desktop viewer compares local snatch footage with a 3D pose estimate. It also includes a hand-authored four-second example for testing controls. Both are visualization prototypes.

## Run in WSL

Use Node 24 and npm. From the repository root, run

```sh
cd apps/web
nvm use 24
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite in a WebGL 2 browser. Run `npm test` to check the motion and `npm run build` for type checking and a production build.

## Load recordings

From the repository root, use the Python environment with the dependencies in requirements.txt. Run `venv/bin/python scripts/export_motion.py` to export all MP4 files from data/input, or pass a single filename such as `data/input/lift3.mp4`. Refresh the dev page afterwards. The exporter uses first-rep boundaries from existing V1 metadata when available. Otherwise it processes the full clip. Use short clips as the browser preloads the selected recording.

The generated images and JSON stay in the ignored data/viewer directory. Run Vite on loopback only. Anyone with access to the dev server can read the exported previews. Production builds contain only the synthetic example.

Select a clip from the header. The app initially chooses the clip with the fewest missing poses. Press Home then Space to play from the start. The arrow keys step through source frames, including gaps. The elapsed time starts at the first exported frame. Choose left or right in Display to inspect that side.

Amber marks below the filmstrip indicate missing poses. The exporter interpolates between surrounding detections and holds the nearest pose at the edges. An ≈ beside an angle flags missing data or a landmark visibility score below 0.5. Visibility is not an accuracy measurement.

### How the estimate works

MediaPipe supplies hip-relative landmarks. The exporter smooths positions, estimates facing from median shoulder direction, normalizes paired bone lengths to their clip medians and anchors the model at the ankles. It uses source timestamps where available and otherwise assumes constant FPS. The head and foot meshes are illustrative. The model cannot reliably recover jumps, exact depth, foot contact or hidden joint positions. A plate can hide a wrist and make a locked elbow look bent. Do not use these estimates for coaching decisions without validation.

## Explore the sample

The sample opens paused at the bottom of the catch. Click Setup and press Space to play from the beginning. Drag the timeline ruler to scrub, or click a phase to jump to its first frame. Left and right arrows step at 60 frames per second. Drag the scene to orbit, right-drag to pan, scroll to zoom and press R to reset.

Select a joint to see its angle guide. The graphs cover the whole clip on a 0–180° scale. Values are 3D interior angles from the positive-X side of the symmetric model. Hip uses shoulder–hip–knee, knee uses hip–knee–ankle, ankle uses knee–ankle–toe and elbow uses shoulder–elbow–grip. The bar path traces the positive-X end of the shaft. Skeleton mode is a simplified joint rig.

## Architecture

- `src/motion.ts` samples a pose in metres at a time in seconds. Y points up and Z points forward. Keyframes drive the pelvis, trunk, feet and grip. Two-link inverse kinematics solve knees and elbows.
- `src/Model.tsx` builds the articulated figure, joint guide and equipment from the pose.
- `src/Scene.tsx` owns the camera, scene lighting, floor and bar path.
- `src/recording.ts` maps exported coordinates to the viewer and looks up the closest timestamp for both source image and pose.
- `src/main.tsx` binds the player, presets and charts to one clock.

## Next milestones

1. Compare joint reprojection against visible source landmarks and evaluate against a held-out camera angle.
2. Track the real bar and use grip constraints to improve hand and elbow estimates.
3. Evaluate reference lifts retargeted to the athlete. Add anatomical models once the underlying motion is reliable.
