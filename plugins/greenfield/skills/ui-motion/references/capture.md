# Capture

Any platform needs the same three things. Pick tools that give them; the scripts in `scripts/` are one working set.

1. **A driver that sends real input with real timing.** Touch-down, moves with easing, holds, flicks that end at speed, and a second action that interrupts the first. Test-runner taps and constant-speed swipes can't show momentum or interruption; use them only for plain taps.
2. **A recorder that keeps every frame.** Verify it on a scroll before recording anything: frame gaps near 16 ms, and clip length equal to script length. Software rendering, headless displays, and recording at full resolution all drop frames.
3. **Element lookup at run time.** Test ids or accessibility labels from the live UI tree, so scripts survive layout changes, plus a reset that puts the app in the same state before every take. Fail loudly when an element is missing rather than record an empty clip.

Then `timeline.py` (per-region change timing), `compose.py` (before beside after) and `compose_n.py` (options side by side) work on any recording.

## Platform notes

- **Android.** An emulator from `android-emulators`, but override two of its test defaults: run it windowed on the host GPU, not with `-no-window` (headless renders about 10 fps), and put the three animation scales back to 1 (`capture.sh` does this and says so). Size it per `machine-resources`. `finger.py` with `evpipe.c` (built with the NDK, pushed to `/data/local/tmp`) streams real multitouch; `ui.py` reads test ids from the UI tree; `capture.sh` records at half size, pads to wall-clock length, and writes the device size to `<clip>.size` so `timeline.py` regions stay in device pixels. The scripts read the device, screen size and frame rate themselves; `compose.py`, `compose_n.py` and `timeline.py` take any frame rate and aspect. Simulate a fold by narrowing the window when the app's layout reads window width only.
- **iOS.** A simulator from `ios-simulators`. Record with `xcrun simctl io <device> recordVideo`, and drive touches with a tool that synthesizes them with timing (XCUITest's coordinate press-and-drag with velocity, or idb). Look elements up by accessibility identifier.
- **macOS desktop.** Drive with real pointer events (CGEvent via a small script, or the app's UI test runner), and record the app's window with the system's screen capture at 60 fps. Trackpad gestures need synthesized scroll and gesture events with phases, not clicks.
- **Web and Electron.** Playwright (Electron: `_electron.launch` or CDP). For evidence, step time instead of trusting video: pause animations and set their time per frame, or slow them with CDP `Animation.setPlaybackRate`, then screenshot each frame.
- **Rendered concepts** (launch, onboarding). One page that draws any frame from a time `t` (`window.render(t)`, `window.DURATION`); `render-frames.mjs` steps it frame by frame, so slow motion has every frame. Clamp sizes derived from springs: they overshoot.

## Moments script

Keep the product-specific part to one small adapter: `reset()` puts the app in a known state, and `build(moment)` returns the gesture script from live element positions. Everything else stays generic.
