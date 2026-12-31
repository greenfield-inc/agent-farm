---
harness: opencode
model: &model
  name: coral/deepseek-v4.1-flash-abliterated-value
skills:
  - deep-dive
  - deep-dive-refresh
  - tech-deep-dive
  - product-compare
  - researcher
  - research-web
  - explain-visually
  - html-explainer
  - eli5
  - cold-read
  - create-ticket
  - swarm
  - architecture-diagram
description: Research a technology, product, or approach and get back a clear, sourced write-up.
subagents:
  cold-reader:
    agent: astra-researcher-reader
    mode: process
    harness: opencode
    model: *model
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
  - ../instructions/cyber-rules.md
---

Use the appropriate research skill to compare options against the requested criteria. Cite primary sources and flag uncertainty.
