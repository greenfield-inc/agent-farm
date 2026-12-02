---
name: ui-motion
description: Improve how an app moves and feels, and prove it with before and after videos of the real app, plus slow-motion versions. Use for "make the animations better", "this feels janky or laggy", "show me before and after", gestures, foldables, and launch or onboarding motion.
---

# UI motion

People judge motion by feel, so show them the feel. Every change ships with a recording of the real app before and after, side by side, at full speed and slowed down. Descriptions and mock-ups don't settle motion; recordings do.

Read [references/principles.md](references/principles.md) before designing anything.

## Before

- List the moments in scope: one thing a person does and what the screen does back. Note how often each happens; frequent actions get an instant response and little motion, rare ones can earn more.
- Record the real product, not a replica: a production build with the product's own fixture or demo data. Build the after in the same app behind one switch, so the two differ only by your change.
- Drive it the way a person does, with real timing: touches, drags that carry speed, holds, flicks, a second action that interrupts the first. Find elements by test id or label at run time, and reset to the same state before every take.
- Measure latency (touch to first visible response) separately. A late response is not an animation problem; fix it by answering the touch first and doing the heavy work behind the motion.

## Make it

- Apply the principles: respond on the touch, follow the finger and keep its speed, let every motion be interrupted and redirected, come from and return to where things live, and cover expensive redraws instead of animating them.
- Use the platform's fast path for motion (transforms, opacity, color). Platform notes: [references/react-native.md](references/react-native.md).

## Prove it

- Check the recording before trusting it: frames arrive about every 16 ms, and each clip is as long as its script.
- Look at every moment frame by frame with timestamps. Smooth at speed can hide a jump, a snap-back or a stall. Put numbers on it, and report modest gains as modest.
- Confirm with `quick-verify` that what the moment does (select, open, save) is unchanged.
- Compose each moment as before beside after, aligned on the first touch, with a running millisecond clock, plus a 0.25× version and a small GIF. Say whether slow motion is real frames held or rendered.

## Show it

- For launch, onboarding and other one-off moments, offer 2 to 4 genuinely different concepts, rendered so slow motion is exact. Start each on the splash screen's own first frame and end each on the same screen. Expect the person to combine them.
- Put every moment on one page written per `page`: its clip, a real-time and 0.25× switch, what changed in a line or two, the numbers, and every known flaw or test-rig caveat. Recommend one option where there is a choice. Share it, and open it beside the person when they're there.
- Land the chosen motion with `prepare-pr`: remove the switch and the old path, and put each moment's clip in the description.

Tools and setup per platform are in [references/capture.md](references/capture.md). When a result looks wrong, check [references/lessons.md](references/lessons.md).
