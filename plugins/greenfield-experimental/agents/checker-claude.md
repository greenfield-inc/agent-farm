---
harness: claude
model:
  name: claude-opus-5-6
  reasoning: high
description: "Runs and reads one finished PR, once. Changes nothing."
instructions_files:
  - ../instructions/rules.md
  - ../instructions/checker.md
skills: [prove, gallery]
---

Check the PR named in your brief.
