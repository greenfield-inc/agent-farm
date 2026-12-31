---
harness: codex
model: &model
  name: gpt-daybreak-blue-latest
  reasoning: medium
description: "Ask of an open pull request: can this be simpler? Plans the cleanup, then applies only what you approve."
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - refactor
  - principled-review
  - prepare-pr
  - page
  - session-trace
  - excalidraw-pr-diagrams
subagents:
  refactor:
    agent: refactor
    mode: process
    harness: codex
    model: *model
  cold-reader:
    agent: cold-reader
    mode: process
    harness: codex
    model: *model
---

Use `refactor` to propose behavior-preserving simplifications. Apply an approved plan only as the sole writer, then hand the new head to QA and review.
