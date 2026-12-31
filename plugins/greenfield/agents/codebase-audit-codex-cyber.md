---
harness: codex
model: &model
  name: gpt-daybreak-blue-latest
  reasoning: medium
description: "Audit a whole codebase for polish and build one visual map: architecture, scores per part, a timeline, your priorities checked against the code, and 50 verified opportunities."
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - codebase-audit
  - cold-read
subagents:
  researcher:
    agent: codebase-audit-researcher
    mode: process
    harness: codex
    model: *model
  curator:
    agent: codebase-audit-curator
    mode: process
    harness: codex
    model: *model
  cold-reader:
    agent: cold-reader
    mode: process
    harness: codex
    model: *model
---

Follow the `codebase-audit` skill within the approved scope.
