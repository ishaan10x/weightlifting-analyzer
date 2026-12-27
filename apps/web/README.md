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

Select **Analyze video** and choose an MP4, MOV or M4V up to 150 MB. Preview it, set the start and end, then select **Start analysis**. If the browser cannot decode the video, only the full file can be sent to the local worker. The research worker accepts roughly 0.5–20 seconds, samples at 30 fps and assumes one visible athlete and a stationary camera. Keep the whole athlete in view. No filming angle is required. Leave the server running during processing. It handles one job at a time and opens each successful reconstruction automatically. Reloading the page reconnects to a running job. **Stop** then **Confirm stop** cancels the active job. The server publishes the clip only after successful completion.

Completed clips stay in the private output directory, including identifiable JPEG previews and joint data. The server removes its video copy when the worker finishes. Interrupted processes can leave temporary data. Keep this server on loopback. The viewer defaults to the latest completed analysis. Open `/?clip=lift3` to select an existing analysis by directory name. On clips marked **Compare**, switch models without changing the source frame or camera.

The worker receives the temporary video path, an existing private staging directory and a display title. For a trimmed selection, two additional arguments give start and end times in seconds. Use presentation timestamps for variable frame rates and honor phone rotation before detection. It can overwrite `progress.txt` with a short status or failure message. Exit successfully after writing numbered `<index>.jpg` previews and publishing `motion.json` atomically. See `src/recording.ts` for the version 1 format. The optional `comparison` track must share the primary frame indices and timestamps. Positions are in metres with Y up and Z forward. Limbs are right then left. Visibility scores alternate right and left for hip, knee, ankle, toe, shoulder, elbow and wrist. A null score array indicates a missing detection. An ≈ flags limited evidence, including unobserved toes in the current research worker.

Model software and weights are installed separately. The research setup uses GVHMR and SMPL-X for noncommercial evaluation. SMPL-X Body courtesy of Max Planck Institute for Intelligent Systems. See Pavlakos et al., [Expressive Body Capture, CVPR 2019](https://smpl-x.is.tue.mpg.de/). The production build omits the analysis service and local recordings.

## Inspect a reconstruction

Try a fixed tripod around hip height, roughly 30–45° off the lifter's front. Keep the platform level, with both plates, feet and overhead clearance visible throughout. Avoid zooming or moving the camera. Other camera angles remain supported. The oblique view was a useful starting point in [a small comparison](VALIDATION.md), and the best view will depend on visibility.

Switch views on a paused frame to compare the same instant.

- **Raw** preserves the original reconstruction.
- **Fitted** applies the previous proportional and grip corrections. Enable **Refine from video** under **2D scores** for the earlier image-based fit.
- **Unified** uses the full sequence to estimate the stationary camera, skeleton, foot support and bar path together. This view opens by default when available. Faint limbs and muted angle values have weak evidence. The solver can reassign swapped side labels on a non-turning snatch. Inspect the original labels in Raw. Body profile overrides are applied after reconstruction.

Turn on **Floor grid** by the zoom buttons. The half-metre cells stay fixed as the athlete moves. When camera calibration is available, the grid also appears on the source video. Expand the video and select two points on the platform to estimate their separation. A third point restarts the ruler. Use it only on the level floor. The grid extends mathematically beyond the visible platform. It cannot measure the height or depth of a hand or a raised bar. Scale comes from estimated body dimensions, so verify distances against a known mark before relying on them.

Select **2D joints** on the source preview to see the detector output. Expand the video to inspect it while stepping frames. **2D scores** shows both sides. A hollow circle marks a joint likely hidden by a body segment or a plate. This estimate uses the fitted camera geometry. It can miss occlusions. When the camera fit is unreliable the check can abstain. The viewer preserves detector scores, discounts masked observations when choosing an arm to guide the grip, and suppresses affected reference differences.

**Refine from video** applies a second, experimental fit based on nearby 2D observations and a fixed camera. This option is available on recordings with a complete image fit. Keep it off to inspect the original fitted track. See [camera and joint tests](VALIDATION.md) for accuracy tradeoffs.

**Download rep CSV** in the scores panel exports the current raw, fitted or image-refined track, with angles in degrees, bar and wrist distances in metres, image coordinates in preview pixels, original scores, occlusion flags and comparison limits. A blank occlusion flag means the check was unavailable. A zero means no obstruction was identified. The wrist gap measures distance perpendicular to the shaft. **Grip uncertain** means that the gap exceeds 13 cm or the hand falls outside the illustrated grip span. This can occur on a dropped bar, a mistracked plate or an inaccurate arm. The affected elbow comparison is withheld.

Step frames with the left and right arrows. For GVHMR the detector scores come from ViTPose heatmap peaks. For MediaPipe they are landmark visibility estimates. A dash indicates missing evidence, including GVHMR toes. Amber joint markers indicate a score below 0.50 or missing input. These values cannot establish occlusion, depth or 3D accuracy.

An amber arm and an **arm inferred** label mark an additional fitted grip adjustment. When the two arms have substantially different evidence over five nearby frames, the tracked shaft and better-supported arm can guide the weaker wrist. The solver checks reach and contact, allows some lateral movement for an unmeasured grip and preserves arm segment lengths. It can skip the adjustment on releases, impossible grips or poor evidence. This estimate makes no claim about ideal technique. The original scores stay unchanged.

Use **Body & grip** to enter centimetres between joint centres. Blank fields show estimates from the selected reconstruction. Unified starts from median segment lengths and allows each length to change by up to 10% while fitting the whole take. Paired limbs share lengths. A scale constraint discourages changes to the combined leg and torso length. These dimensions are estimates, especially in a single view. The height estimate assumes ankle-to-shoulder length is about 81% of stature. Height sets an overall scale and explicit segment lengths override it. The viewer stores these measurements per clip in this browser. **Reset to estimates** clears them. Save a named profile to reuse these dimensions. Loading a profile populates the fields. Choose **Apply fit** to apply it to the current clip. No scan is required.

**Barbell** shows the estimated shaft and a marker in the original video. **Bar path** traces the visible plate in the image and the positive-X shaft end in 3D. The worker estimates one fixed camera from visible body joints and checks for circles, projected plate rims and plate pairs near projected wrist positions. It assumes a 450 mm plate diameter, a near plate about 0.8 m from the centre and a horizontal shaft along the athlete's left–right axis. The model cannot determine bar tilt, actual load or exact depth. The plate graphics are illustrative. Short gaps of up to three frames are interpolated and marked in amber. For gaps of 4–17 frames bounded by two measured pairs and lasting at most 0.61 seconds between anchors, the worker checks each image against plate patches from both ends. It accepts a match only when both ends agree with the paired geometry. This is marked **Reacquired**. Remaining gaps hide the bar. Edge-on, distant or obscured plates can leave a clip with only a body reconstruction.

Unified gives the original knee and elbow bend more weight when the camera sees the bend plane edge-on. During a brief interpolated plate gap, it can retain a weaker contact constraint if the hand was supported on both sides of the gap and a visible hand still tracks the bar. Visible separation cancels that constraint for the affected hand.

In Fitted mode the arms rotate toward the estimated grip while preserving segment lengths. The solver limits changes to elbow extension. Wrist and shaft separation is possible when observations disagree, during a release or when an estimated grip is unreachable. Use a manual grip only on a continuous two-handed clip. Agreement with the bar is a consistency check. Accurate elbow angles need independent validation.

The optional frame field `plate` contains a two-number `pixel` in preview coordinates, a three-number `center` in viewer metres, a detection `score` from 0 to 1 and an optional boolean `interpolated`. Workers can call `scripts/track_plate.py` with the export directory, frames, source-pixel joint observations and image size. From the repository root run `python -m unittest discover -s tests` with NumPy, SciPy and OpenCV installed to test tracking and camera geometry.

Additional optional frame fields use the following conventions.

- `observations` has 12 normalized image coordinate pairs, right then left for hip, knee, ankle, shoulder, elbow and wrist. Toes are omitted.
- `occluded` has 14 boolean flags in the same order as visibility, including toe placeholders. Omit this field when geometry is unavailable. See `scripts/occlusion.py`.
- `imageFit` holds two limbs with the same shape and coordinate system as `limbs`. Supply it on every frame or none. See `scripts/pose_fit.py`.
- `plate.secondaryPixel` is an optional second plate in preview pixels. `plate.source` identifies a circle, rim or pair with `plate-circle`, `plate-rim` or `plate-pair`. Reacquired pairs use `plate-template`.

### Include Unified in an external worker

After creating the raw frames, occlusion flags and any plate observations, use the same pixel-space observation array as the plate tracker. The optional solver requires CPU PyTorch, NumPy, SciPy and OpenCV. The web app does not import these packages or any body models.

```python
from scripts.unified_fit import optimize_sequence

result = optimize_sequence(frames, observations, (width, height), preview_width)
if result is not None:
    for frame, extra in zip(frames, result['frames']):
        frame.update(extra)
    motion['floorProjection'] = result['floorProjection']
```

Use monotone timestamps in seconds, a consistent world frame in metres, Y up, the floor at Y = 0, and the shaft roughly parallel to world X. The fixed camera uses a pinhole model with image-centred principal point. Set `stationary_lift=False` to disable label reassignment for turning motions. Missing plate data leaves the bar hidden. If there is too little evidence for a camera fit, omit the solved track.

Each frame carries `unifiedFit`, plus `unifiedBar` when there is a plate. Optional `unifiedSwaps` has six booleans in observation pair order. `unifiedOccluded` overrides the raw mask after relabeling. The recording's 3×3 `floorProjection` multiplies column vector [X, Z, 1]. Divide the first two outputs by the third to obtain normalized source coordinates.

## Compare repetitions and recordings

When multiple snatches are detected, choose one rep or play the full set. Select an individual rep to edit timing, compare it or export it. Enable **Reference** and use the comparison picker above the filmstrip to choose another recorded lift or another rep. The viewer aligns shared phases and scales the reference to the current lifter's limb lengths. Limited evidence on either athlete suppresses the signed angle difference. A missing shared phase can hide the overlay. Check timing on both lifts before interpreting a difference.

### Use the sample snatch

Enable **Reference** in Joint angles, or open `/?clip=lift3&reference=1` when the local analysis exists. The cyan stick figure and dashed curves follow an authored example. The cyan numbers are sample angles. Signed differences subtract the displayed sample angle from the displayed lifter angle. Low image evidence and inferred elbows suppress the signed difference. Treat all positions and timing as estimates. The example has no validated coaching targets.

The comparison scales each segment to the selected reconstruction and places the horizontal midpoint of the ankles under the lifter. The reference keeps the sample's segment directions, symmetry and foot rise. Its wrist line illustrates the sample grip. The overlay is computed separately from the recording and never drives a pose correction.

Use the six markers above the filmstrip to jump between phases. Timing comes from hip height, overhead bar or wrist position and leg extension in the primary recording. Both estimation models use the same markers. Each timing estimate assumes a single snatch in the selected interval. Missing markers are disabled. **Auto timing** opens an editor. Step to a matching frame, choose **Set here**, then **Save timing**. Clear absent events. Custom timing is stored per recording in this browser. **Reset to auto** restores the detected markers.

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

## Optional appearance estimates

The local worker can use `scripts/appearance.py` to estimate head motion and body widths from the source frames. The viewer distinguishes face observations, pose estimates and interpolated head motion. The widths approximate the visible silhouette, including clothing.

`scripts/plate_appearance.py` estimates visible plate colors and stack widths. Those estimates do not determine mass or plate count. Open **Plate appearance** to enter a known bar mass and plates per side. The total assumes matching stacks and excludes collars. The browser saves overrides locally for the clip.

## Verification

Run `npm test` and `npm run build` from this directory. See the [browser smoke test](qa/README.md) for desktop and narrow-screen checks with mocked inputs. The [validation notes](VALIDATION.md) describe tests with the separate local worker.
