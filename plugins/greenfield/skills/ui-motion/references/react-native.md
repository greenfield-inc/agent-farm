# React Native (Reanimated, Gesture Handler, new architecture)

Every rule here came from a prototype that looked right in code and was wrong in the frames.

## Only transforms, opacity and color move every frame

- On the new architecture, animating `width`, `height`, `left`, `top`, margins or padding is a layout animation: each frame commits through the shadow tree, and those commits wait while JavaScript is busy rendering. That is exactly when the motion is needed (the list below re-renders after a tap), so the animation freezes and then jumps.
- Keep size in plain style, set only when the layout really changes, and animate `translateX`/`translateY`/`scale`/`opacity` and colors.
- To move a panel edge: lay the column out at the wider of its start and end widths for the flight and slide the neighbor over it with a transform. The neighbor is laid out at most twice per change (wider for the flight, final on landing), so heavy content such as a terminal never re-lays out every frame.

## Answer on lift, on the UI thread

- Put press and selection feedback in Gesture Handler worklets (`onTouchesDown`, `onTouchesUp`), not in `Pressable`'s JS callbacks.
- Inside a scrolling list, `Tap`'s `onEnd` waits about 100 ms for the scroll view to give up the touch. React in `onTouchesUp` instead, guarded so a scroll never counts: little travel (under ~12 px) and a short hold (under ~600 ms). Keep `onEnd` as a fallback that skips if `onTouchesUp` already fired.
- Hand the state change to React with `scheduleOnRN` after the UI-thread response has started, so React's render happens behind the motion.

## Don't fight your own UI thread

- An effect that "follows the selected prop" must react only when the prop actually changes. Run on every render, it sees the old prop (React hasn't caught up) and flies the motion back to where it came from.
- A layout callback that re-snaps an animated value on every `onLayout` cuts flights short whenever anything nearby re-renders. Re-snap only when the measured boxes really changed.

## Leftovers and flights

- Reanimated leaves the last animated transform on a view when its animated style is removed. Keep the style attached and return the neutral value (`translateX: 0`) when the mode turns off, or a fold to the phone layout keeps the screen pushed sideways.
- During a flight a surface is laid out at a size it won't keep. Any layout rule that reads its own width (does a split view fit two columns?) must read the landing width, passed down by context, or it flickers into the wrong answer mid-flight.
- Read Expo `EXPO_PUBLIC_*` flags at build time, and restart Metro with `--clear` when you flip one: the transform cache doesn't key on it.

## Native stack

- Android's default push shows the new screen before its content paints: a blank frame in the theme's background. A crossfade doesn't fix it; it shows that empty background mid-fade. Fix the cause: keep what was on screen (or the new screen's last-known content, painted natively) until the new screen can paint.
