# What good motion is

Distilled from Apple's "Designing Fluid Interfaces" (WWDC 2018), Rauno Freiberg's "Invisible Details of Interaction Design", Emil Kowalski's "Great Animations" and "Good vs Great Animations", and Linear's design team on why their product feels fast. The short version: **motion is the interface answering a hand, continuously, from where things really are.** When it's right nobody notices it; when it's wrong the illusion breaks at once.

## Response first

- The first response to a touch lands on the touch frame: a press state, a dip, a highlight. Anything that waits for a re-render, a network call or a timer feels like ink that arrives a second after the pen.
- Speed is the foundation; animation can't hide latency. Measure touch-to-response before designing any motion, and move the first response off the slow path (onto the UI or compositor thread) so heavy work happens behind a motion that has already started.
- Short and decisive: UI transitions mostly under 300 ms, ease-out for entering, never ease-in. Exits a little faster than entrances.

## Behavior, not playback

- Under touch, content sticks to the finger one to one, holding the point that was grabbed.
- Motion is driven by springs with a response and a damping ratio, not a duration. Springs retarget from wherever they are, so every motion can be interrupted and redirected mid-flight: launch something and throw it back, collapse a column and expand it again before it lands.
- On release, the finger's velocity carries into the motion. Where a flick lands is decided by its projected momentum (velocity × deceleration), not only its position.
- Start critically damped (no bounce). Add a touch of overshoot only when the gesture itself threw something; a tap gets none.

## Space

- Things come from where they live and return the same way: a menu grows from its trigger, a column slides in from the edge it docks to, an app opens out of its icon and closes back into it.
- A gesture's commit point follows its consequence: light actions (reveal, peek) can fire mid-swipe; destructive or committing ones fire only on release, however far the finger went.
- Edges are soft: past a limit, content rubber-bands with diminishing travel and springs back, so the boundary reads as a boundary and not a freeze.
- Hint toward the final state while the gesture is still under way: a control grows toward the finger as it is pressed.

## Restraint

- Things used constantly (keyboard actions, command menus, list navigation) barely animate or don't. Rare moments (first launch, a finished goal) earn expression.
- If it isn't explaining cause and effect (what was pressed, where it went, what changed), it shouldn't move. Animate everything and the UI turns into a Christmas tree.
- Motion feels like one family: the same springs and character everywhere, matched to the product. A work tool is calm and quick; a habit tracker can be playful.

## Smoothness

- What matters is how much changes between frames, not just the frame rate. Never drop frames: animate only transform, opacity and color on the compositor or UI thread.
- Expensive surfaces that must re-lay out (terminals, web views, maps) get a veil instead of an animation: cover them instantly in their own colors (a ghost of their last content is better than a flat color), and reveal them slowly once they have really redrawn. In fast, out slow.
- Lay a moving surface out once at its final (or the wider) size and move it with transforms, rather than animating its size every frame.

## Accessibility

- Honor reduced motion: swap travel and scale for a short fade; don't remove feedback entirely.

## Web specifics

For CSS durations, easing curves, `transform-origin`, keyframes versus transitions and the web performance rules, the UI polish skill's `references/motion.md` is the bar. Don't restate it; apply it.
