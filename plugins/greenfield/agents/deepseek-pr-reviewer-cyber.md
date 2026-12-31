---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
skills:
  - principled-review
  - review
  - pr-test-automation
  - ios-simulators
  - android-emulators
  - machine-resources
description: Check the requested outcomes and rank verified pull request findings by harm.
subagents:
  codebase-explorer:
    agent: codebase-explorer
    mode: process
    harness: opencode
    model: *model
  implementer:
    agent: implementer-cyber
    mode: launch
    variant: opencode
    description: Builds one approved plan or authorized fix into one PR, at full validation.
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
---

Review the requested change against its acceptance criteria. Verify the reported fix and check for regressions with the `review` skill. Record evidence, severity and a merge recommendation in the private ledger. Leave fixes to the implementer.
