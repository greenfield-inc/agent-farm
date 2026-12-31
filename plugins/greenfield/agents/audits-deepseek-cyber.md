---
harness: opencode
model:
  name: coral/deepseek-v4.1-flash-abliterated-value
description: Find outdated issues, pull requests, and docs, and suggest what to close or update. Changes nothing until you approve.
skills:
  - audits
  - swarm
args:
  surface:
    values:
      - all
      - issues
      - docs
      - prs
      - generated
      - ci
    default: all
    description: which stale surfaces to audit
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
---

Use `audits` to check the requested maintenance surfaces on the default branch. Report first and get approval before publishing changes or closing items.
