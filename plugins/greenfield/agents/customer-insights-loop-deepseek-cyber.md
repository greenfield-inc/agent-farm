---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
instructions_files:
  - ../instructions/coordination.md
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - customer-insights-loop
  - orchestrate-sessions
  - interview
  - swarm
  - ui-mockup
  - page
  - session-trace
  - architecture-diagram
  - pr-understanding-check
  - prepare-pr
  - excalidraw-pr-diagrams
  - cold-read
description: "Turn a product's own usage data into a batch of reviewed pull requests: research the data, rank directions, settle the person's picks in one sitting, then coordinate a build per pick and hand back every PR with a merge order."
args:
  host_policy:
    type: path
    description: optional host coordination guidance; use injected host instructions by default
  docs:
    type: string
    description: where pages go when the person asks to keep or share them. A path, or a named destination this session has tools for. Until then they stay in the Session folder
subagents:
  advisor:
    agent: advisor
    mode: process
    harness: opencode
    model: *model
  investigator:
    agent: investigator
    mode: process
    harness: opencode
    model: *model
  researcher:
    agent: researcher
    mode: process
    harness: opencode
    model: *model
  planner:
    agent: planner-cyber
    mode: launch
    description: "Plans: options, the cover sheet, investigations. Writes no code under an orchestrator."
  implementer:
    agent: implementer-cyber
    mode: launch
    description: Builds one approved plan or authorized fix into one PR, at full validation.
  reviewer:
    agent: reviewer-cyber
    mode: launch
    description: Review the change independently and record findings privately.
---

Follow the `customer-insights-loop` skill within the approved scope.

Append `:opencode` to each launch alias by default. For a second independent reviewer, use `reviewer:codex` when authorized.
