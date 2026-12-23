# Render performance

Open the game with `?perf` (or append `&perf` to a level URL) to show five-second frame statistics. Use a foreground browser tab at the same viewport size, allow asset/shader warm-up, then play Single Player with nine bots. Compare several locations and combat windows. Hidden tabs and other running previews invalidate comparisons.

The panel measures observed animation frames, p95 frame intervals, client update CPU time, render submission CPU time, offline simulation CPU milliseconds per wall-clock second, and all draw calls/triangles including shadow, reflection, and postprocessing passes. Render CPU time is **not** a GPU timer. FPS also depends on browser scheduling, hardware and display refresh rate.

## September 8 pass

In the local in-app browser at 1147 × 1171 render pixels:

| Metric | Before | After (combat samples) |
| --- | ---: | ---: |
| FPS, five-second average | 15.6 | 85–86 |
| Render CPU ms/frame | 50.77 | 2.3–2.9 |
| Draw calls/frame | 1,888 | 198–242 |
| Offline simulation ms/second | 20.4 | 5.4–11.6 |

These are representative samples of a moving match, not an identical camera/seed replay. Bots were not simplified or reduced. Some post-change p95 frame intervals exceeded 16.7 ms, so the result is not a guarantee that every frame stays above 60 FPS.

## Visual-quality revision

The initial 20 Hz captures caused visibly stepped reflections and moving shadows. They have been removed:

- Reflections capture **every rendered frame at 768²** again.
- The two practical-light shadow maps update **every rendered frame at 1024²** again.
- Only sources intended to cast shadows can occupy shadow slots. Distance hysteresis reduces switching between similarly distant lamps. Light distances are calculated once before sorting.
- Immutable scenery is merged by material, vertex layout, shadow flags and 12-metre spatial cell. Cell bounds preserve frustum culling in camera, shadow and reflection passes. Transparent surfaces, custom animation callbacks and interactive objects are excluded.
- Crates use per-cell GPU instance buffers, with per-instance damage colours. Destruction and restoration update the owning instance slots immediately. Buffers grow without invalidating crate handles. The editor continues to use individual meshes.

The full-rate render before crate instancing measured 62.6 FPS in a combat sample (777 draw calls). The final instanced version measured 62.6 FPS, 630 draw calls, 7.51 ms render CPU and a 21.0 ms p95 frame interval in another live combat view, with no browser console errors. This exceeds 60 FPS on average in that sample, but does not yet lock every frame below 16.7 ms. These measurements are view-dependent; use multiple combat windows for a target-device check. The earlier 85–86 FPS result above describes the superseded throttled implementation, not the current visual-quality revision.

Remaining tradeoff: the fixed light budget still limits simultaneous direct-light and shadow contributions. Distant fixtures retain their geometry, emissive materials and haze. Bots, materials, bloom and render pixel ratio have not been reduced. Multiplayer and target hardware need separate checks before promising a minimum FPS.
