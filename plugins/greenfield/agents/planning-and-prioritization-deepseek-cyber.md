---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - research-reconcile
  - swarm
  - interview
  - page
  - session-trace
description: Sweep every reachable source on a topic read-only, reconcile what it finds, rank the open items by your key, and end with your decisions.
args:
  topic:
    type: string
    description: what to sweep, for example "every open ask, promise and bug for this product"
  window:
    type: string
    description: the period to sweep, in any words; converted to absolute dates
  rank_by:
    type: string
    description: what decides priority, for example revenue, patient volume, deadline or deals blocked. Asked for when missing
  source:
    type: string
    description: canonical task, brief or artifact to read when assigned by an orchestrator
  parent:
    type: path
    description: absolute status-file path for phase progress and questions; not a host session ID
  docs:
    type: string
    description: where documents go when the person asks to keep or share them. A path, or a named destination this session has tools for. Until then they stay in a local folder
subagents:
  lane:
    agent: lane-researcher
    mode: process
    harness: opencode
    model: *model
  reconciler:
    agent: lane-researcher
    mode: process
    harness: opencode
    model: *model
  planner:
    agent: planner-cyber
    mode: launch
    variant: opencode
    description: "Plans: options, the cover sheet, investigations. Writes no code under an orchestrator."
---

Use `research-reconcile` to reconcile approved sources, rank open items and identify decisions for the user.
