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

## Analyze a local video

The development server can run a separate local executable. Supply absolute paths to an installed worker and a private output directory outside the repository. From `apps/web`, run

```sh
LIFTLAB_ANALYZER=/absolute/path/to/worker LIFTLAB_RUNS=/absolute/private/output npm run dev -- --host 127.0.0.1 --port 5174
```

Select **Analyze video** and choose a short MP4, MOV or M4V up to 150 MB. The research worker accepts roughly 0.5–20 seconds, samples at 30 fps and assumes one visible athlete and a stationary camera. Keep the whole athlete in view. No filming angle is required. Leave the server running during processing. It handles one job at a time and opens each successful reconstruction automatically. Reloading the page reconnects to a running job.

Completed clips stay in the private output directory, including identifiable JPEG previews and joint data. The server removes its video copy when the worker finishes. Interrupted processes can leave temporary data. Keep this server on loopback. The viewer defaults to the latest completed analysis. Open `/?clip=lift3` to select an existing analysis by directory name. On clips marked **Compare**, switch models without changing the source frame or camera.

The worker receives three arguments in order, the temporary video path, an existing output directory and a display title. It can overwrite `progress.txt` with a short status or failure message. Exit successfully after writing numbered `<index>.jpg` previews and publishing `motion.json` atomically. See `src/recording.ts` for the version 1 format. The optional `comparison` track must share the primary frame indices and timestamps. Positions are in metres with Y up and Z forward. Limbs are right then left. Visibility scores alternate right and left for hip, knee, ankle, toe, shoulder, elbow and wrist. A null score array indicates a missing detection. An ≈ flags limited evidence, including unobserved toes in the current research worker.

Model software and weights are installed separately. The research setup uses GVHMR and SMPL-X for noncommercial evaluation. SMPL-X Body courtesy of Max Planck Institute for Intelligent Systems. See Pavlakos et al., [Expressive Body Capture, CVPR 2019](https://smpl-x.is.tue.mpg.de/). The production build omits the analysis service and local recordings.

## Inspect a reconstruction

Switch **Raw** and **Fitted** on a paused frame to compare the original joint positions with the adjusted skeleton. Both views use the same playback clock and plate observations. Raw preserves the upstream model's positions, including any preprocessing it applied. Fitted is selected initially for clips with plate observations or saved measurements.

Open **2D scores** to inspect both sides. Step frames with the left and right arrows. For GVHMR these values come from ViTPose heatmap peaks. For MediaPipe they are landmark visibility estimates. A dash indicates missing evidence, including GVHMR toes. Amber joint markers indicate a score below 0.50 or missing input. These values cannot establish occlusion, depth or 3D accuracy.

An amber arm and an **arm inferred** label mark an additional fitted grip adjustment. When the two arms have substantially different evidence over five nearby frames, the tracked shaft and better-supported arm can guide the weaker wrist. The solver checks reach and contact, allows some lateral movement for an unmeasured grip and preserves arm segment lengths. It can skip the adjustment on releases, impossible grips or poor evidence. This estimate makes no claim about ideal technique. The original scores stay unchanged.

Use **Body & grip** to enter centimetres between joint centres. Leave fields blank to estimate dimensions from median segment lengths. The height estimate assumes ankle-to-shoulder length is about 81% of stature. Height sets an overall scale and explicit segment lengths override it. The viewer stores these measurements per clip in this browser. **Reset to estimates** clears them. No scan is required.

**Barbell** shows the estimated shaft and a marker in the original video. **Bar path** traces the visible plate in the image and the positive-X shaft end in 3D. The worker estimates one fixed camera from visible body joints and looks for circular edges near projected wrist positions. It assumes a 450 mm plate diameter, a near plate about 0.8 m from the centre and a horizontal shaft along the athlete's left–right axis. The model cannot determine bar tilt, actual load or exact depth. The plate graphics are illustrative. Short gaps of up to three frames are interpolated and marked in amber. Longer gaps hide the bar. Edge-on, distant or obscured plates can leave a clip with only a body reconstruction.

The fitted arms rotate toward the estimated grip while preserving segment lengths. The solver limits changes to elbow extension. Wrist and shaft separation is possible when observations disagree, during a release or when an estimated grip is unreachable. Use a manual grip only on a continuous two-handed clip. Agreement with the bar is a consistency check. Accurate elbow angles need independent validation.

The optional frame field `plate` contains a two-number `pixel` in preview coordinates, a three-number `center` in viewer metres, a detection `score` from 0 to 1 and an optional boolean `interpolated`. Workers can call `scripts/track_plate.py` with the export directory, frames, source-pixel joint observations and image size. From the repository root run `python -m unittest discover -s tests` with NumPy and OpenCV installed to test tracking and camera geometry.

## Compare a recording with the sample snatch

Enable **Reference** in Joint angles, or open `/?clip=lift3&reference=1` when the local analysis exists. The cyan stick figure and dashed curves follow an authored example. The cyan numbers are sample angles. Signed differences subtract the displayed sample angle from the displayed lifter angle. Low image evidence and inferred elbows suppress the signed difference. Treat all positions and timing as estimates. The example has no validated coaching targets.

The comparison scales each segment to the selected reconstruction and places the horizontal midpoint of the ankles under the lifter. The reference keeps the sample's segment directions, symmetry and foot rise. Its wrist line illustrates the sample grip. The overlay is computed separately from the recording and never drives a pose correction.

Use the six markers above the filmstrip to jump between phases. Timing comes from hip height, overhead bar or wrist position and leg extension in the primary recording. Both estimation models use the same markers. These heuristics assume one snatch. Missing markers are disabled. **Auto timing** opens an editor. Step to a matching frame, choose **Set here**, then **Save timing**. Clear absent events. Custom timing is stored per recording in this browser. **Reset to auto** restores the detected markers.

The viewer interpolates sample time between markers and uses elapsed time outside them. A partial catch can stay at the bottom. A completed lift holds until the bar lowers. With no usable markers, the overlay remains hidden until a marker is set.

## Load MediaPipe recordings

From the repository root, use the Python environment with the dependencies in requirements.txt. Run `venv/bin/python scripts/export_motion.py` to export all MP4 files from data/input, or pass a single filename such as `data/input/lift3.mp4`. Refresh the dev page afterwards. The exporter uses first-rep boundaries from existing V1 metadata when available. Otherwise it processes the full clip. Use short clips as the browser preloads the selected recording.

The generated images and JSON stay in the ignored data/viewer directory. Run Vite on loopback only. Anyone with access to the dev server can read the exported previews. Production builds contain only the synthetic example.

Select a clip from the header. Without local analyses the app initially chooses the clip with the fewest missing poses. Press Home then Space to play from the start. The arrow keys step through source frames, including gaps. The elapsed time starts at the first exported frame. Choose left or right in Display to inspect that side.

Amber marks below the filmstrip indicate missing poses. The exporter interpolates between surrounding detections and holds the nearest pose at the edges. An ≈ beside an angle flags missing data or a landmark visibility score below 0.5. Visibility is not an accuracy measurement.

### How the MediaPipe estimate works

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
2. Extend the plate tracker to edge-on views and validate the grip fit during turnover and release.
3. Validate timing and reference comparisons against annotated snatches. Add anatomical models once the underlying motion is reliable.
