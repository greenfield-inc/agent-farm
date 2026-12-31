# greenfield

Greenfield ships five profiles, Orchestrator, Orchestrator (Cyber), Autonomous, Business and SEO, and the agents they link to. Plan with a high-level cover sheet, then let one implementer build it. In the standard Orchestrator, you pick the implementer's model when you launch it: Claude Opus 5.6 by default, or GPT-6.3 Astra on Codex. The implementer opens a draft pull request and watches it until checks are green. `greenfield/reviewer` reviews finished pull requests separately, and the implementer makes the fixes.

`greenfield` is the default plugin: `agent-farm init` and a bare `agent-farm plugin install` install it.

For a one-page visual map of how work is routed, open [index.html](index.html). It's also on Grain: [view the guide](https://rungrain.com/share/49gtyr7fi7hm75n71itmmlgl).

<img alt="Greenfield map: how work moves through the planner, bug-reporter and implementer, with your steps in green" src="../../docs/assets/guides/greenfield-map.png">

## Profiles

A profile is what you start a Session with. Greenfield has five, each with a title, a description and a photo (`profiles/*.svg`), and variants where multiple harnesses exist:

| Profile | Title | Entry model | What it does |
| --- | --- | --- | --- |
| `orchestrator-cyber` | Orchestrator (Cyber) | CVP Mythos / GPT Daybreak / DeepSeek | [Authorized security work](#orchestrator-cyber) (vulnerability hunting, red-team PoC repro, hardening, and remediation) with Cyber models across the team. |
| `orchestrator` (`orchestrator:claude`) / `orchestrator:codex` / `orchestrator:neon` | Orchestrator | Opus 5.6 medium / Astra 6.3 medium / Gemini 4 Neon high (experimental) | Software work: coordinates features, one workspace each, with every role a fresh agent in it. When a feature is ready for review, it offers an optional `pr-understanding-check`. See [Orchestration](#orchestration) |
| `autonomous` (`autonomous:neon`) / `autonomous:opencode` / `autonomous:claude` / `autonomous:codex` | Autonomous | Gemini 4 Neon high / Kimi K3.1 Pro (Boundless failover) / Opus 5.6 medium / Astra 6.3 medium | Always-on 24/7 research, defense, QA and briefing fleet on Coral Bricks and Boundless, with Neon briefings and automatic quota failover to `autonomous:opencode` |
| `business` (`business:claude`) / `business:codex` | Business | Opus 5.6 high / Astra 6.3 high | Proposals, plans and memos, from research and discussion to a reviewed final draft, with native reviewers |
| `seo` | SEO | Opus 5.6 medium | Runs the SEO loop for a product or URL through the five SEO roles: checks access, takes due read-backs first, and hands back a reviewed ranked page, draft PRs and the next due date. Claude only. See [SEO loop](#seo-loop) |

Every other role is an agent that a profile links to. A profile's agent starts a linked agent with the one command Agent Farm puts at the top of its instructions, which carries `--parent`, and a name from the list under it; Agent Farm refuses a name the parent has no link for (see [Launch links](../../CONFIGURATION.md#launch-links)). `agent-farm profiles list --json` prints each profile's tree. The links:

| Agent | Linked from |
| --- | --- |
| `planner`, `implementer`, `reviewer` | orchestrator, seo, customer-insights-loop; `planner` also from planning-and-prioritization, `reviewer` from both implementers, `implementer` from both reviewers |
| `qa-and-fix`, `bug-reporter`, `simplify-and-refactor`, `audits`, `code-smell-fixes`, `codebase-audit`, `ui-polish`, `ui-motion`, `customer-insights-loop` | orchestrator |
| `product-researcher`, `planning-and-prioritization` | orchestrator, business |
| `seo-strategist`, `seo-writer`, `seo-reviewer`, `seo-measurer`, `seo-investigator` | seo; `seo-writer` also from seo-strategist, and `seo-strategist` and `seo-writer` from seo-reviewer |

All three standard orchestrator variants link the same 14 agents, plus their `advisor` and `copy-editor` process helpers (`orchestrator:neon` also adds `cold-reader` on Gemini 4 Neon). `autonomous` links `implementer`, `ui-polish` and `reviewer` for rare frontier escalation while delegating 24/7 work to its 7 OpenCode specialist process children (`abliterated-sec`, `x-grok-radar`, `personal-context-graph`, `prior-art-harvester`, `proof-auditor`, `live-qa-runner`, `fix-mechanic`).

## Benchmark results and which Greenfield profile to pick

Across our 24-run, 3-repository blind benchmark (Next.js/Redis, Node CLI, and a Go HIPAA backend, judged blind by Opus 5.6, GPT-6.3 Astra High, and Gemini 4 Neon High), `greenfield/orchestrator:neon` (`v0.1.13`) finished **`#1` overall at `85.8`** (`+9.9` over the `v0.1.5` baseline `75.9`, `3/3` pass, `#1` human walkthrough clarity at `10.4/15`) at the same `$11.37` average paid spend (`50m` avg).

![Agent Farm 24-Run 3-Repo Blind Benchmark Scoreboard](../../docs/assets/profile-benchmark-scoreboard.svg)

| Profile | Reach for this when... | Benchmark note |
| --- | --- | --- |
| `greenfield/orchestrator:neon` | **Default daily driver** for multi-PR features, UI work, and human-friendly walkthroughs. | **`#1` (`85.8`)**, `3/3` pass, `$11.37`, `50m`. Calm, low-spam chat UX and immune to Opus orchestrator silent tampering. |
| `greenfield/orchestrator:claude` | **Claude Code native lead** with the same `v0.1.13` Hybrid Astra + Opus High review and anti-tampering tripwire. | Shares `#1`'s two-reviewer architecture (which beat the legacy 15-finder fan-out by `+19.5` pts: `85.8` vs `66.3`). |
| `greenfield/orchestrator-cyber:claude` | **Authorized security coding**, red-team PoC reproduction, and complex vulnerability remediation. | Runs CVP Mythos 5.2 and GPT Daybreak across all Greenfield workers with dual cross-vendor review. |
| `greenfield/orchestrator-cyber:opencode` | **Zero-cost deep security audits** and forensic scans on authorized repos. | Ranked **`#1` (`88.0-89.7`)** on read-only defensive security audits using Coral Bricks + up to 8 parallel Boundless abliterated DeepSeek slots at `$0` frontier spend. |

**Why `v0.1.13` stayed without live orchestrator-seeded `BOARD.md` hints:** An overnight 3-repo A/B test (`0.1.14` vs `0.1.13`) showed that having the orchestrator pre-seed implementation details on a shared `BOARD.md` helped Go (`+3.3` pts) but dropped overall score `-8.0` pts (`76.7` vs `84.7`) because orchestrator implementation guesses propagated into worker code. Let the orchestrator own `WHAT` and acceptance criteria, and let fresh workers own `HOW`. For subscription-saving `$0` DeepSeek builds (`#2`, `-31%` paid cost), fast Go/backend loops (`#3`, `43m`), and 8h+ autonomous marathons (`loop-director`), see [greenfield-experimental](../greenfield-experimental/README.md).

## Agents

Each agent below also runs on its own, with no parent: `agent-farm run greenfield/<agent>[:claude|:codex]`. An agent with both versions is a variant set (`agents/<name>.yaml`); the others are single agents and take no suffix.

| Agent | Entry model | Role |
| --- | --- | --- |
| `planner` (`planner:claude`) / `planner:codex` | Opus 5.6 high / Astra 6.3 high | Discussion, brief/options when needed, then the approved cover sheet |
| `implementer` (`implementer:claude`) / `implementer:codex` | Opus 5.6 medium / Astra 6.3 medium | Builds a plan or a clear task with its skills, opens a draft PR, and watches it until checks are green. Under `:codex` its opt-in second opinion runs on Claude (cross-vendor) |
| `reviewer` (`reviewer:claude`) / `reviewer:codex` | Opus 5.6 high / Astra 6.3 high | Checks requested outcomes and ranks verified findings |
| `simplify-and-refactor` (`simplify-and-refactor:codex`) / `simplify-and-refactor:claude` | Astra 6.3 medium / Opus 5.6 medium | Asks whether an open pull request could be simpler, plans the cleanup, and applies only what you approve |
| `qa-and-fix` (`qa-and-fix:claude`) / `qa-and-fix:codex` | Opus 5.6 medium / Astra 6.3 medium | Tests a finished pull request and fixes small safe problems |
| `product-researcher` (`product-researcher:codex`) / `product-researcher:claude` | Astra 6.3 high / Opus 5.6 high | Sourced research write-ups |
| `audits` (`audits:claude`) / `audits:codex` | Opus 5.6 high / Astra 6.3 medium | Stale issues, pull requests and docs |
| `bug-reporter` (`bug-reporter:claude`) / `bug-reporter:codex` | Opus 5.6 high / Astra 6.3 medium | Reproduce and write a report without fixing code |
| `code-smell-fixes` | Sonnet 5.6 low | Hunts the whole codebase for confusing code with a Claude and a Codex finder swarm, writes a ranked report, and, unattended, opens fix PRs and files issues |
| `codebase-audit` | Opus 5.6 medium | Audits a whole codebase for polish and publishes one visual map: architecture, size and attention per part, polish scores, a timeline, your priorities checked against the code, and 25 verified quick wins plus 25 bigger investments. Changes nothing in the audited repository. See [Codebase audit](#codebase-audit) |
| `ui-polish` | Opus 5.6 medium | Explores a running app (web, Electron or native) like a picky designer, measures hover, focus, hit-area and motion defects with an in-page probe where it can, fixes them, and opens a draft PR with before and after screenshots |
| `ui-motion` | Opus 5.6 medium | Makes an app's motion and feel better on the real product (native, foldable, web or Electron) and proves it: drives it with real-finger gestures, records every moment before and after with slow-motion versions and measured latency, verifies frame by frame, offers concepts for launch and brand moments, and opens a draft PR with the clips |
| `planning-and-prioritization` | Opus 5.6 high | Sweeps every reachable source on a topic read-only, reconciles it against ground truth, ranks the open items by a key you choose, and ends with your decisions and a planner command per chosen item |
| `customer-insights-loop` | Opus 5.6 medium | Researches a product's own usage data, ranks directions with mockups and competitor context, settles your picks in one sitting, then coordinates a build per pick and hands back every PR with a merge order. Claude only. See [Customer insights loop](#customer-insights-loop) |
| `seo-strategist` | Opus 5.6 high | The SEO planner: foundations, the ranked page of 25 to 50 quick wins and 10 to 15 workstreams, page briefs with a fact ledger, cover sheets for site-code work |
| `seo-writer` | Opus 5.6 medium | Builds one picked brief into a draft PR with the page, its links, the indexing steps and the experiment record |
| `seo-reviewer` | Opus 5.6 high | Re-checks every claim on an SEO page or PR live, applies the corrections list, runs a cold read, and writes greenfield's findings |
| `seo-measurer` | Opus 5.6 high | Reads every shipped change against Search Console at 21 and 42 days with a control, writes the deep dive, and checks agent discovery and the answer panel |
| `seo-investigator` | Opus 5.6 high | Finds why one number dropped, read-only, with ranked hypotheses and the measurement that would settle it |

```sh
agent-farm plugin install
agent-farm run greenfield/orchestrator --directory /absolute/coordination
agent-farm run greenfield/planner --directory /path/to/project
agent-farm run greenfield/implementer --directory /path/to/project/worktrees/feature \
  --message "Implement the approved cover sheet at /absolute/path/to/bundle/cover-sheet.html."
agent-farm run greenfield/reviewer:codex --directory /path/to/project --message "Review PR #42"
```

For local development without installing:

```sh
pnpm build
node dist/cli.js plugin validate plugins/greenfield
node dist/cli.js run implementer --config-root plugins/greenfield --directory /path/to/project
```

## Options and complexity

Options include a short complexity statement covering added codebase complexity, likely bug risks, ongoing maintenance, and the feature requirements driving that cost. Present meaningful simplifications or deferrals with the user value lost, alongside implementation alternatives. Ground claims in known systems and label assumptions; do not invent numerical scores. Carry the chosen trade-off into the plan.

## Planning and the finish line

The planner retains the HTML `cover-sheet.html` in the existing work bundle. It contains the outcome, scope and exclusions, locked decisions, high-level architecture context, approved design, meaningful risks, and concise package approach notes: how the work will be implemented, systems reused or extended, new systems and why, schema/data changes or none, dependencies, and relevant checks. Use stacked package cards with visible outcomes and important risks, meaningful reuse/extend/new labels, and expandable approach notes on the same page. The narrative layout follows the approved Agent-started Grain setup sample. The implementer chooses concrete files, algorithms, and steps using repository patterns.

Every brief and plan cover sheet includes a linked table of contents and references to its other bundle files. Constraints and Non-goals occupy separate full-width sections stacked vertically, including on wide screens.

Keep the existing **How we will know it works** presentation: numbered journeys and whole-feature commands/suites, with observable outcomes and relevant prerequisites. No separate validation matrix or mandatory criterion IDs are needed. All requested behavior and approved visual states must be covered, including alternate entry paths when relevant. The planner records verification prerequisites and known blockers; it does not build a new harness as part of routine planning. The planner self-checks scope, approach, verification and presentation before marking the cover sheet ready for approval. Socrates remains earlier in options, before the direction is chosen; no separate agent reviews the plan.

The cover sheet is the only plan document; older plans are still accepted as input. Planning is ready when the product decisions are settled and the finish line is testable, with coding choices left to the implementer.

## Implementation

The implementer is the model on its own with a few house habits. Before each action it reads the applicable skills, guides and templates in full. For example, it reads `tdd` before changing behavior or tests, `quick-verify` before UI work or verification, and `prepare-pr` before opening or updating a PR. Other skills wait until their triggers fire. It is the only writer on its branch. Under an orchestrator it keeps the named status file current and reports through the host's report command. Every PR, however small, opens with an Excalidraw image right under its summary, hosted on the repository's `pr-assets` release (creating that release needs your go-ahead once per repository), followed by a link to the PR's own artifact: one page per PR, reused on every push, holding the image, QA media, reports and any post-mortem. A private repository's body says the image may not show for everyone and points to that page. The page stays in a local folder, and the PR says so, unless you ask to keep or share it.

The orchestrator owns acceptance. Each handoff carries the original request
and a short matrix of observable outcomes, checks and evidence. The
[handoff gates](skills/orchestrate-sessions/SKILL.md#handoff-gates) check
each brief and require the implementer to show which tests caught three
deliberate faults in a scratch copy. Both peers use the same `BOARD.md`. Each
reviewer checks it independently and probes external tools at runtime.
Reviews report the model and effort for the lead and each finder.
To change either, pass `--model` and `--reasoning`, as in
`agent-farm run greenfield/reviewer:claude --reasoning medium`,
or set [workspace models](../../CONFIGURATION.md#workspaces-and-repositories).
Each override applies to the lead and its finders.

The orchestrator picks the reviewers by size and risk (the Hybrid Review policy):

| Diff | Review |
| --- | --- |
| At most 10 files and 300 lines, with no concurrency, persistence, rate-limit, auth, PHI, external I/O or public-contract change | `reviewer:codex` (Astra 6.3 high) once |
| Everything else | `reviewer:codex` (Astra 6.3 high) and `reviewer:claude` (Opus 5.6 high) in parallel; the orchestrator merges their findings into one fix batch |

Above 35 hand-written files, or at any size for schema migrations, auth or PHI
changes, or cross-service concurrency, each reviewer starts 3 to 5 targeted
finders on its own model at low effort (Astra 6.3 or Opus 5.6, never Sonnet).
It reads every other diff itself with zero sub-agents. One reviewer then checks
the fixes in a focused follow-up.

Each fix round needs a failed requirement or regression, an expected improvement
and both a positive and a negative control. If no requirement improves and no
regression closes, the loop stops. The final report names unproved outcomes
and known gaps.

Review runs separately, through `greenfield/reviewer`, launched by you or by an orchestrator. Every review starts by sizing its range with the bundled `review-size.mjs` (`Size: small | standard | large because …`, then `Budget: N fix rounds`, 1, 2 or 3 by size): small runs 3 to 5 principles, standard up to 10, and large every relevant one; the reviewer may raise a size, never lower it. Principle 13 (security and PHI) runs on every review, each security or PHI finding names its source, sink and missing control; principle 9 also covers hot-path CPU, memory and latency. There is no separate checker: the review lead verifies every Must-Fix and Should-Fix itself (by repro, test or reading) before posting; one it can't verify is posted as Should-Fix marked "unverified", or dropped. With a cover sheet, Claims checks each of its journeys against the evidence. A rare problem (Reach: low: about 1 in 10,000 users or a very unusual state, from a real caller or config, not an invented one) blocks merge only in the few cases the reviewer's `CRITERIA.md` blocks at any reach, or when a repo or plan rule says so; a path an older app version still reaches is normal use. Every Must-Fix and Should-Fix carries what really reaches it, its fix size, options with the cheapest safe fix first, a decision (fix, mitigate or let go), `Scope: in | out` and `Approach/scope: no | yes`, and every review ends with `Mergeable as is: yes | no`. Launched by an orchestrator, the reviewer writes its findings file and posts one `COMMENT` review; Must-Fixes go to the implementer that owns the pull request with no question, common in-scope Should-Fixes go to it too, rare ones ride along in an open round or become PR notes, approach/scope and out-of-scope findings come to you, and a follow-up review looks for regressions in the lines the fix changed, then checks only the items sent. Run by hand, the reviewer saves its findings file and suggests its `implementer` link to fix them. Nothing merges without the person's word. Run standalone, or when you ask, the implementer can get a quick review (on Codex under `:codex`, otherwise on the other vendor's model) from its `second-opinion` child before calling a pull request done; under an orchestrator it leaves review to `greenfield/reviewer`.

`greenfield/simplify-and-refactor` is an optional pass between the implementer finishing and QA or review. It runs `refactor`: blind simple and deep analyses (with `principled-review` when you ask for it), merged into one plan. Analysis is read-only. It applies the plan only after you approve it, and only while no other worker is writing the branch, then has an adversary try to break the change. Applying changes the head, so QA and review run after it. The implementer has the same `refactor` skill for a quick simple pass on its own diff.

## Codebase audit

`greenfield/codebase-audit` audits a whole codebase and publishes one self-contained HTML map of it: an architecture map, size and recent attention per part, a 1 to 5 polish score per part, a timeline from the first commit to today, the priorities you name checked against the code, and 25 quick wins plus 25 bigger investments, each checked against the cited files. It reads a fresh scratch clone and changes nothing in the audited repository. Before starting it settles what feels unpolished to you, how many researchers to run (10 to 15 by default) and where to publish; it asks for whatever your starting message leaves out, so it needs you at the start. By default the map is a local HTML file opened beside you, or it goes to the document destination you or the workspace name. Opus 5.6 runs the audit, Sonnet 5.6 researchers read one slice each in parallel, and one Opus 5.6 curator picks and verifies the 50. One run starts 10 to 15 researchers and takes hours of agent time, so expect a large token bill. It needs `git` and `python3`; the page review step also needs `ffmpeg` and Google Chrome (set `CHROME` to its binary outside macOS).

```sh
agent-farm run greenfield/codebase-audit --directory /path/to/project \
  --message "Audit this repo. What feels unpolished to me: onboarding and settings."
```

## Children

| Child | Bound to | Model and task |
| --- | --- | --- |
| `explorer`, `cold-reader` | implementer | Sonnet 5.6 medium, native (Astra 6.3 medium under `:codex`); codebase facts and a fresh read of prose |
| `qa-and-verify` (agent `pr-qa`) | implementer | Astra 6.3 medium on both variants: process under `:claude`, native under `:codex`; a full QA pass on a finished pull request |
| `refactor`, `cold-reader` | simplify-and-refactor | Astra 6.3 medium under `:codex`; Opus 5.6 medium for `refactor` and Sonnet 5.6 medium for `cold-reader` under `:claude`; native. A fresh `refactor` runs each analysis, lens and adversarial pass |
| `second-opinion` (agent `pr-reviewer`) | implementer | Astra 6.3 medium under `:claude`, Opus 5.6 medium under `:codex`, process; an opt-in quick review with `review` |
| `finder`, `codex-finder` (agent `smell-finder`) | code-smell-fixes | Sonnet 5.6 low, native, one per lens; Astra 6.3 medium, process, one per pair of lenses. Read-only |
| `researcher` (agent `codebase-audit-researcher`), `curator` (agent `codebase-audit-curator`), `cold-reader` | codebase-audit | Sonnet 5.6 medium, native, one per research slice; Opus 5.6 medium, native, merges and verifies the 50 opportunities; Sonnet 5.6 medium, native, cold-reads the page. Read-only |
| `codebase-explorer` | reviewer, qa-and-fix, seo-reviewer | Targeted repository questions; a process child under `reviewer:claude` |
| business reviewers, `cold-reader` | business | Context, research adversary, spec and artifact reviewers (Astra 6.3 low for the spec and artifact reviewers under `:codex`) |
| `cold-reader` | seo-strategist, seo-writer, seo-reviewer, seo-measurer, seo-investigator | Sonnet 5.6 medium, native; a stranger's read of every page before the person sees it |
| `socrates` | planner | Astra 6.3 high (process under Claude planner, native under Codex planner); challenge unnecessary scope |
| `investigator`, `researcher` | planner, customer-insights-loop, seo-strategist, seo-investigator; `investigator` also under bug-reporter and seo-measurer, where the SEO roles call it `evidence-gatherer` | Opus 5.6 high (Astra 6.3 medium under Codex planner and Codex bug-reporter); bounded evidence questions |
| `qa` | bug-reporter | Opus 5.6 medium (Astra 6.3 medium under `:codex`); reproduce a bug in the app |
| `lane`, `reconciler` (agent `lane-researcher`) | planning-and-prioritization | Opus 5.6 medium and Opus 5.6 high, native; one read-only source per lane, then one pass that verifies and reconciles the lanes |
| `advisor` | orchestrator, customer-insights-loop, seo | Astra 6.3 high, process for independent judgment on taste, architecture, audio or technical risks |
| `copy-editor` | orchestrator | Astra 6.3 medium, process for user-facing text, PRs, releases and decision explanations |

Planners do not launch the implementer. When a cover sheet is approved, the planner gives the person the `agent-farm run greenfield/implementer` command; Agent Farm runs the default variant unless the command names another.

## Post-mortem and conversation viewer

Every bundle includes `trace.html`, emphasizing user/agent messages with tool calls collapsed. Capture only authorized task sessions and descendants; clearly report unavailable capture and incomplete snapshots. Link the trace from the hub and cover sheet. When something went wrong on a PR (a worker timed out, a permission was missing, a step crashed), the orchestrator writes a post-mortem after its review loop closes, with Issues hit and Issues to file, into the PR's own artifact, links it from the item's front page, and puts each proposed GitHub issue (repository and title) to you in one question, filing only on your yes. A PR that went cleanly says "no issues hit". Workers record what got in the way in their status file's `failure` and `attempts` fields. The HTML plan contains everything requiring user review; PLAN.md is never a required companion.

## Documents and destinations

One work item has one bundle: `index.html` (brief/hub), `options.html`, `cover-sheet.html`, `mockups/`, `explainers/`, `evidence/`, and `bundle.json`, as needed. The cover sheet is read by people, implementers, and reviewers. Use relative links and preserve the published identity on updates.

Finished pages are local: in the Session folder under an orchestrator, otherwise in `tmp/greenfield/<slug>/`, or at the path you give (in the conversation or as `docs`). An agent publishes a copy only when you ask to keep or share it, and uploads only the pages you name. The plugin names no destination service. The copy goes where you say, else where `docs` says, else to the destination the repository names in its committed `.agent-farm/workspace.yaml`. See `skills/page/references/bundle.md`.

An orchestrator passes the planner its source as `source` and a status JSON path as `parent`, and gives the implementer and reviewer the same in their starting message. Workers record stage, checks, evidence, assumptions and blockers there. A worker that needs the person writes a numbered `needs_you` block (Q-n, kind, title, a one- or two-sentence `why`, options with the recommended one first, files, and optionally a `summary` page); the orchestrator relays it labelled with the role and feature, with its files, records your answer as a D-n and sends `answer: Q-n → …` to that worker only. When the host already delivered the answer, the orchestrator keeps the D-n in its log and the worker cites the Q-n. When the host has its own question mechanism, agents ask and relay the way the host's injected instructions say, and Greenfield keeps only the `needs_you` block and the Q-n and D-n numbering: a host may build its question card from the worker's status file and let the orchestrator relay that card, and a worker the host lets ask for itself numbers nothing until the orchestrator records the answer and sends `recorded: Q-n → …`. Run by hand, workers ask you directly in the same shape. Legacy plans are inputs, not a requirement to generate new planning files. Trivial unplanned work retains the `no-plan` PR label.

## Skills and source layout

- `profiles/` holds the profiles and their SVG photos; `agents/` defines every agent, the variant sets (`*.yaml`), models, bindings, launch links and launch arguments.
- `instructions/` holds each shared rule once: `standing-rules.md` (every agent: documents, what needs asking, secrets, judgment), `worker-rules.md` (agents that do the work: when they are done, fixing findings, the status file, questions), `coordination.md` (orchestrators, read first), and the planner's two files. `orchestrate-sessions`' `references/no-host.md` is the fallback for launching, asking, waiting, showing pages and cleanup when the host gives no instructions.
- `plan` and its cover-sheet reference define the high-level handoff and “How we will know it works” section.
- `verify-app` and `prepare-pr` support the planner's small-fix route; `prepare-pr`, `babysit-pr` and `quick-verify` support the implementer.
- `ios-simulators` is the one home for iOS simulator QA (slim SimSlim simulators, one per agent or test shard, keeping only the services the journeys need), and `android-emulators` for Android emulator QA. `machine-resources` holds the rules for VMs, containers, sizing work to the machine and launching Chrome; the standing rules and both device skills point to it. `quick-verify`, `verify-app`, `pr-test-automation` and `ui-polish` point to both.
- `principled-review`, `review` and `pr-test-automation` support the reviewer and qa-and-fix; `principled-review` is shared with simplify-and-refactor.
- `refactor` (simple, deep and apply modes) supports simplify-and-refactor and the implementer.
- The research, business, SEO and audit skills support the agents and profiles of the same names, and `code-smell-fixes` with `smell-finder` (whose `CRITERIA.md` holds the 20 lenses) supports `code-smell-fixes`.
- `codebase-audit` supports `codebase-audit`: `scripts/metrics.py` measures size and git activity per part, `scripts/build.py` fills `assets/template.html` from six JSON files described in `references/data-contract.md`, `scripts/shoot.sh` screenshots the built page for review (it needs ffmpeg and Google Chrome, found at the macOS app path or the path in `CHROME`), and `references/research-briefs.md` holds the researchers' shared brief.
- `ui-polish` supports `ui-polish`: `scripts/probe.js` measures hover, focus, press, hit-area and transition defects in the page, and `references/` holds its lenses and motion bar, adapted from the sources in `THIRD_PARTY_NOTICES.md`.
- `ui-motion` supports `ui-motion` and the implementers: `scripts/` holds the capture harness (a real-finger injector for Android, run-time element lookup, a recorder that pads to wall-clock length, per-region change timing, before/after and option composers, and a deterministic renderer for concepts), and `references/` holds the motion principles, capture notes per platform (Android, iOS, macOS, web), the React Native rules and the traps that cost time the first time.
- `explain`, `brief`, `options`, `spike`, `ui-mockup`, and `page` support planning.
- `research-and-product-design` builds a feature's research packet and design rounds before its options and plan. The planners use it, and the orchestrators use it to run several features in parallel.
- `interview` makes the planner lead with structured questions and keep a decision log; `architecture-diagram` draws system and flow diagrams from a shared kit; `swarm` fans research and audits out to parallel read-only agents and reconciles what they find. The planner has all three, the implementer, audits and product-researcher get `swarm` (and the implementer and researchers `architecture-diagram`), and the orchestrator uses `interview` and `architecture-diagram` for decisions and its workstream map.
- `research-reconcile` supports planning-and-prioritization: saved lane prompts, a source registry with the account each source reads as, one shared JSON item record, a reconciler pass that checks systems of record against primary evidence before anything is ranked and proposes record fixes for the person to approve (it never writes them), and a ranked gap page. It reuses `swarm`, `interview` and `page`.
- `bug-intake`, `gather-evidence`, `research-web`, and `orchestrate-sessions` support the other agents.
- `customer-insights-loop` supports the agent of the same name, with references for correcting the numbers, the study and directions pages, and the handoff's merge train. The orchestrators and `customer-insights-loop` share their coordination rules from `instructions/coordination.md`.
- The SEO loop skills support the `seo` profile and the five `seo-*` roles: `seo-loop` (the orchestrator's steps, routing and the worked run), `seo-evidence` (the measured lessons by phase, the corrections list and the data-source traps, which every role reads), `growth-quick-wins` (ported from greenfield-inc/skills#187), `seo-page-brief`, `seo-experiments` (the `.seo/experiments/` record and `scripts/due.mjs`, which computes every due read from git), `seo-read-back`, `seo-answer-panel` (with `scripts/summarize-panel.mjs`), `seo-search-diagnosis` and `seo-claims-check`.
- `tdd` and `codebase-design` remain vendored unchanged from [mattpocock/skills](https://github.com/mattpocock/skills/tree/c55ee46073ed/skills/engineering/tdd), MIT; see `THIRD_PARTY_NOTICES.md`.
- `session-trace` supports requested trace artifacts; follow the session's explicit permission requirements for conversation capture/export.

Compare runs using the same approved feature, current-code validation, reviewer rubric, model/effort, costs, active elapsed time, and human intervention time. Record the resolved trace identity `greenfield/<profile or agent>[:<variant>]@<version>`; the earlier multi-worker benchmark is not the new workflow.

## Orchestrator (Cyber)

Run `agent-farm run greenfield/orchestrator-cyber` for authorized security engineering, vulnerability hunting, red-team PoC reproduction, hardening, and remediation on repositories you own or have authorization to test. You need access to the selected provider. Each lead selects its own Cyber variant for general workers by default while preserving cross-model dual review across available Cyber reviewers under the Hybrid Review policy. For a standalone worker, add `-cyber` to its name, for example `greenfield/implementer-cyber:codex`.

| Profile | Model |
| --- | --- |
| `greenfield/orchestrator-cyber:claude` (default) | CVP Mythos `claude-mythos-5-2` |
| `greenfield/orchestrator-cyber:codex` | GPT Daybreak `gpt-daybreak-blue-latest` |
| `greenfield/orchestrator-cyber:opencode` | Coral Bricks `coral/deepseek-v4.1-flash-abliterated-value` |

Claude and Codex use medium reasoning and high reasoning for review. Read-only DeepSeek research and review can pair two Coral slots with up to eight Boundless slots on `boundless/boundless/deepseek-v4.1-flash-1214-abliterated`.

The [Cyber rules](instructions/cyber-rules.md) take precedence over the standard workflow. Keep sensitive findings in a private local ledger. Staging and production require explicit authorization. Missing access stops the task.

## Orchestration

Run `agent-farm run greenfield/orchestrator:neon` to try Gemini 4 Neon on Antigravity, or `agent-farm run greenfield/autonomous` (default `:neon`, or `:opencode` on Boundless Kimi K3.1 Pro for zero-quota-limit failover) for always-on 24/7 research, defense, QA and briefing cycles.

Launch the Codex coordinator with `agent-farm run greenfield/orchestrator:codex --directory /absolute/coordination`. It starts `planner:codex` and `reviewer:codex` on Astra 6.3 high, and `implementer:codex`, `bug-reporter:codex`, `qa-and-fix:codex` and `simplify-and-refactor:codex` on Astra 6.3 medium. Larger or riskier diffs also get `reviewer:claude` on Opus 5.6 high. Explicit user model or variant overrides take precedence. `implementer:codex` keeps its cross-vendor second opinion (Opus 5.6). Codex bug intake uses Astra 6.3 medium for investigation and QA. Shared skills are reused. `greenfield/orchestrator` still defaults to Claude.

`greenfield/orchestrator` routes all work the same way: 1 feature = 1 branch = 1 workspace (one worktree); reviews, audits, fixes and QA for it run as fresh agents in that workspace, never in a new one. The host creates the feature's workspace once, with its first worker, and opens every later role in it, each started with the launch links' one shared command (which carries `--parent`) and the role's listed name:

1. `planner` writes the plan. Under an orchestrator, planners only plan.
2. After you approve it, `implementer` builds it, one implementer and one PR per plan unless the cover sheet marks packages as independently shippable. A clearly straightforward, authorized fix may skip the planner as `no-plan` work.
3. Optionally, when you turn it on, `simplify-and-refactor:codex` runs on each finished PR before QA and review, and applies only the plan you approve.
4. Every implementer runs full validation (CI, QA) when its work is done, a planned build, a quick fix or a tweak alike, and then its review starts on its own, without asking you. A cover sheet with `Human review: required` (the default when the plan changes UI) does not hold the agent review: it runs first, and the PR then waits for your own look before merge. Tweaks and quick fixes are committed to the PR and quick-verified with screenshots, and the review then covers the new commits. `reviewer:codex`, joined by `reviewer:claude` unless the diff is small and low-risk, reviews `<last reviewed head>...HEAD`; each posts one reconciled `COMMENT` review, without applying fixes. Must-Fixes go to the owning implementer with no question, common in-scope Should-Fixes go there too, approach/scope-flagged and out-of-scope findings come to you (re-plan, fix it here anyway, or accept), and a follow-up looks for regressions, then checks only the items sent. Each PR gets a fix-round budget from its size (small 1, standard 2, large 3) that QA and review fix rounds share, shown as "Fix rounds 1 of 2" on its card; the loop ends when a review says `Mergeable as is: yes`, and pauses to ask you (more rounds, re-plan, or accept) when the budget is spent with a Must-Fix open or a fix causes a new Must-Fix. Say "defer" or "skip review" for an item or the Session to run it `deferred` instead: local checks, quick-verify and push, with CI, QA and review waiting for your "ready". When you wrap up (type /wrap-up or say "wrap up"), the orchestrator first tells you about anything that needs attention, listing each PR with unreviewed commits, then archives every workspace that is safe to archive; the Session stays open for you to archive. A listed PR (one you deferred) stays open and unreviewed until you say "ready" for it, and the orchestrator never calls a PR mergeable while it has unreviewed commits. You can skip review, add checkpoints, or review each plan; the current policy shows on the map.

The orchestrator keeps one status page (the workstream map) per Session, drawn by a bundled renderer (`orchestrate-sessions/assets/status-page/render.mjs`, Node only) from a status JSON (`<Session folder>/.agent/status.json`) to `<Session folder>/session/index.html`. When the host shows it itself, the orchestrator leaves it there; otherwise it opens it beside you at the first dispatch. It leads with a short summary, the next step, one pointer saying how many questions wait for you in the host's question queue (or in the orchestrator's chat) with their Q-ids, never their wording, and tiles with a progress bar counted from the items. Then comes one card per item in flight with a rail of the steps the work actually took and its next step; clicking a card opens that item's own page (`session/items/<id>.html`), generated in the same run for every item, planned or not: what you asked for, what changes, where it stands, and a row each for its plan or task, PR, QA, review, worker, trace and post-mortem, with its siblings and a way back up. When the host gives a link to a question's card, each Q-id links it. Completed items move to Done and keep their page, decisions collect in Decisions, and the order of work appears with two or more items. Sources and Relevant links, grouped by kind of work, link every document, PR, review and reference the work produced or relied on. The orchestrator writes it when the host says to (otherwise at the Session's first working turn, even when nothing is dispatched), rewrites it after every ledger write, the page reloads itself every minute, and every progress message ends with "Next: …". The local file is the working copy and the one a host that shows the page displays. When you ask to keep or share pages, the orchestrator publishes the ones you name, and no others, to one private Session artifact in the Session's folder in the repository's document destination: `sessions/<Session name>` unless the workspace instructions give another rule, with the short id added only when that folder already holds another Session's status page. It updates that same artifact afterwards; if publishing fails, you see one line saying so. Before dispatching into a repository it resolves that repository's workspace instructions (`agent-farm inspect greenfield/<agent> --directory <repo>`) and passes the Session name and the settled Session folder to the worker. When a Session spans destinations, pages go only to the ones you ask for; a published map links to a short stub hub in each other destination you asked for. It collects a trace of every session it launched whose repository's workspace instructions (or you) grant conversation capture, a labeled status page for the rest, and archives a feature's workspace without asking once its PR is merged or closed or its plan is abandoned, after a `--dry-run` shows the worktree is clean and pushed, and right after a merge you asked for. It closes the tabs it opened once they stop mattering; plans, PRs and mock-ups are linked from the status page rather than opened. Reviews, fixes and QA never get their own workspace; they run in the feature's workspace. It never passes `--force` and never deletes remote branches.

Host-injected instructions own the mechanics; Greenfield owns roles, bundles, review policy and validation levels. When the host supplies its own orchestration guide, that guide runs the Session and the orchestrator takes only those four from Greenfield's; the profile still ships Greenfield's copy, which runs in full on every other host, because a profile cannot choose its skills by host. A standalone launch can pass `--arg host_policy=/absolute/path/to/host-guidance.md`; this is an instruction document, not a runtime adapter. The orchestrator waits for workers the host's way. Only when the host has none, it offers a watcher and starts it if you don't answer. It proves the watcher fires, checks at 5, 10, 15 and 30 minutes (three times each, resetting to 5 on any change), relays any new `needs_you` it finds, and expires after three quiet 30-minute checks. It sizes concurrency to free disk and machine load before a fan-out; on each check it also confirms the host answers and disk is free, holds new workspaces and archives finished ones when space runs low, and tells you once when the host is down. When `reviewer:codex` refuses a review on a content filter or policy, it reruns that review on `reviewer:claude`, or relies on the one already running, and notes the swap on the PR's card. Urgency never implicitly enables fast mode. The orchestrator never edits project code and never pushes to a default branch. It merges a pull request only when you explicitly ask for that pull request, after telling you its state in one line (draft, CI, review).

The orchestrator runs in the host's Session folder, outside any repository, so it gets no repository's workspace file. A personal `~/.config/agent-farm/workspace.yaml` can give it the connection it needs to publish its own trace, and the map when you ask; keep routing out of that file, since destinations come from each repository's workspace instructions.

## Customer insights loop

`greenfield/customer-insights-loop` takes a product from its own usage data to a batch of reviewed pull requests, on any repository and host:

```sh
agent-farm run greenfield/customer-insights-loop --directory /absolute/coordination \
  --message "Find what to build next in /absolute/project, and build it."
```

`--directory` is a folder for its own ledger and pages, outside the project; name the project in the message. Before it reads any data, it asks how hands-on you want to be, and nothing proceeds until you answer:

| Level | Where it stops for you |
| --- | --- |
| Fully automatic | The picks, blocking questions and the merge word; you hear from it only for those and the handoff |
| Review plans first | Also each plan, before its implementer starts |
| Choose checkpoints | Any of: after research, after directions, per plan, per PR |

It finds the product's data sources (analytics, databases, logs, support exports), corrects the numbers before sharing any (automated and internal traffic removed, people counted rather than installs, the untracked share estimated with a range, tracking changes checked), runs one read-only study per question plus competitor notes, and writes a ranked directions page with a mockup per direction. You settle every pick in one sitting. Each pick then runs through `orchestrate-sessions` as a planner, an implementer and a reviewer, and every PR comes back together on the Session's status page with a merge order and a list of what was left open. It merges and releases only on your word.

## SEO loop

`greenfield/seo` (titled SEO) runs the whole search and AI-discovery loop for one product, the way `greenfield/orchestrator` runs planner, implementer and reviewer for software. Launch it in the product's repository:

```sh
agent-farm run greenfield/seo --directory /absolute/product-repo \
  --message "Run the SEO loop for https://example.com"
```

It asks how hands-on you want to be, probes each data source and states the run's access tier (Public, Search, Analytics or Full), asks you to connect a missing source instead of estimating, and lists every experiment read that is due. Then it routes eight steps to the SEO roles, each a fresh agent in its item's one workspace:

1. Get the data in reach (the orchestrator's access check).
2. Read back every merged change to a public page against Search Console at 21 and 42 days, with a control group (`seo-measurer`).
3. Check agent discovery: scanners, AI referrals, the sign-up survey and the answer panel (`seo-measurer`).
4. Ask why, one read-only investigation per unexplained drop (`seo-investigator`).
5. Write the product's deep dive with its coverage appendix (`seo-measurer`, then `seo-reviewer`).
6. Merge the evidence across products (`seo-strategist`).
7. Build the ranked page of 25 to 50 quick wins and 10 to 15 workstreams, then rerun and gap-check it (`seo-strategist`).
8. You pick; each pick gets a page brief and a `seo-writer` draft PR, reviewed by `seo-reviewer`.

Every page that reaches you has passed the reviewer's live claims check, every claim carries its number and source, and nothing merges or goes live without you. The product's state lives in its repository under `.seo/` (access, the fact ledger, one record per experiment, the answer panel), written only on each role's branch and draft PR. Working memory and raw data pulls stay on your machine, in one folder per product under `~/.local/state/agent-farm/seo/`, and never go into the repository.

It also runs as a loop. At the end of a first run it offers to set one up on your host's scheduled runs (weekly by default): one orchestrator Session per product repository that the schedule messages. Each scheduled run checks what is due for almost nothing, acts only on that, and reaches you through approvals: the picks as one card with a recommended set, a missing source, a pattern of failed experiments. It remembers what you declined and what you were already asked. A host without scheduled runs gets the command to schedule instead; see `seo-loop`'s `references/ticks.md`. The evidence the roles start from (measured lessons from an open-source developer tool and a B2B healthcare SaaS, the corrections list, worked examples) ships in `seo-evidence`.

## Arguments

Pass repeatable `--arg key=value` flags before the native-CLI `--` separator. Quote each complete argument when it contains spaces or shell metacharacters. Values may contain `=`. Only declared keys are accepted; enums reject unsupported values. Profile presets override agent defaults, and launch flags override presets. Arguments apply to the selected entry agent, not automatically to its children.

| Profile or agent | Accepted arguments |
| --- | --- |
| `planner`, `planner:codex` | `docs`, `source`, `parent` |
| `seo-strategist`, `seo-measurer`, `seo-investigator` | `docs`, `source`, `parent` |
| `orchestrator`, `customer-insights-loop`, `seo` | `docs`, `host_policy` |
| `bug-reporter` | `source`, `parent` |
| `planning-and-prioritization` | `topic`, `window`, `rank_by`, `docs`, `source`, `parent` |

`parent` is the status JSON file path, not a host session ID. `host_policy` is a guidance-file path, not automatic tool configuration. Path arguments are passed through as written, so supply absolute paths for cross-workspace handoffs. `source` may be a document path, artifact URL, or contained task. Use `--message` for supplemental assignment text; unsupported profile arguments are not a substitute for host-injected context.

```sh
agent-farm run greenfield/planner:codex --directory /absolute/project/worktree \
  --arg 'source=https://example.test/plan?revision=3&mode=review' \
  --arg 'parent=/absolute/bundle/status files/planner.json'
agent-farm run greenfield/orchestrator --directory /absolute/coordination \
  --arg 'host_policy=/absolute/config/host guidance.md'
```

Use `agent-farm inspect greenfield/planner:codex` to inspect argument declarations, or add `--explain` to a run command to check resolved arguments without launching a model. The implementer, `audits`, `business`, `product-researcher`, `qa-and-fix` and `reviewer` declare no arguments: pass the cover sheet, task, or pull request in `--message`.

