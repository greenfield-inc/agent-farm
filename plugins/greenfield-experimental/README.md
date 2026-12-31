# greenfield-experimental

Software work with almost no process. A lead agrees the simplest version with you, hands it to one builder, has it checked when a mistake would hurt, and brings back a pull request that is ready for you to merge. The plugin ships four versions of that lead so you can compare them. For the full planner, implementer and reviewer workflow, use [greenfield](../greenfield/README.md).

## Install and run

```sh
agent-farm plugin install greenfield-experimental
agent-farm run greenfield-experimental/lead --directory /path/to/project
agent-farm run greenfield-experimental/lead-v3 --directory /path/to/project
agent-farm run greenfield-experimental/lead-neon --directory /path/to/project
agent-farm run greenfield-experimental/apex-hybrid --directory /path/to/project
agent-farm run greenfield-experimental/apex-hybrid:ds-abliterated --directory /path/to/project
agent-farm run greenfield-experimental/apex-hybrid:ds-free --directory /path/to/project
agent-farm run greenfield-experimental/apex-hybrid:kimi-abliterated --directory /path/to/project
agent-farm run greenfield-experimental/ds-funnel --directory /path/to/project
agent-farm run greenfield-experimental/loop-director --directory /path/to/project
agent-farm run greenfield-experimental/loop-director:codex --directory /path/to/project
```

Add `--message "Let people invite teammates by text"` to start with a request.

## Profiles

| Profile | Title | Model | How it differs |
| --- | --- | --- | --- |
| `lead` | Lead v5 (Opus) | Claude Opus 5.6 medium | Writes the failure cases down before the build, asks the builder to prove its tests catch at least three deliberate faults, and allows one fix round before a final check |
| `lead-v3` | Lead v3 (Opus) | Claude Opus 5.6 medium | Has the builder and checker exchange evidence on one shared board, for up to three rounds, until nothing blocks |
| `lead-neon` | Lead v5 (Neon) | Gemini 4 Neon high, on Antigravity | The v5 instructions on a different lead model |
| `apex-hybrid` (`:neon` default, `:ds-abliterated`, `:ds-free`, `:kimi-abliterated`) | Apex Hybrid (Neon) | Gemini 4 Neon high (`:neon`), Boundless abliterated DeepSeek (`:ds-abliterated`, `:ds-free`), or Boundless abliterated Kimi K3.1 Pro 2.8T (`:kimi-abliterated`) | Uses DeepSeek Flash, Kimi and Coral workers for 8-track research, 4-way build tournaments and Pass-0 review, then Astra/Opus (`:neon`, `:ds-abliterated`, `:kimi-abliterated`) or Coral/Kimi (`:ds-abliterated` / `:kimi-abliterated` fully abliterated, `:ds-free` 100% $0 end-to-end) curation |
| `ds-funnel` | DS-Flash Funnel + Curate (Neon) | Gemini 4 Neon high | Deterministic 3-stage `$0` funnel: 4-way Boundless DeepSeek Flash tournament -> 1x Astra High audit -> 1x Opus High polish & walkthrough (~31% lower paid spend, `#2` across 3 repos) |
| `loop-director` (`:neon` default, `:codex`) | Loop Director (Neon) | Gemini 4 Neon high (`:neon`) or GPT-6.3 Astra high (`:codex`) | Forges problem-first 10x `LOOP_SPEC.md` (`loop-forge`) with capability-routed Phase 0 study (Astra browser/video or `$0` DS swarm), runs persistent 8h+ marathons or multi-arm Astra+Neon+Opus+DS tournaments, and steers via fresh-context `dream` checkpoints |

## Benchmark results and which experimental profile to pick

In our 24-run, 3-repository blind benchmark (Next.js/Redis, Node CLI, and a Go HIPAA backend, judged blind by Opus 5.6, GPT-6.3 Astra High, and Gemini 4 Neon High), two experimental profiles finished directly behind `#1 greenfield/orchestrator:neon` (`85.8`) and ahead of the `v0.1.5` baseline (`75.9`):

![Agent Farm 24-Run 3-Repo Blind Benchmark Scoreboard](../../docs/assets/profile-benchmark-scoreboard.svg)

| Profile | Reach for this when... | Verified benchmark result |
| --- | --- | --- |
| `greenfield-experimental/ds-funnel` | **High-volume features and saving frontier quota.** You want 4 `$0` DeepSeek Flash builders racing in parallel, then 1x Astra High audit and 1x Opus High polish. | **`#2` overall (`80.6`)**, `+4.7` over `0.1.5`, `3/3` pass, **`$7.78` paid (`-31%`)**, **`84%` of output tokens free**, `66m` avg. Adding 1x Astra + 1x Opus curation lifted raw `$0` DS-Flash (`61.6`) by **`+19.0` points**. |
| `greenfield-experimental/lead-v3` | **Fast Go, dense backend, or scoped refactors** where tight code precision matters more than long HTML walkthroughs. | **`#3` overall (`77.9`)**, **`#1` on Go (`80.7`)**, `3/3` pass, **fastest average (`43m`)**, lowest output tokens (`115.8K`), **`$8.68` paid (`-23%`)**. |
| `greenfield-experimental/loop-director` | **Open-ended 8h+ marathons and performance hunts** with measurable latency, throughput, or quality oracles. | Validated across 4 real dogfoods, shipping compiler cold-start wins and production UX/performance PRs with zero oracle tampering (`check-dream-telemetry.mjs`). |
| `apex-hybrid` / `lead-neon` / `lead` | **Research comparisons and ablations.** | `apex-hybrid` (`73.2`, `$8.10`, `42m`) and `lead-neon` (`72.7`, `$7.04`, `42m`) passed `3/3` cleanly but trailed `ds-funnel` (`80.6`) and `lead-v3` (`77.9`). Reach for `ds-funnel` or `lead-v3` first. |

## Agents

`lead`, `lead-v3` and `lead-neon` start the same agents, each through a launch link:

| Agent | Model | Does |
| --- | --- | --- |
| `designer` / `designer:codex` | Opus 5.6 high / Astra 6.3 high | Draws a screen on the real product until you approve it |
| `builder` | Opus 5.6 medium | Builds one agreed change into one pull request and proves it works |
| `checker` / `checker:claude` | Astra 6.3 high / Opus 5.6 high | Runs and reads one finished pull request and changes nothing |

`lead-neon` and `apex-hybrid` need the Antigravity CLI. The default `checker` needs Codex; without it, the lead uses `checker:claude`.

`apex-hybrid` (`:neon`, `:ds-abliterated`, `:ds-free`, `:kimi-abliterated`) adds these agents of its own (`:neon`, `:ds-abliterated`, and `:kimi-abliterated` also link `designer` and `checker` with `:opencode` available):

| Agent | Model | Does |
| --- | --- | --- |
| `builder` (`apex-builder`: `:claude` default, `:codex`, `:opencode`; `apex-builder-abliterated`: `:opencode` default, `:claude`, `:codex`) | Opus 5.6 high / Astra 6.3 high / Boundless abliterated DeepSeek | Builds one change, or finishes a tournament's winning patch, and proves its tests catch at least three deliberate faults |
| `curator-astra` | Astra 6.3 high | Audits the diff and the first-pass review, and keeps only findings it can prove |
| `curator-opus` | Opus 5.6 high | Turns those findings into one short fix list |
| `curator-coral` | Coral abliterated DeepSeek (1-slot) | Audits the diff and first-pass review on Coral for `:ds-abliterated`, `:ds-free`, and `:kimi-abliterated` |
| `curator-kimi` | Boundless abliterated Kimi K3.1 Pro (1M, 2.8T) | Dense multi-file curation and cut pass for `:ds-abliterated`, `:ds-free`, and `:kimi-abliterated` |
| `checker:opencode` (`checker-ds`) | Boundless abliterated Kimi K3.1 Pro (1M, 2.8T) | Runs and reads one finished PR once on abliterated Kimi ($0 checker for `:ds-free`, `:ds-abliterated`, and `:kimi-abliterated`) |
| `cold-reader` (`apex-cold-reader` / `apex-cold-reader-ds`) | Gemini 4 Neon high (`:neon`) / DeepSeek Flash (`:ds-abliterated`, `:ds-free`, `:kimi-abliterated`) | Reads each PR description, plan and page with no background and reports what is unclear |

`loop-director` (`:neon` default, `:codex`) adds loop-forging, multi-arm execution, and dreaming agents:

| Agent | Model | Does |
| --- | --- | --- |
| `loop-scout-astra` | GPT-6.3 Astra high | Phase 0 video, gameplay, and live-UI browser researcher producing `study-notes/` before coding starts |
| `loop-runner` (`:codex` default, `:agy`, `:claude`, `:opencode`) | Astra `xhigh` / Neon `high` / Opus `high` / Boundless abliterated DeepSeek | Runs a forged `LOOP_SPEC.md` persistently in an isolated worktree (single marathon or multi-arm tournament) |
| `dreamer` / `dreamer-ds` | Gemini 4 Neon high / Coral abliterated DeepSeek (`$0`, 1-slot) | Fresh-context read-only Dream checkpoints emitting `DREAM_DECISION.json` (`KEEP_PUSHING`, `ESCALATE_ASPIRATION`, `PIVOT_OR_PRUNE`, `STOP_AND_SHIP`, or `HALT_ORACLE_TAMPERED`) |

## DeepSeek and Coral workers

`apex-hybrid` can run up to eight DeepSeek Flash and two Coral workers at once. They need the OpenCode CLI, a Boundless key, a Coral key, and `SWARM_SECRETS_CLI` set to a program that hands over those keys. Without them, the lead skips the swarm and uses its builder, curators and checker. **These workers send the source they read to Boundless and Coral.** The [`deepseek-swarm` skill](skills/deepseek-swarm/SKILL.md) has the setup and commands.

## Brief check

Each lead checks a brief before sending it to an agent. You can run the same check from this folder:

```sh
node skills/ready/scripts/check-goal-loop-brief.mjs brief.md /path/to/project --max-words 350
```

It exits 0 when the brief passes, 1 with a list of problems, and 2 when it can't read the brief or the options. A brief passes when:

- it has the sections `Verbatim request`, `Single crux`, `Verified references` and `Stop condition`, and every line of the request starts with `>`
- outside the request, it stays under the word limit and has no fenced code, em dash or run of capitals
- every path in backticks under `Verified references` exists in the project

## Loop Forge and Dream checks

`loop-director` bundles two deterministic checks:

```sh
node skills/loop-forge/scripts/check-loop-spec.mjs LOOP_SPEC.md /path/to/project
node skills/dream/scripts/check-dream-telemetry.mjs /path/to/worktree --base origin/main --results results.tsv --oracle tests/oracle.mjs
```

Ask a lead how it works, or open [the guide](skills/guide/assets/guide.html), for worked examples.
