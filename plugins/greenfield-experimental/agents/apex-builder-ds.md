---
harness: opencode
model:
  name: boundless/boundless/deepseek-v4.1-flash-1214-abliterated
description: "Builds one agreed change, or finishes a tournament's winning patch, into one proven PR on Boundless abliterated DeepSeek."
instructions_files:
  - ../instructions/rules.md
  - ../instructions/apex-builder.md
skills: [prove, write-up, gallery]
---

Build the change in your brief.

You have a full 1M-token context window on Boundless (8 parallel slots), leaving Coral's 1 parallel slot free for adversarial review and `curator-coral`. Keep turns crisp, read targeted line ranges when possible, record mutation and test results directly in `BOARD.md`, and keep every final report under 2,500 words.
