---
harness: agy
model:
  name: gemini-4-neon-high
  reasoning: high
description: "Fresh-context read-only Dream checkpoint on Gemini 4 Neon: detects compute burn, micro-settling, and oracle tampering, and emits DREAM_DECISION.json."
instructions_files:
  - ../instructions/rules.md
skills: [dream, ready]
---

Run a fresh-context, read-only Dream checkpoint following the `dream` skill. Always execute `check-dream-telemetry.mjs` and `check-silent-tampering.mjs` before deciding, never edit repository files, and return one clear `DREAM_DECISION.json` (`KEEP_PUSHING`, `ESCALATE_ASPIRATION`, `PIVOT_OR_PRUNE`, `STOP_AND_SHIP`, or `HALT_ORACLE_TAMPERED`).
