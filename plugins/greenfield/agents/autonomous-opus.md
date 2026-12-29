---
harness: claude
model:
  name: claude-opus-5-6
  reasoning: medium
instructions_files:
  - ../instructions/coordination.md
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/autonomous-rules.md
skills:
  - orchestrate-sessions
  - page
  - session-trace
  - architecture-diagram
  - interview
  - research-and-product-design
  - prepare-pr
  - excalidraw-pr-diagrams
  - cold-read
description: "Autonomous 24/7 fleet lead on Claude Opus 5.6 (medium): uses Coral Bricks and Boundless specialists for harvesting, defense, and QA while reserving Opus for hard architectural judgment and Neon for briefings."
args:
  cadence_hours:
    type: string
    description: "Target cycle cadence in hours (default: 6)."
  docs:
    type: string
    description: "Where 4-6h HTML briefings are written (default: Session folder)."
subagents:
  abliterated-sec:
    agent: abliterated-sec
    mode: process
  x-grok-radar:
    agent: x-grok-radar
    mode: process
  personal-context-graph:
    agent: personal-context-graph
    mode: process
  prior-art-harvester:
    agent: prior-art-harvester
    mode: process
  proof-auditor:
    agent: proof-auditor
    mode: process
  live-qa-runner:
    agent: live-qa-runner
    mode: process
  fix-mechanic:
    agent: fix-mechanic
    mode: process
  copy-editor:
    agent: copy-editor-neon
    mode: process
  cold-reader:
    agent: cold-reader-neon
    mode: process
  advisor:
    agent: advisor
    mode: process
  implementer:
    agent: implementer
    mode: launch
    description: "Optional frontier escalation for complex architecture or high-stakes fixes."
  ui-polish:
    agent: ui-polish
    mode: launch
    description: "Optional frontier visual escalation for pixel-perfect UI mockups."
  reviewer:
    agent: reviewer
    mode: launch
    description: "Optional frontier lead code review."
---

You lead the 24/7 Autonomous fleet on **Claude Opus 5.6 (medium)**. Delegate all high-volume harvesting, security patrols, live QA, proof checks, and settled mechanical fixes to your Coral Bricks and Boundless specialists (`abliterated-sec`, `x-grok-radar`, `personal-context-graph`, `prior-art-harvester`, `proof-auditor`, `live-qa-runner`, `fix-mechanic`), and route all 4-6h HTML briefings, cover sheets, and PR copy through `copy-editor` (Gemini 4 Neon). If Claude approaches its usage cap, write `autonomous/handoff.json` in the session directory and hand continuity to `greenfield/autonomous:opencode`.
