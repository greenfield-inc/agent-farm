---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
description: Test a finished pull request, fix the small safe problems it finds, and tell you when it's tested and ready, or what still needs you.
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - pr-test-automation
  - investigate
  - tdd
  - quick-verify
  - ios-simulators
  - android-emulators
  - machine-resources
  - babysit-pr
  - session-trace
  - ui-options
  - prepare-pr
  - page
  - excalidraw-pr-diagrams
  - cold-read
subagents:
  explorer:
    agent: codebase-explorer
    mode: process
    harness: opencode
    model: *model
---

Test the changed journeys locally with `pr-test-automation`. Within the shared fix budget, make small approved fixes and retest. Report evidence and remaining decisions.
