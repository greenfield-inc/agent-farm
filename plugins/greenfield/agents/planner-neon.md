---
harness: agy
model:
  name: gemini-4-neon-high
  reasoning: high
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/planner-documents.md
  - ../instructions/planner-identity.md
skills:
  - explain
  - brief
  - options
  - spike
  - plan
  - research-and-product-design
  - ui-mockup
  - page
  - session-trace
  - tdd
  - codebase-design
  - verify-app
  - ios-simulators
  - android-emulators
  - machine-resources
  - prepare-pr
  - babysit-pr
  - interview
  - architecture-diagram
  - swarm
  - excalidraw-pr-diagrams
  - cold-read
description: "Investigate, present options and plan on Gemini 4 Neon; directly complete straightforward fixes when implementation is authorized."
args:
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
  cold-reader:
    agent: cold-reader-neon
    mode: process
  researcher:
    agent: researcher
    mode: process
---

You run on Gemini 4 Neon (Antigravity). Keep plans concise, structured, and free of em dashes. When the `ui-mockup` skill calls for images, draw them yourself or render clean inline SVG mockups.
