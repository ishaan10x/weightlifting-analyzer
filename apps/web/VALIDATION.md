# How reliable is the 3D snatch?

This prototype estimates one lifter from a fixed camera. The source image, inferred skeleton and comparison figure represent different kinds of evidence. Accurate-looking hand contact alone does not validate an elbow angle.

## Unified fit comparison

A quick development comparison used the same four rendered front and front-oblique recordings for all three fits. Two level views shared the same 60-frame sequence. Two tilted views each used 96 frames of the longer sequence. The table averages per-view mean absolute errors across both sides with equal camera weights. These views informed development and all depict the same synthetic athlete.

| Method | Hip | Knee | Elbow |
| --- | ---: | ---: | ---: |
| Previous fitted | 12.53° | 7.78° | 17.59° |
| Previous fitted with video refinement | 9.03° | 6.69° | 14.16° |
| Initial Unified | 8.49° | 6.94° | 12.72° |
| Unified with shared segment calibration | 8.04° | 6.67° | 12.31° |

At 45° off front the calibrated hip, knee and elbow errors were 3.59°, 3.37° and 10.66°. Straight on, they were 8.90°, 6.35° and 10.29°. The earlier video fit had 4.90° knee error straight on. In the tilted view at 25° yaw and −10° elevation, elbow error increased from 14.89° in the initial Unified fit to 16.66° with calibration. The four-view average does not guarantee an improvement on a given recording.

On the side-view Lift 3, the initial Unified solver left two wrist estimates more than 13 cm from the shaft. Both occurred during a brief plate tracking interruption. The revised fit had zero such gaps. Wrist distance measures agreement with the bar. A small gap alone cannot establish anatomical accuracy.

For real footage we selected a front-oblique snatch and a straight-on pull and catch from the [Stanford Olympic Sports Dataset](https://vision.stanford.edu/Datasets/OlympicSports/). The straight-on take was trimmed before a camera zoom. These recordings lack measured 3D targets and are for visual review. All clips and model assets remain separate from the repository.

On the straight-on clip the initial detector provided bar positions on 66 of 90 frames. Checking both plate patches against the surrounding frames and the calibrated camera recovered 18 more, including the pull. The remaining six frames have no estimated bar. Tracking coverage counts available positions, not their accuracy.

In the oblique clip the bar was located on 190 of 213 frames. During the last 30 frames the median ankle heights were 9.6 cm on both sides after fitting. The raw estimate put them at 20.4 cm and 19.8 cm. The solver assumes a standing ankle centre 9.4 cm above the floor and applies a soft constraint during sustained support. Proximity to this prior checks internal consistency. Anatomical accuracy remains unknown.

## Earlier camera experiment

A single rendered snatch was filmed virtually from eight additional fixed views. Each view contained 96 frames at 30 fps. No view angle was supplied to the estimator. A separate reference stored the known 3D joint centres. The worker ran on CPU with GVHMR and the same private model setup used by the viewer. The evaluation used the viewer's joint definitions and both sides.

| Reconstruction | Hip error | Knee error | Elbow error | Elbow error at catch |
| --- | ---: | ---: | ---: | ---: |
| Raw | 11.88° | 10.44° | 20.33° | 18.39° |
| Fitted | 11.62° | 10.44° | 20.63° | 19.94° |
| Fitted with video refinement | 10.01° | 10.43° | 16.15° | 11.62° |

Entries are mean absolute errors in degrees, with equal weight per camera. The catch window uses frames 59–66 of each sequence, starting at 0.35 seconds on the sample clock. These are descriptive results for a single rendered movement. They cannot predict error on a specific athlete.

| Camera yaw / elevation | Frames with a plate out of 96 | Fitted elbow error | Refined elbow error |
| --- | ---: | ---: | ---: |
| −130° / −6° | 96 | 22.20° | 13.93° |
| −25° / 19° | 96 | 16.75° | 10.77° |
| −65° / 12° | 96 | 20.03° | 16.47° |
| −90° / 8° | 96 | 23.84° | 19.24° |
| 135° / 18° | 71 | 24.77° | 23.83° |
| 160° / 10° | 96 | 18.26° | 13.76° |
| 25° / −10° | 96 | 14.49° | 13.99° |
| 80° / −5° | 86 | 24.71° | 17.19° |

The tracker produced a bar position on 733 of 768 frames, including four interpolations. Two additional clips rendered without a bar at 0° / 10° and −90° / −4° produced zero detections across 192 frames. Both results can change with different backgrounds, plate shapes and lighting.

Video refinement helped average elbow accuracy. At −90° / 8° it increased knee error from 13.35° to 15.44° and hip error from 10.39° to 12.58°. A separate earlier level side view had about 37° of catch elbow error even after refinement. This is why the viewer offers it as an optional comparison.

## Real recordings

Four local lifts covered 777 frames. The plate tracker supplied a position on 728 frames, including 29 interpolations. Occlusion geometry was available on 487 frames. On the side view labelled Lift 3, it marked the right elbow as potentially hidden on 92 frames and the left elbow on zero. The other side was flagged more often on Lift 2. The mask can abstain or misclassify, especially when the camera fit or bar depth is wrong.

These clips have no measured 3D reference. On Lift 3 the mean perpendicular wrist-to-shaft distance on frames with a tracked plate fell from about 23.6 cm raw to 4.0 cm fitted. On Lift 1, 78 fitted wrist estimates still exceeded 13 cm. A hand leaving the bar, a missed plate or a poor pose can all explain the discrepancy. Treat grip warnings and angle differences as prompts to review the footage.

## What to validate next

Use synchronized real recordings with independent 3D measurements and separate athletes for development and evaluation. Score visible and hidden joints separately, include failed lifts and releases, and compare timing markers with manual labels. Keep the camera stationary with the full body and equipment in view. No fixed camera azimuth is required.
