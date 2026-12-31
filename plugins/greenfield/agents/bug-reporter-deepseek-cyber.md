---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
skills:
  - bug-intake
description: Reproduce a bug and write a clear report someone else can fix from. Doesn't fix it itself.
args:
  parent:
    type: path
    description: status file to keep current, set by an orchestrator
  source:
    type: string
    description: path or link to the issue, ticket, or failure to investigate
subagents:
  investigator:
    agent: investigator
    mode: process
    harness: opencode
    model: *model
  qa:
    agent: qa
    mode: process
    harness: opencode
    model: *model
---

Use `bug-intake` to reproduce the reported problem locally. Keep the report in the private ledger. Hand off the evidence without changing code.
