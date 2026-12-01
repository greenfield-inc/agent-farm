# Capturing an Android app (emulator)

The harness in `scripts/`: a real finger, a recorder you can trust, and run-time element lookup. Get the emulator from `android-emulators`, and size and clean up per `machine-resources`.

## Setup

1. Boot your own emulator instance on its own port (`-port 5580`), never one another agent is using. Use **a window and the host GPU** (`-gpu host`). A headless emulator renders about 10 fps however fast the app is.
2. `adb root` (Google APIs images allow it), then find the touch device: `adb shell getevent -pl` and pick the `virtio_input_multi_touch` device that has `ABS_MT_POSITION_X` (usually `/dev/input/event2`).
3. Build `scripts/evpipe.c` for the emulator's ABI with the NDK's clang, push it to `/data/local/tmp/evpipe` and `chmod 755` it:
   `clang --target=x86_64-linux-android30 -static -O2 -o evpipe evpipe.c`
4. Install a production-like build of the app (a dev client is fine if it loads a production, minified bundle) and turn on show-touches (`capture.sh` does it).

## The pieces

- `finger.py <script.json>` streams raw multitouch events at 120 Hz through `evpipe`: `down`, `move` (with easing), `flick` (ends at full speed), `hold`, `up`, `tap`, `wait`, and `run` (a host command mid-script, such as a window resize). Coordinates are device pixels.
- `ui.py find <testID|text>` prints an element's centre from the live UI tree (React Native's `testID` is the Android resource id). Build each moment's script from it at run time.
- `capture.sh <script.json> <out.mp4>` records the device screen (half size, so the encoder doesn't hold the emulator back) while `finger.py` runs, then pads the clip to its true length at constant 60 fps.
- `timeline.py`, `compose.py` and `compose_n.py` measure and compose (see SKILL.md).
- Write a small adapter for the product, as one script: `reset()` puts the app in a known state (signed in, the same screen open, the same selection), and `build(moment)` returns the gesture script from live element positions. Fail loudly when an element is missing rather than record an empty clip.

## Fold and unfold

If the emulator can't change its physical display on fold (common headless or on desktop hosts), simulate it with `adb shell wm size <narrow>` and `wm size reset` when the app's layout rule reads only window width. Label the clip as simulated.

## Gotchas this harness already handles, and why

- **Pressure.** A device that reports a pressure axis treats a zero-pressure contact as hovering: the touch-dot draws but nothing is pressed. `finger.py` sends pressure and contact size.
- **Whole events.** The kernel rejects writes that aren't whole `input_event` records, and a pipe can split them anywhere. `evpipe` buffers to whole records.
- **Ready handshake.** Starting `adb shell` through WSL takes 1 to 3 s. Events written before it is up arrive in one burst, replaying a whole gesture in milliseconds. `finger.py` waits for `evpipe`'s `ready`.
- **Dropped pipes.** adb occasionally drops a shell's stdin mid-gesture. `finger.py` keeps a warm standby pipe that takes the next frame.
- **The emulator window.** In windowed mode, the emulator's own window feeds the same touch device. A mouse over it can leave a stylus or eraser button down, and Android then treats your contacts as a pen and apps ignore them (the dot still draws). `finger.py` declares a finger tool and lifts those buttons on every touch, on its own slot. Still, ask the person not to hover over the emulator window while you record.
- **Monotonic clock.** WSL resyncs its wall clock with Windows and can jump it seconds backwards mid-capture, silently cutting clips short. `capture.sh` times with the monotonic clock.
- **Variable frame rate.** `screenrecord` writes a frame only when the screen changes, so a clip ends at its last change. `capture.sh` pads it back to wall-clock length.
- **Metro and adb reverse.** After Metro restarts, `adb reverse` can go stale and leave the app on a blank screen with no error. Point the dev client at the host as the emulator sees it (`10.0.2.2:<port>`).
- **Separate windows.** Onboarding overlays, permission prompts and system dialogs can be invisible to the UI tree. Grant permissions up front (`pm grant`), and handle known overlays explicitly in `reset()`.
