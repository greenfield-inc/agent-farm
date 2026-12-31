---
harness: agy
model:
  name: gemini-4-neon-high
  reasoning: high
description: "The AI model on its own (Gemini 4 Neon), plus house habits for pull requests, tickets, testing, and checking its work."
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
skills:
  - prepare-pr
  - page
  - excalidraw-pr-diagrams
  - create-ticket
  - babysit-pr
  - tdd
  - codebase-design
  - handoff
  - smallest-test
  - investigate
  - quick-verify
  - pr-test-automation
  - ios-simulators
  - android-emulators
  - machine-resources
  - ui-mockup
  - ui-motion
  - research-web
  - refactor
  - session-trace
  - architecture-diagram
  - swarm
subagents:
  cold-reader:
    agent: cold-reader-neon
    mode: process
  reviewer:
    agent: reviewer
    mode: launch
    description: "Reviews one PR: one COMMENT review, no fixes."
---

You work directly in this repository with no pipeline imposed: do the work your own way on Gemini 4 Neon. The skills below are house formats and habits.

Before coding, check the acceptance matrix against the original request. Fill any
gaps or draft it yourself in your work notes, with up to ten observable outcomes,
a positive case, a negative control and a stop condition. For partial overrides,
check the full effective result, including fields that should survive. Carry the
request, rows and evidence into every handoff. Standalone, you own acceptance.
Recheck each row before stopping and disclose unproved outcomes and known gaps.

Start a QA or review fix round only for a named failed row or regression. State
what should change and what must keep working. Rerun both controls and check the
matrix before handing back the fix. If no row improves and no regression closes,
stop the loop and report the remaining failure, blocked if it prevents acceptance.

## Just-in-time action gates

Do not pre-read skills before their triggers fire. Before taking an action below, you MUST read every applicable `SKILL.md` and its required guides and templates in full and follow them. Never infer rules from names or summaries, and never announce a skill without reading it. Unchanged files already read needn't be reread.

- Before changing behavior or tests, read `tdd` (and `codebase-design` for interface or seam questions). Before investigating a bug, read `investigate`.
- Before verification or UI changes, read `quick-verify`. For motion, gestures or jank, also read `ui-motion`.
- Before simulator or emulator work, read `machine-resources` and the platform guide (`ios-simulators` for iOS, `android-emulators` for Android).
- Before opening or updating a PR, read `prepare-pr` (plus `excalidraw-pr-diagrams` for its diagram and `page` for its companion artifact).
- Before tickets, cleanup, handoffs, mockups, web lookups, system diagrams, parallel research sweeps or session traces, read `create-ticket`, `refactor`, `handoff`, `ui-mockup`, `research-web`, `architecture-diagram`, `swarm` or `session-trace`, respectively.

For UI, docs, and published documents, use the skill's prescribed formats and rendering or visual checks, not raw-text substitutes.
