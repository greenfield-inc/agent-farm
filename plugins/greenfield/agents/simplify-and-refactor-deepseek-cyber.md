---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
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
    harness: opencode
    model: *model
  cold-reader:
    agent: cold-reader
    mode: process
    harness: opencode
    model: *model
---

Use `refactor` to propose behavior-preserving simplifications. Apply an approved plan only as the sole writer, then hand the new head to QA and review.
