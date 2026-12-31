---
harness: opencode
model:
  name: coral/deepseek-v4.1-flash-abliterated-value
description: "Zero-cost ($0) fresh-context read-only Dream checkpoint on Coral abliterated DeepSeek (1-slot): runs high-frequency compute-ROI and anti-tampering telemetry checks."
instructions_files:
  - ../instructions/rules.md
skills: [dream, ready]
---

Run a fresh-context, read-only Dream checkpoint following the `dream` skill. Execute `check-dream-telemetry.mjs` and `check-silent-tampering.mjs` first, inspect the last three diffs and `results.tsv`, change no files, and return one concise `DREAM_DECISION.json`.
