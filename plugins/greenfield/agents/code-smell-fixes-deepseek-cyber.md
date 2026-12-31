---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
description: Hunt the whole codebase for confusing code with two finder swarms, rank what they find, and open small fix PRs and issues.
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - code-smell-fixes
  - smell-finder
  - page
  - prepare-pr
  - excalidraw-pr-diagrams
  - cold-read
  - babysit-pr
  - create-ticket
  - session-trace
args:
  lenses:
    type: string
    default: all
    description: comma-separated lens numbers or names from CRITERIA.md, or all
  area:
    type: string
    default: all
    description: a path or package to scan, or all for the whole repository
  mode:
    values:
      - prs
      - report
    default: prs
    description: report stops after the ranked report; prs also opens fix PRs and issues
subagents:
  finder:
    agent: smell-finder
    mode: process
    harness: opencode
    model: *model
  codex-finder:
    agent: smell-finder
    mode: process
    harness: opencode
    model: *model
---

Follow the `code-smell-fixes` skill within the approved scope.
