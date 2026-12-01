---
name: ui-motion
description: Design and prove UI motion and feel on the real app (native, foldable, web or Electron), with before and after videos of every moment, aligned on the first touch, plus slow-motion versions. Drives the app with real-finger gestures (velocity, holds, flicks, interruptions), measures latency and frame timing, and verifies frame by frame before claiming anything. Use for "make the animations better", "this feels janky or laggy", "show me before and after", launch or onboarding motion, and gesture work on phones and foldables.
---

# UI motion

Motion is how an interface answers a hand. People judge it by feel, so show them the feel: the real app, before and after, side by side, at full speed and slowed down, with a clock on screen. Descriptions and mock-ups don't settle motion; recordings do.

What good motion is, and the rules for each platform, are in [references/principles.md](references/principles.md). Read it before designing anything.

## 1. Pick the moments

- List the moments in scope: each is one thing a person does (tap a tile, collapse a column, fold the device, open a screen, launch) and what the screen does back.
- For each, note how often it happens. Something done a hundred times a day gets an instant response and little or no animation; rare moments (first launch) earn expression.
- Record latency as its own finding, separately. A response that waits on rendering can't be fixed by animation; it needs the first response moved off the slow path (see principles).

## 2. Run the real product for the before

- The before is the shipping UI, pixel for pixel: a production build of the current default branch, with fixture data the product already has (a demo mode, a mock host, seeded test data). Never a replica.
- Build the after in the same app behind one build flag, so before and after differ only in the code you changed. Keep the before path byte-identical.
- Work in a throwaway copy or your own branch. Measure with production settings: dev builds and software rendering inflate every number.

## 3. Drive it like a person

- Script every moment as a gesture with real timing: touch-down, moves with easing, holds, flicks that end at speed, quick double actions that interrupt a running motion. Constant-speed swipes from `adb input swipe` or a test driver's click cannot show momentum or interruption.
- Find elements by test id or accessibility label at run time, never by hard-coded coordinates, and reset the app to a known state before each moment.
- Native Android: use the bundled harness, described in [references/capture-android.md](references/capture-android.md), with the emulator from `android-emulators` and `machine-resources`. iOS: drive the simulator from `ios-simulators` with its own touch synthesis. Web and Electron: see [references/capture-web.md](references/capture-web.md).

## 4. Prove the recorder before you trust a clip

- Measure the raw frame gaps of a scroll before recording anything ([scripts/timeline.py](scripts/timeline.py), or ffmpeg's `showinfo`). A headless emulator renders about 10 fps, and a full-resolution device recording can cap the emulator near 30. If the gaps aren't about 16 ms, fix the setup first.
- Check every clip's length against the script's length. A clip that ends early means the input arrived in a burst, the recorder stopped, or the clock jumped.

## 5. Build the after

- Apply the principles: the first response lands on the touch frame, motion follows the finger and keeps its velocity, every motion can be interrupted and redirected, things come from and return to where they live, and expensive surfaces get a veil instead of an animation.
- On React Native, Reanimated and the new architecture, read [references/react-native.md](references/react-native.md) first. Most first attempts break on its rules.

## 6. Verify frame by frame

- After every change, cut a contact sheet of the moment at full frame rate with a millisecond stamp on each frame, and look at it. A clip that looks smooth at speed can hide a jump, a fly-back or a stall.
- Put numbers on it with [scripts/timeline.py](scripts/timeline.py): when each region of the screen changed, for how many frames, relative to the touch. Report what you measured, including when the gain is modest.
- Run `quick-verify` on the behavior the motion sits on: what the tap selects, opens or saves must be unchanged.

## 7. Compose the comparison

- One clip per moment: before beside after, aligned on the first change, with a running millisecond clock, a 0.25× version and a small GIF ([scripts/compose.py](scripts/compose.py)). For design choices with more than two options, put them side by side the same way ([scripts/compose_n.py](scripts/compose_n.py)).
- Slow motion of a recording holds each real frame four times and says so. Slow motion of a rendered concept is rendered at full density ([scripts/render-frames.mjs](scripts/render-frames.mjs)).

## 8. Brand and first-run moments

- Launch, onboarding and other one-off moments get 2 to 4 genuinely different concepts, not variations. Render them deterministically (a page that draws any frame from a time `t`), start on the system splash's own first frame so the hand-off never flashes, and land all of them on the same final screen.
- Expect the person to combine concepts. Build the combination as a new concept beside the originals.

## 9. Present

- One page per piece of work, written per `page`: each moment's comparison with a real-time/0.25× switch, what changed and why in one or two lines, the measured numbers, and a callout for every known flaw or test-rig caveat. List design choices with a recommendation.
- Share the page, and open it beside the person when they are there. Update it in place as work lands.

## 10. Land it

- Turn the prototype into a pull request with `prepare-pr`: remove the build flag and the before path, keep the after, and put each moment's before-and-after clip in the description. A native change (new dependency, config, splash asset) follows the repository's native-release rules.
- Under an orchestrator, keep the status file current, report through the host, and ask the person through the host only for design picks the brief left open.

[references/lessons.md](references/lessons.md) lists the traps that cost hours the first time. Read it when a result looks wrong.
