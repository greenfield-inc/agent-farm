---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
description: The AI model on its own, plus a few good habits for pull requests, tickets, testing, and checking its work. Best for small, clear tasks.
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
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
  explorer:
    agent: codebase-explorer
    mode: process
    harness: opencode
    model: *model
  cold-reader:
    agent: cold-reader
    mode: process
    harness: opencode
    model: *model
  qa-and-verify:
    agent: pr-qa
    mode: process
    harness: opencode
    model: *model
  second-opinion:
    agent: pr-reviewer
    mode: process
    harness: opencode
    model: *model
  reviewer:
    agent: reviewer-cyber
    mode: launch
    variant: opencode
    description: Review the change independently and record findings privately.
---

Build the approved change. Check the original acceptance criteria, test the changed behavior and report evidence for each outcome. Leave review to the orchestrator. Ask before irreversible actions or merging.
