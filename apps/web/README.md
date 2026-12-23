# Liftlab • Olympic snatch viewer

The V2 desktop prototype plays a four-second, hand-authored snatch. It runs entirely in the browser. No video is read or uploaded. The example is for testing visualization and does not prescribe technique.

## Run in WSL

Use Node 24 and npm. From the repository root, run

```sh
cd apps/web
nvm use 24
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite in a WebGL 2 browser. Run `npm test` to check the motion and `npm run build` for type checking and a production build.

## Explore the lift

The viewer opens paused at the bottom of the catch. Click Setup and press Space to play from the beginning. Drag the timeline ruler to scrub, or click a phase to jump to its first frame. Left and right arrows step at 60 frames per second. Drag the scene to orbit, right-drag to pan, scroll to zoom and press R to reset.

Select a joint to see its angle guide. The graphs cover the whole clip on a 0–180° scale. Values are 3D interior angles from the positive-X side of the symmetric model. Hip uses shoulder–hip–knee, knee uses hip–knee–ankle, ankle uses knee–ankle–toe and elbow uses shoulder–elbow–grip. The bar path traces the positive-X end of the shaft. Skeleton mode is a simplified joint rig.

## Architecture

- `src/motion.ts` samples a pose in metres at a time in seconds. Y points up and Z points forward. Keyframes drive the pelvis, trunk, feet and grip. Two-link inverse kinematics solve knees and elbows.
- `src/Model.tsx` builds the articulated figure, joint guide and equipment from the pose.
- `src/Scene.tsx` owns the camera, scene lighting, floor and bar path.
- `src/main.tsx` binds the player, presets and charts to one clock.

## Next milestones

1. Export time-stamped, bilateral pose estimates for one existing snatch clip from Python. Preserve missing detections, source timestamps and confidence. Keep camera-relative estimates distinct from calibrated world positions.
2. Drive the viewer from recorded motion alongside the source video. Compare reprojection and bone-length stability before comparing techniques.
3. Track the real bar, align the grip and validate reconstruction from a held-out camera angle.
4. Evaluate reference lifts retargeted to the athlete. Add anatomical models once the underlying motion is reliable.
