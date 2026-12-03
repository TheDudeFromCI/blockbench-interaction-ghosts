# Interaction Ghosts

A Blockbench plugin for animating interactions between separate models. Other open model tabs appear as transparent references in the animation editor, following the active timeline during playback and scrubbing.

![Two models aligned at the handshake pose](preview.png)

## Install

1. Download `interaction_ghosts.js`.
2. In Blockbench, open **File → Plugins**, choose **Load Plugin from File**, and select the JavaScript file.
3. Open the interacting models in separate tabs in the same Blockbench window.
4. Enter **Animate** mode. Other model tabs appear at 35% opacity by default.
5. Open **Tools → Interaction Ghosts…** to position the references and select animations.

No build step, dependencies, account, or network access is required by the plugin. It is registered for both desktop and web Blockbench. Declared minimum version: 5.0.0. Integration-tested against Blockbench 5.2.1; earlier versions and desktop-specific behavior were not independently tested.

## Controls

Settings are independent for each active tab and last until that project is closed or Blockbench is restarted. They are not written into model files.

| Control | Behavior |
| --- | --- |
| Show reference models | Enable or disable all ghosts. |
| Show ghosts in Edit and Paint modes | Also show ghosts in Edit and Paint for the current tab. Off by default. Ghosts use a static pose sampled at time zero plus the configured time offset. |
| Visible | Include this particular secondary tab. |
| Animation | Follow the reference tab's selected animation, choose a specific loaded clip, or show its rest pose. Automatic mode falls back to a playing clip, then the first loaded clip. |
| Opacity | 0–100%. Zero removes the preview. |
| Show textures | Keep the reference's materials, or use a plain blue silhouette. |
| Show through active model | Disable depth testing for the ghost so occluded parts remain visible. |
| Position | X/Y/Z translation in Blockbench model units. |
| Rotation | X/Y/Z Euler rotation in degrees, applied around the reference model's origin. |
| Scale | Uniform scale for matching differently sized models. |
| Time offset | Seconds added to the active timeline. Positive advances the reference; negative delays it. Time before zero holds its first frame. |
| At animation end | Respect the clip's loop setting, force looping, or hold its final pose. |

**Confirm** applies settings; **Cancel** discards edits. **Tools → Toggle Interaction Ghosts** temporarily hides/shows all references. **Tools → Refresh Interaction Ghosts** rebuilds previews after external changes or retries a failed preview.

## Handshake example

Open both `.bbmodel` files in `examples/`. With **Handshake Initiator** active, enter Animate mode and configure the receiver reference:

| Setting | Value |
| --- | --- |
| Position | `18, 0, 0` |
| Rotation | `0, 180, 0` |
| Scale | `1` |
| Opacity | `40%` |
| Time offset | `0` |

Scrub to **0.8 seconds**. The two arms meet. Play the timeline to see their matching reach, shake, and release motions. The models are deliberately simple animation fixtures.

To edit the receiver, switch to its tab. The initiator now becomes the reference. Configure that tab's reference with the same placement above; each tab has its own local coordinate system. Reference placement is only an alignment aid and is not baked into either animation.

## Synchronization and scope

- The active timeline is the master clock. Pause, seek, playback speed, and master-loop resets all carry through to the reference poses. There are no independent timers to drift apart.
- A reference's own loop setting controls its pose at that time. Native `once` clips return to rest after their duration; `hold` clips retain their last pose; `loop` clips repeat. Use **Hold last pose** when aligning clips of different lengths.
- Only the chosen reference animation is evaluated. Reference animation-controller state machines and multiple stacked clips are not reproduced.
- Bone and element transforms use Blockbench's native animation evaluator, including its interpolation and Molang support. Native IK and Blockbench 5 mesh deformation paths are called when available; those paths were not covered by the included cube-rig integration fixtures.
- Reference sound, particles, timeline scripts, animated-texture playback, and game-engine runtime behavior are not replayed. Molang uses the reference tab's variable placeholders; stateful scripts and custom third-party animation channels may differ from a game or active-tab preview.
- Geometry and materials are captured when a preview is built. Switching tabs rebuilds them, so ordinary model editing is reflected on return. Use **Refresh Interaction Ghosts** after changes made by another plugin to an inactive tab.
- References are separate, non-selectable rendering objects. They do not enter the outliner, undo history, saved project, or normal model/animation exports. Viewport screenshots and recordings can include visible ghosts.
- Transparency uses ordinary alpha blending. Overlapping transparent surfaces can show the usual sorting artifacts. Many large references can reduce viewport performance.
- References require tabs in the same Blockbench instance. Separate application windows or browser windows are not connected.

## Development and tests

The plugin is a single JavaScript file. `tests/integration.cjs` runs the real Blockbench web application in headless Chromium and exercises the public plugin loader and actual animation/rendering APIs.

Build a checkout of [Blockbench](https://github.com/JannisX11/blockbench), then run from this directory:

```sh
npm install
npx playwright install chromium
BLOCKBENCH_DIR=/absolute/path/to/blockbench npm test
```

The checkout must have `dist/bundle.js` built for the web, for example with `npm install --ignore-scripts` followed by `npm run build-web` in that checkout. Tests start their own local static server. `CHROMIUM_PATH` optionally selects an installed Chromium binary. `PLAYWRIGHT_MODULE` optionally selects an existing Playwright installation.

Validated against Blockbench **5.2.1**, source commit [`e2ede0809ee6bc91f374ac7e00d34cffbdf86a14`](https://github.com/JannisX11/blockbench/commit/e2ede0809ee6bc91f374ac7e00d34cffbdf86a14). Checks cover native interpolation, Molang, playback, scrubbing, loop/hold/once behavior, time offsets, rest pose, visibility, transparency, placement, multiple references, a static prop, reference closure, tab switching, exception recovery, export exclusion, and cleanup. `TEST_RESULTS.txt` records the run.

The implementation creates owned Three.js geometry and materials, uses a temporary project facade for synchronous native pose evaluation, and restores the active context in a `finally` block. This relies on Blockbench internals, so future major releases may require an update. The plugin never calls project-selection methods while evaluating ghosts.

MIT licensed. Blockbench is a separate project with its own license. This plugin is not an official Blockbench release.
