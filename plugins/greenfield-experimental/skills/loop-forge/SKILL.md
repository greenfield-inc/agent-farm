---
name: loop-forge
description: Turn an open-ended goal into a problem-first, ambition-anchored, read-only-oracle LOOP_SPEC.md with capability-routed Phase 0 study and a cross-vendor cold-read gate before launching long-running or multi-arm loops.
---

# Loop Forge (Primitive A)

Use `loop-forge` before launching any open-ended, multi-hour, or autonomous hill-climbing loop (games, simulators, performance hunts, UI overhauls, systems hardening, or autoresearch). Never send a raw prompt like "make it faster" or "make this game better" straight into a long run.

## 1. Practice What You Preach: Prior-Art Loop Research Before Forging

Before drafting `LOOP_SPEC.md`, run genuine prior-art research so the very first loop inherits proven convergence mechanics instead of reinventing them from memory:

1. **Mine `awesome-loops` first:** Read `parsakhaz/awesome-loops` (local checkout if present, or via GitHub): inspect `catalog.json`, `patterns/anatomy-of-a-loop.md`, `meta/loop-hunter.md`, and the matching category file under `loops/` (for example `01-delusional-mega-prompts.md`, `02-performance-swarms.md`, `04-verification-and-security.md`, `05-autoresearch-and-science.md`). Pull every proven oracle pattern, noise-floor rule, and fatal-failure-mode guardrail that applies to this domain.
2. **Hunt fresh outside loops via signed-in Pane browser (X + Grok) and search dorking:**
   - Dispatch **`loop-scout-astra`** (GPT-6.3 Astra High) with the logged-in **Pane browser** (`runpane browser open`, always closing tabs cleanly via `runpane browser close` when done) to run targeted X advanced dorks (`"loops I run"`, `"while I slept"`, `"10x"`, `"oracle"`, domain keywords + `min_faves`), escalating **Grok** sweeps for recent practitioner loops and negative results, and quote-tweet/reply walks (including screenshot-only prompts).
   - Run **Google / web search dorking** and **GitHub code/gist/PR forensics** (`site:github.com`, `site:gist.github.com`, `filename:program.md`, `filename:GOAL.md`, `arxiv.org`, engineering postmortems, HN/Reddit threads) for the exact target domain (games, WebGL, DSP, runtime perf, CAD/chips, compilers, security defense, or autoresearch).
   - Fan out public non-authenticated web/repo/GitHub tracks across `$0` `deepseek-swarm` workers while keeping signed-in browser OSINT (X, Grok, YouTube) on `loop-scout-astra`.
3. **Record receipts in `study-notes/prior-art.md`:** Log exact URLs/sources found, which convergence mechanisms and oracles you are adopting into `LOOP_SPEC.md`, and which failure modes (noise keeping, reward hacking, unbounded spend, context rot) you are explicitly guarding against.

## 2. Classify the Loop on 4 Axes

Record the four axes at the top of `LOOP_SPEC.md` so study depth, worker routing, and dream cadence scale automatically:

1. **Horizon:**
   - `sprint` (1-2h): minimum 10-15 minutes of Phase 0 study; dream every 20-30 minutes.
   - `shift` (4h): minimum 30 minutes of Phase 0 study; dream every 45 minutes.
   - `marathon` (8h+): minimum 60 minutes of Phase 0 study before writing line 1 of production code; dream every 45-60 minutes.
2. **Modality (Capability-Routed Study & Execution):**
   - `video-visual` (games, 3D/WebGL, physics/feel recreations, animations, reference YouTube gameplay): route Phase 0 study to **`loop-scout-astra` (GPT-6.3 Astra High)** using the Pane browser and visual understanding so it actually watches videos, plays live builds, and logs timestamped mechanics/audio/framing notes in `study-notes/`. Default execution arm: **`loop-runner:codex` (GPT-6.3 Astra `xhigh` persistent)**, optionally joined by `:agy` (Neon) and `:claude` (Opus) in tournament mode.
   - `ui-browser` (product UX, interactive web flows, responsive visual quality): route Phase 0 live-app capture to `loop-scout-astra` (Pane browser) + optional `$0` `deepseek-swarm` codebase map.
   - `code-perf` (`10WH` runtime speedups, memory/bundle/query optimization): route Phase 0 profiling to `$0` `deepseek-swarm` (8 parallel tracks across Boundless DeepSeek Flash + Coral Abliterated) + Neon architectural synthesis.
   - `systems-correctness` (CLI, compilers, race/soak testing, migrations, protocol parity): route Phase 0 failure mapping to `$0` `deepseek-swarm` + Opus/Astra synthesis.
   - `research-audit` (defensive security audits, forensic sweeps, literature/catalog loops): route Phase 0 sweeps to `$0` Boundless/Coral Abliterated DeepSeek + cross-vendor proof auditing.
3. **Oracle Class (Read-Only & Non-Gameable):**
   - Replace subjective vibes ("take 5 screenshots and grade 9/10") with deterministic or blind physical/numeric oracles:
     - *Games/simulators:* physics replay invariants, DSP audio clipping/balance, multi-FOV camera pose sweeps, frame-time p95/p99, multi-hundred-match simulation stats, and blind comparison against reference footage.
     - *Performance:* reproducible benchmark harness with a measured **10x unchanged-baseline noise floor**; keep a change only if it beats the best by more than the noise floor.
     - *UI/product:* Playwright E2E journeys, viewport/click-interception matrices, and matched light/dark screenshot galleries.
     - *Systems/correctness:* differential tests, race/soak suites, and deliberate mutation checks.
4. **Topology:**
   - `single`: one persistent runner on the best-fit model for the modality (`loop-runner:codex` for 8h+ video/visual marathons, `:claude` for deep refactors, `:agy` for wide architectural exploration).
   - `tournament`: launch the exact same `LOOP_SPEC.md` across isolated worktrees (for example `loop-runner:codex` + `loop-runner:agy` + `loop-runner:claude`, plus optional `$0` `loop-runner:opencode`), dream across all arms in parallel, prune dead ends early, and keep (or synthesize from) the strongest verified winner.

## 3. Draft `LOOP_SPEC.md` (Problem-First + Honest-Null Ambition)

Write `LOOP_SPEC.md` outside the repository (or in the Session folder) with these exact six headings:

- `## Verbatim goal`: every line blockquoted (`>`), preserving the person's exact request.
- `## Horizon & modality`: explicit horizon (`sprint` / `shift` / `marathon`), study floor in minutes, modality, and topology (`single` / `tournament`).
- `## Problem & 10x aspiration`: hand the worker the **problem**, not a prescribed patch list. Use expert-anchored architectural framing (for example, *"treat the codebase as if a 10x architectural win is hiding in it; delete weak abstractions and rebuild from first principles instead of settling for 5% micro-patches"*). For games/media, state the spirit-over-clone contract (100% original art/maps/audio capturing the exact tactile feel).
- `## Phase 0 study contract`: concrete artifacts that must be written to `study-notes/` covering BOTH **prior-art loop research** (`study-notes/prior-art.md` from `awesome-loops`, signed-in Pane browser X/Grok sweeps, Google/GitHub dorking) AND **target study** (timestamped YouTube/gameplay notes, profiler traces, call graphs, or live UI captures), plus the minimum study duration before line 1 of production code.
- `## Read-only oracle & falsification`:
  - Exact read-only oracle path(s) and command(s) (never editable by the worker; checked on every dream pass).
  - Baseline noise-floor procedure (run unchanged baseline repeatedly before trusting noisy improvements).
  - **Deliberate break-on-purpose check:** mutate a scratch copy on purpose first and confirm the oracle fails; if it still passes, fix the oracle before starting the loop.
  - **Honest-null clause:** explicitly state that reporting *"no 10x win exists on this path"* with real measurements is a valid pass, while editing, weakening, or bypassing the oracle is an instant fail.
- `## Dream cadence & hard stop`:
  - Dream interval (minutes or commits) and `results.tsv` logging format (`timestamp\tcommit\tmetric\tdelta\tstatus\tnote`).
  - Hard external cap (max hours and/or max rounds).
  - Human approval gate before any merge, deploy, publish, purchase, or live-system mutation.

## 4. Gate Before Launch (Deterministic + Cross-Vendor Cold Read)

1. Run the deterministic validator:
   ```sh
   node "<loop-forge-skill>/scripts/check-loop-spec.mjs" <path-to-LOOP_SPEC.md> [repo-root]
   ```
   Fix every reported error until it exits `0`.
2. Send **only** `LOOP_SPEC.md` to `cold-reader` (opposite model family from the drafter) to spot hidden loopholes, ambiguous success bars, or gameable metrics. Fix what it finds.
3. Only after both gates pass, launch Phase 0 study and the execution arm(s). Never skip the validator or cold read.
