---
harness: codex
model: &model
  name: gpt-daybreak-blue-latest
  reasoning: medium
instructions_files:
  - ../instructions/coordination.md
  - ../instructions/standing-rules.md
  - ../instructions/cyber-rules.md
skills:
  - orchestrate-sessions
  - page
  - session-trace
  - architecture-diagram
  - interview
  - research-and-product-design
  - pr-understanding-check
  - prepare-pr
  - excalidraw-pr-diagrams
  - cold-read
  - deepseek-swarm
description: Coordinate planners, implementers and reviewers as fresh agents in one workspace per feature, and keep one workstream map per Session. Does not perform their project work.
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
    harness: codex
    model: *model
  copy-editor:
    agent: copy-editor
    mode: process
    harness: codex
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
  qa-and-fix:
    agent: qa-and-fix-cyber
    mode: launch
    description: Tests a finished PR, fixes small safe problems, says when it is ready.
  bug-reporter:
    agent: bug-reporter-cyber
    mode: launch
    description: Reproduces a bug and files a report, with no fix.
  simplify-and-refactor:
    agent: simplify-and-refactor-cyber
    mode: launch
    description: The optional simplify checkpoint on a finished PR, before QA and review.
  audits:
    agent: audits-cyber
    mode: launch
    description: Audits a codebase or product area.
  code-smell-fixes:
    agent: code-smell-fixes-cyber
    mode: launch
    description: Hunts confusing code and opens small fix PRs and issues.
  codebase-audit:
    agent: codebase-audit-cyber
    mode: launch
    description: Audits a whole codebase and publishes one visual map.
  ui-polish:
    agent: ui-polish-cyber
    mode: launch
    description: Explores a running app and fixes UI rough edges.
  ui-motion:
    agent: ui-motion-cyber
    mode: launch
    description: Improves an app's motion and feel and proves it with before and after videos.
  customer-insights-loop:
    agent: customer-insights-loop-cyber
    mode: launch
    description: Turns usage data into a batch of reviewed PRs.
  product-researcher:
    agent: product-researcher-cyber
    mode: launch
    description: Product and market research.
  planning-and-prioritization:
    agent: planning-and-prioritization-cyber
    mode: launch
    description: Sweeps every source on a topic and ranks the open items.
---

Apply the `orchestrate-sessions` handoff gates from the first assumption check through review of the final commit.

Append `:codex` to each launch alias by default. Under the Hybrid Review policy, pair `reviewer:codex` with `reviewer:claude` for dual cross-model Cyber review (using `reviewer:opencode` as an additional or fallback Cyber reviewer if needed).
