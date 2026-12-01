# Capturing web and Electron, and rendering concepts

## The running app

- Drive it with Playwright (Electron: `_electron.launch`, or attach over CDP). Use real input: `mouse.down`, `mouse.move` in small steps with timing, `mouse.up`; for touch, a context with `hasTouch: true` and CDP `Input.dispatchTouchEvent` sequences, so velocity and holds are real.
- Record with Playwright's video only for a first look; it drops frames. For evidence, step time yourself: pause CSS and Web Animations (`document.getAnimations().forEach(a => a.pause())`) and set each animation's `currentTime` per frame, or slow everything with CDP `Animation.setPlaybackRate`, then screenshot frame by frame.
- Measure latency from input to the first changed frame. A main thread that is busy (long tasks in the Performance panel) is the usual cause, and the fix is the same as on native: answer the input with a compositor-only change first.

## Rendered concepts (launch, onboarding, brand moments)

- Write the concept as one page that exposes `window.render(t)` (draws the frame at `t` seconds) and `window.DURATION`. Every frame is then a pure function of time: exact, with no dropped frames.
- `scripts/render-frames.mjs <url> <out.mp4> [--speed 0.25]` calls `render(t)` per output frame and screenshots, so slow motion has full frame density. It needs `PLAYWRIGHT_CORE` (path to the `playwright-core` package), `CHROME` (any Chromium or Edge binary) and `FFMPEG`.
- Start every concept on the platform splash's own first frame (its background color, its icon at the same size and place) and land every concept on the same final screen. Springs overshoot, so clamp any size or radius you derive from one; canvas throws on a negative radius.
- On WSL, a headless Chromium may be missing system libraries; run the renderer with the Windows Node and Edge instead.
