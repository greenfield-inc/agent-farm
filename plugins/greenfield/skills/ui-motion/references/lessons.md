# Lessons

Each of these cost real time the first time (most on an Android emulator and React Native; the causes generalize). When a result looks wrong, check here before theorizing.

| Symptom | Cause | Fix |
| --- | --- | --- |
| Touch dots draw, nothing responds | Zero pressure reads as hover, a stylus button was left down, or the device window injects its own pointer events | Send pressure and size, declare a finger, and fall back to the platform's own tap command for plain taps |
| A whole gesture happens instantly | Events written before the adb shell was ready arrive in one burst | Wait for the device side to report `ready` |
| Kernel rejects a write (`Invalid argument`) | A pipe split an `input_event` record | Buffer whole records on the device |
| Nothing animates at all; screens cut | The device's animation scales are 0, a common test setup | Set animator, transition and window scales back to 1 before recording |
| Motion looks like jumps, a few frames a second | Headless or software rendering, or full-resolution recording | Render on the GPU with a visible display, record smaller, and measure frame gaps |
| Clip ends early | Variable-rate recording ends at the last change, or the wall clock jumped | Pad to wall-clock length, and time with a monotonic clock |
| "Smooth" after that isn't | Never looked at the frames | Contact sheet at full frame rate with ms stamps, plus region timing |
| Animated element freezes, then jumps, during a re-render | Animating a layout prop (width, height, position) | Transforms only; lay out once at the wider size |
| Selection flies, then flies back | An effect following the prop runs on every render with the stale prop | React only to actual prop changes |
| Flight cut short when something nearby re-renders | `onLayout` re-snaps animated values | Re-snap only when boxes really moved |
| Tap feedback ~100 ms late inside a list | `Tap.onEnd` waits for the scroll view | Answer in `onTouchesUp` with travel and time guards |
| Screen stays shifted after a mode change | Reanimated leaves the last transform on a view | Keep the animated style attached and return neutral values |
| A split view flashes two columns mid-flight | Layout rule reads the flight width | Pass the landing width down by context |
| Blank or white flash when a screen opens | The new screen shows before its content can paint; a crossfade only exposes its empty background mid-fade | Keep the old screen (or the new one's last-known content) until the new one can paint; no transition fixes it |
| A latency number that later won't reproduce | Measured with an input path that delivered events late | Re-measure with the platform's own input before acting on it, and correct anything already reported |
| Terminal goes black on resize | It re-lays out and waits for a redraw | A veil: its last screen, in its own colors, fast in and slow out |
| After bundle looks identical to before | Build flag inlined at transform time and cached | Restart the bundler with its cache cleared |
| App blank after a bundler restart, no error | A stale port forward | Point the app at the host address directly |
