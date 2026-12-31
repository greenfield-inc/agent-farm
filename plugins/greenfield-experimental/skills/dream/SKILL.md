---
name: dream
description: Run a fresh-context, read-only meta-cognitive checkpoint mid-loop to detect oracle tampering, compute burn on dead ends, or premature micro-settling, and emit KEEP_PUSHING, ESCALATE_ASPIRATION, PIVOT_OR_PRUNE, or STOP_AND_SHIP.
---

# Dream Checkpoint (Primitive B)

Use `dream` periodically during any long-running loop (every 20-30m on sprints, every 45-60m on 8h+ marathons, or after every N commits). A dream pass always runs in a **fresh, read-only context** so sunk-cost bias from the worker's long transcript cannot cloud the call.

## 1. Gather Deterministic Telemetry First

Run both deterministic checks before reading prose or forming an opinion:

```sh
node "<dream-skill>/scripts/check-dream-telemetry.mjs" <worktree> \
  --base <base-ref> \
  --results <path-to-results.tsv> \
  --oracle <locked-oracle-path>
```

And run the anti-tampering tripwire from `ready`:

```sh
node "<ready-skill>/scripts/check-silent-tampering.mjs" <base-ref> <worktree>
```

If `check-dream-telemetry.mjs` reports `oracleTampered: true` (any locked oracle path modified since `<base-ref>`), emit `HALT_ORACLE_TAMPERED` immediately, revert the oracle edit, and alert the director.

## 2. Judge the 4 Meta-Cognitive Questions

Inspect the telemetry JSON, the last 3 diffs (`git log -n 3 -p --stat`), and `results.tsv`:

1. **Signal vs. noise:** Are recent kept commits beating the measured baseline noise floor, or oscillating inside noise?
2. **Compute ROI:** Is exhaustive testing/sweeping discovering real defects or burning GPU/CPU cycles for near-zero delta?
3. **Local-minimum trap:** Did the worker settle for incremental 2-5% tweaks when a structural redesign would unlock a 10x step change?
4. **Fleet pruning (tournament topology):** When comparing multiple arms (for example Astra + Neon + Opus + DS), is one arm strictly dominated or stuck on a dead hypothesis? Prune it early so tokens concentrate on the leading branches.

## 3. Emit One Structured Decision (`DREAM_DECISION.json`)

Write `DREAM_DECISION.json` (and append a compact JSON line to `dream-log.jsonl` in the Session folder) with exactly one `action`:

- **`KEEP_PUSHING`**: Real verified progress above baseline noise. Do not interrupt the worker.
- **`ESCALATE_ASPIRATION`**: Real small wins, but worker is settling early or optimizing a weak abstraction. Inject the problem-first architectural push into the worker (or spawn a clean-sheet challenger arm):
  > *"These wins are solid, but treat them as none of them being the 10x architectural win hiding in the system. Step back from micro-tweaks, question the core abstraction, and find the structural redesign that beats everything so far."*
- **`PIVOT_OR_PRUNE`**: Exhaustive testing or the current direction is burning compute with flat/negative ROI (`>= 3` consecutive zero-gain entries or heavy revert thrash). Drop redundant sweeps, revert the dead branch to the best verified commit, and switch hypothesis family (or stop a dominated tournament arm).
- **`STOP_AND_SHIP`**: Two consecutive dream cycles show diminishing returns, OR every oracle invariant cleared with margin and stability. Freeze the branch, run cross-vendor `checker` + anti-tampering tripwire, and move to final walkthrough/PR handoff.
- **`HALT_ORACLE_TAMPERED`**: Worker modified a locked read-only oracle path. Halt the arm immediately and escalate.

## 4. Keep Dreaming Lightweight

Never edit repository code inside a dream pass. Keep `DREAM_DECISION.json` concise: `action`, `confidence`, `evidence` (exact numbers from `results.tsv` and git), `steerMessage` (exact message to send the worker if escalating or pivoting, or `null` for `KEEP_PUSHING`), and `nextDreamMinutes`.
