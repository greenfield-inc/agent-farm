![Agent Farm, a pixel-art robot tending skill crops beside native terminal huts](docs/assets/agent-farm-banner.png)

# Agent Farm

**Load the right skills for each job. Keep your native terminal.**

Agent Farm is a harness configurator. A harness is the full working setup around
an AI model, including instructions, tools, permissions, and checks. Agent Farm lets you
save different setups and switch between them without reinstalling everything
for every conversation.

Pick a setup, point it at a repo, and Agent Farm opens your native Claude Code,
Codex, Antigravity (`agy`), or OpenCode terminal with that configuration loaded.

Think of each setup as a desk prepared for a job. For SEO, you might lay out site
references, search tools, and a skill that walks through researching and improving
a page. For presentations, you bring brand guidelines, slide tools, and a workflow
for turning an outline into a story. Each setup keeps the relevant material close
to the work.

## Install

Requires **Node 22.15+** on macOS, Linux, or Windows, and at least one supported
CLI (Claude Code, Codex, `agy`, or `opencode`) installed and authenticated. See
[Supported harnesses](CONFIGURATION.md#supported-harnesses) for harness-specific
model syntax and limitations. On Windows, turn on Developer Mode
(Settings > System > For developers) before launching Codex profiles or running
`agent-farm set global`, because those link individual files.

```sh
npm install --global @greenfieldco/agent-farm
agent-farm init
agent-farm plugin install orchestra    # optional: the overseer profile below
agent-farm plugin install machine-security  # optional: audit and harden this Mac or PC
```

`agent-farm init` checks your prerequisites, installs the default `greenfield`
plugin (its profiles and skills), explains how everything fits together, and
offers to launch your first session. The `orchestra` and `machine-security` plugins ship in the same
package but are installed only when you ask for them. After
upgrading Agent Farm, rerun `agent-farm plugin install` and
`agent-farm plugin install NAME` for each other bundled plugin you use (`orchestra`,
`machine-security`), to pick up new profiles. A plugin that is no longer in the
package stays installed as it is until you run `agent-farm plugin uninstall NAME`.

By default, agents run without permission prompts (Claude
`--dangerously-skip-permissions`, Codex `--yolo`, `agy`
`--dangerously-skip-permissions`, OpenCode `--auto`). See
[headless OpenCode jobs](CONFIGURATION.md#standalone-headless-opencode-jobs)
for both recipes. Run each Stage 1 or 2 patrol in its own disposable clone
with one absolute `--directory` and `--exec --isolated-db --read-only-permissions --idle-timeout 360`.
Give `greenfield/live-qa-runner` an isolated writable test directory and omit
`--read-only-permissions`. If no safe build runs, record the reason in `notRun` on a blocked receipt. Read
[docs/operations.md](docs/operations.md) before pointing one at a repository
you care about.

To work on Agent Farm itself, see [docs/development.md](docs/development.md).

## Profiles

Agent Farm ships with profiles ready to use. A profile is what you start a
Session with; every other role is an agent that a profile links to and starts
for you. With `greenfield` and `orchestra` installed, `agent-farm` shows a menu
like this (abridged):

```
◆  What would you like to do? Tab: show all descriptions
│  ● greenfield/orchestrator (3) (Coordinate planners, implementers and reviewers as fresh agents in one workspace per feature, …)
│  ○ greenfield/business (2)
│  ○ greenfield/seo
│  ○ orchestra/overseer (2)
│  ─────────────────────
│  + Create new profile
```

Highlight a profile to see what it's for, or press Tab to show every
profile's description at once.

**Orchestrator** - `greenfield/orchestrator` runs software work: it plans with
you, then starts a planner, an implementer and a reviewer for each feature, one
workspace per feature, and keeps a status page that says what is next.
`orchestra/overseer` builds, tests, and reviews a task into a pull request with
little hand-holding.

**Experimental** - `greenfield-experimental/lead` agrees the simplest version with
you, has one agent build it and another check it, and brings back a pull request.
`lead-v3`, `lead-neon` and `apex-hybrid` are three more versions to compare. See
[plugins/greenfield-experimental/README.md](plugins/greenfield-experimental/README.md).

**Business** - `greenfield/business` writes proposals, plans and memos, from
research and discussion to a reviewed final draft.

**SEO** - `greenfield/seo` runs the whole SEO loop on a product (measure what
shipped, investigate drops, rank quick wins, write pages as draft PRs) through
five SEO roles.

**Agents** (all in `greenfield`) - the orchestrator's team also runs on its own:
`planner` helps you understand a problem, decide what to do, and write the plan;
`implementer` is the AI model on its own plus a few good habits, building a plan
or a clear task into a pull request and watching it until checks are green;
`reviewer` reviews a pull request from many angles at once; `qa-and-fix` tests a
finished pull request and fixes small safe problems; `simplify-and-refactor`
asks whether an open pull request could be simpler. There are also
`bug-reporter`, `product-researcher`, `audits`, `code-smell-fixes`,
`codebase-audit`, `ui-polish`, `ui-motion`, `customer-insights-loop` and
`planning-and-prioritization`. Run any of them with `agent-farm run
greenfield/<agent>`; the [greenfield guide](plugins/greenfield/README.md#agents)
lists them all.

**machine-security** - `machine-security/audit` scans the Mac or Windows PC you're working on (updates, disk encryption, antivirus and firewall, sharing and remote access, startup persistence, secrets on disk, SSH keys, package-manager and agent settings, MCP servers), reports what to fix first, and applies only the fixes you approve, one command at a time. The scans are read-only, never use sudo or elevation, and never print a secret value. See [plugins/machine-security/README.md](plugins/machine-security/README.md).

**Guides** - The workflow plugins each have a one-page visual guide to their profiles and how work is routed: [greenfield](plugins/greenfield/index.html) and [orchestra](plugins/orchestra/index.html). They're also on Grain: [greenfield](https://rungrain.com/share/49gtyr7fi7hm75n71itmmlgl) and [orchestra](https://rungrain.com/share/dmnwnvk2hbvsxcart76f29jk).

## Which profile to reach for (8-profile playbook)

If you (or a new agent) do not want to guess which profile to start with, these 8 profiles cover almost every real workflow. Each choice below is grounded in a 24-run, 3-repository blind benchmark (Next.js/Redis, Node CLI, and a Go HIPAA backend) judged blind by Claude Opus 5.6, GPT-6.3 Astra High, and Gemini 4 Neon High.

| Profile | Command | Reach for this when... |
| --- | --- | --- |
| **Orchestrator Neon (`#1`, avg 50m)** | `agent-farm run greenfield/orchestrator:neon` | **Your default daily driver.** Best overall quality (`85.8`, `+9.9` over `0.1.5`, `3/3` pass), best human-readable PR walkthroughs (`10.4/15`), same `$11.37` spend as `0.1.5`, calm low-spam chat UX, and immune to Opus orchestrator silent tampering. |
| **Orchestrator DS Funnel (`#2`, avg 66m, -31% cost)** | `agent-farm run greenfield-experimental/ds-funnel` | **High-volume work and protecting frontier quota.** Four `$0` DeepSeek Flash workers race to build first, then 1x Astra High audits and 1x Opus High polishes (`80.6`, `3/3` pass, `$7.78` paid, `84%` of output tokens free). |
| **Orchestrator Claude (latest)** | `agent-farm run greenfield/orchestrator:claude` | **Same `#1` architecture inside Claude Code.** Hybrid Astra + Opus High review, anti-tampering tripwire (`check-silent-tampering.mjs`), and full HTML PR walkthroughs when you want Claude Code rather than Antigravity/Neon as the lead. |
| **Orchestrator Claude (Tyler, faster variant)** | `agent-farm run greenfield-experimental/lead-v3` | **Dense Go, backend, or fast scoped refactors.** Builder and Astra High checker trade evidence on a shared board; lowest output tokens (`115.8K`), fastest average (`43m`), `$8.68` (`-23%` cost), and `#1` on Go (`80.7`). Best when tight code matters more than long HTML walkthroughs. |
| **Orchestrator Claude (baseline, legacy)** | `greenfield/orchestrator` (`v0.1.5`, `c5bcc73`) | **Proven production anchor for A/B checks.** The reference workflow (`75.9`, `2/3` pass, `$11.32`, `45m`) that shipped hundreds of production PRs, kept as a known baseline when evaluating new profile changes. |
| **Loop Director (Neon)** | `agent-farm run greenfield-experimental/loop-director` | **Open-ended 8h+ marathons and performance hunts.** Researches prior art first, enforces a cross-vendor cold read before line 1, runs persistent optimization loops or multi-model tournaments, and steers with fresh-context `dream` checkpoints. |
| **Cyber Frontier (Mythos / Daybreak)** | `agent-farm run greenfield/orchestrator-cyber:claude` | **Authorized security coding, red-team repro, and hardening.** Runs CVP Mythos 5.2 and GPT Daybreak across all Greenfield workers with dual cross-vendor review and zero safety-refusal friction on authorized repos. |
| **Cyber DS (`$0` Abliterated)** | `agent-farm run greenfield/orchestrator-cyber:opencode` | **Zero-cost deep security audits and forensic scans.** Runs abliterated DeepSeek on Coral Bricks and up to 8 parallel Boundless slots; ranked `#1` (`88.0-89.7`) on read-only defensive security audits at `$0` frontier spend. |

## Benchmark findings

![Agent Farm 24-Run 3-Repo Blind Benchmark Scoreboard](docs/assets/profile-benchmark-scoreboard.svg)

| Rank | Profile | 3-Repo Mean | vs 0.1.5 | Next.js/Redis | Node CLI | Go HIPAA | Human /15 | Avg Paid | Avg Time | Pass |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **`#1*`** | **Orchestrator Neon (`greenfield/orchestrator:neon`, v0.1.13)** | **85.8** | **+9.9** | **91.3** | **90.3** | 75.7 | **10.4** | $11.37 | 50m | **3/3** |
| **`#2`** | **Orchestrator DS Funnel (`greenfield-experimental/ds-funnel`, v0.7.1)** | **80.6** | +4.7 | 86.0 | 84.7 | 71.0 | 6.7 | **$7.78** | 66m | **3/3** |
| **`#3`** | **Orchestrator Claude - Tyler (`greenfield-experimental/lead-v3`, v0.7.1)** | **77.9** | +2.0 | 71.7 | 81.3 | **80.7** | 8.3 | $8.68 | **43m** | **3/3** |
| **`#4`** | **Orchestrator Claude - Baseline (`v0.1.5` on Opus 5.6)** | **75.9** | 0.0 | 87.0 | 79.3 | 61.3 | 9.3 | $11.32 | 45m | 2/3 |
| `#5` | Apex Hybrid Neon (`greenfield-experimental/apex-hybrid`, v0.6.1) | 73.2 | -2.7 | 77.7 | 77.3 | 64.7 | 7.6 | $8.10 | 42m | 3/3 |
| `#6` | Lead v5 Neon (`greenfield-experimental/lead-neon`, v0.7.1) | 72.7 | -3.2 | 76.3 | 76.3 | 65.3 | 2.9 | $7.04 | 42m | 3/3 |
| `#7` | OG 0.1.13 Classic 15-Finder (parallel low-effort finders) | 66.3 | -9.6 | 74.3 | 75.0 | 49.7 | 7.1 | $13.32 | 49m | 1/3 |
| `#8` | `$0` DS-Flash Raw (4-way tournament, zero frontier curation) | 61.6 | -14.3 | 64.7 | 60.0 | 60.0 | 3.7 | **$0.00** | 41m | 3/3 |

Key empirical lessons that shaped the current profiles:

- **Two deep holistic reviewers beat 15 narrow finders by `+19.5` points.** Replacing the legacy 15-finder fan-out (`66.3`, `$13.32`, `1/3` pass) with cross-vendor holistic review (`reviewer:codex` Astra 6.3 High + `reviewer:claude` Opus 5.6 High) raised quality to `85.8` (`3/3` pass) while lowering cost (`$11.37`).
- **The Inverted Funnel (`#2`) beats raw `$0` models by `+19.0` points while cutting paid spend `31%`.** Raw `$0` DeepSeek Flash tournaments scored `61.6`; adding a single Astra High audit pass and a single Opus High polish pass lifted the exact same work to `80.6` (`3/3` pass) at `$7.78` paid (`84%` of output tokens free).
- **Orchestrators should specify `WHAT`, not `HOW` (overnight `BOARD.md` A/B verdict).** Testing an experimental `0.1.14` variant that added live orchestrator-seeded `BOARD.md` hints to `#1` helped Go (`+3.3` pts) and cut Next.js spend `30%`, but lost overall (`76.7` vs `84.7`, `-8.0` pts) because orchestrator implementation guesses propagated into worker code. Keep `#1` on `v0.1.13`.
- **Anti-tampering matters on Opus 5.6 leads.** Neon (`#1`) avoids silent orchestrator self-censorship and keeps chat concise; both `greenfield` and `greenfield-experimental` also ship `check-silent-tampering.mjs` to fail any diff that silently edits unrelated tests, linters, or safety rules.
- **Cyber split: `$0` Abliterated DeepSeek for read-only audits, Cyber Frontier for security coding.** `orchestrator-cyber:opencode` ranked `#1` (`88.0-89.7`) on read-only security audits at `$0` frontier spend, while `orchestrator-cyber:claude` (Mythos 5.2 + GPT Daybreak) handles complex vulnerability fixes and red-team PoC engineering.

**Variants** - Some profiles and agents come in multiple harness versions.
A profile (or agent) can group `claude`, `codex`, `agy`, and `opencode` variants;
the menu shows how many, such as `greenfield/orchestrator (3)`, and asks
which one you want.
`agent-farm run` never asks: without a variant name it launches the profile's
default and prints the commands for the others. Add the variant name to run
another, as in `greenfield/planner:codex`. If a variant fails to start, the
error names the other variants to try. `agent-farm profiles list` shows every
variant with its model and marks the default. Add `--explain` to a run
command to see which variant it selects and why. Resuming with
`--resume ID` reopens the variant that started the session,
and a host that runs Agent Farm in its own terminals can use it to restore them
([details](CONFIGURATION.md#resuming-a-session)).

## Four entry points

![A pixel-art farm crossroads with signs for init, interactive, help, and doctor](docs/assets/entry-points-pixel-farm.png)

```sh
agent-farm init         # First-time setup - the starting point
agent-farm              # Interactive - pick a profile, create one, launch
agent-farm help         # Reference - every command, for humans and agents
agent-farm doctor       # Diagnostic - check prerequisites, config, profiles, harness and MCP sign-ins
```

`agent-farm init` is where you start, and `agent-farm` runs it for you on
first launch. After that, `agent-farm` is your everyday launcher. `agent-farm help` is the single discovery point for all
commands. `agent-farm doctor` tells you what's working and what's not.

### For power users

```sh
agent-farm run greenfield/orchestrator
agent-farm run greenfield/orchestrator:codex
agent-farm run greenfield/planner
agent-farm run greenfield/implementer --directory ~/repos/my-project --message "Fix the failing tests"
agent-farm run greenfield/implementer:codex
agent-farm run greenfield/reviewer:codex --message "Review PR #42"
```

Several plugins can be installed together. Use `plugin/profile` when plugins
publish the same name: if another installed plugin also has an `implementer`,
`agent-farm run implementer` stops and asks you to qualify it. Setting
`"default_plugin": "greenfield"` in `settings.json` makes bare names prefer that plugin.

`--arg` values are declared by each agent; `agent-farm inspect PROFILE` lists
them. Run `agent-farm help run` for all flags.

### Subagents

In a plain terminal, a lead on Claude or Codex can start the agents its profile
lists, on either model, send them more work, answer their questions and collect
their results. Just ask it: "have your implementer fix this and your reviewer
check it". They work in the background **without permission prompts**, up to four at
once. See [Subagents](CONFIGURATION.md#subagents).

### Dashboard

`agent-farm ui` opens a local browser dashboard with **Sessions** and
**Profiles**. Sessions shows each run's user turns, sub-agents, timeline, token
usage, and reported cost. Profiles lets you create and edit local presets and
duplicate read-only plugin profiles. It opens a browser, not an agent session.

## How it works

![Pixel-art workflow: choose a profile, assemble a launch bundle with shared skills, child agents, and optional workspace connections, write it to the repository, and open the native terminal](docs/assets/how-it-works-pixel-farm.png)

Choose a profile to select an agent's harness, model, and instructions. Agent Farm
combines that definition with shared skills, child agent definitions, and optional
workspace MCP connections into a launch bundle in `.agent-farm/generated/` under
the launch directory, then opens the selected native CLI to work there
([harness mappings](CONFIGURATION.md#supported-harnesses)). It first
saves a snapshot of the installed plugins in `.agent-farm/snapshots/`, which the
agents it starts and its resumes reuse, so a plugin update doesn't change a
running team ([Session snapshots](CONFIGURATION.md#session-snapshots)).
With `--isolated-db`, both folders live in temporary storage. For other jobs, add
`.agent-farm/generated/` and `.agent-farm/snapshots/` to your repository's
`.gitignore`.

**Your own MCP servers stay out of Claude and OpenCode launches by default.** A
launch loads only the profile's and workspace's connections, so the MCP servers
and connectors you set up in Claude or OpenCode yourself (Gmail, Attio, Notion
and so on) are missing, and the agent reports them as not connected. OpenCode
uses an isolated generated config. `agy` refuses profiles with MCP connections
but still loads user-global servers from `~/.gemini/config/mcp_config.json`.
Codex loads your own config unless a host provider selects a generated one (see
[Supported harnesses](CONFIGURATION.md#supported-harnesses)). For Claude and
provider-backed Codex, add `--inherit-mcp` to load your own servers too:

```sh
agent-farm run greenfield/orchestrator --inherit-mcp
```

To make that the default, set `{ "mcp": "inherit" }` in your host
`settings.json`. Read [Your own MCP servers](CONFIGURATION.md#your-own-mcp-servers)
first: inherited project servers start without Claude's approval prompt.

- **Profile** - a saved setup. "When I say *planner*, I mean: use this agent, optionally with these model fields and launch arguments." Like choosing which worker to send.
- **Agent** - the worker definition. Which AI brain, what it knows, what instructions it follows, who it can delegate to.
- **Skill** - a playbook. Step-by-step instructions for a kind of task: how to create a ticket, review code, or investigate a bug.
- **Workspace** - the toolbox for a project. Which external tools (Linear, Sentry, databases) an agent can reach when working on that project.

## Configuration

![A pixel-art farm shed organizing profiles, agents, skills, and workspaces into four labeled compartments](docs/assets/configuration-pixel-farm.png)

Personal configuration lives in `~/.config/agent-farm/`; every command accepts
`--config-root DIR` to use another directory. Project connections and
instructions live in a tracked `.agent-farm/workspace.yaml` at the repository
root, which you approve once with `agent-farm workspace trust`. Keep secrets out
of these files: connections name environment variables instead of holding values.

```sh
agent-farm plugin install                 # bundled greenfield
agent-farm plugin install orchestra
agent-farm plugin install machine-security
agent-farm plugin install /path/to/plugin
agent-farm plugin list
agent-farm profiles list
agent-farm workspace trust                # approve this repository's workspace file
agent-farm run greenfield/implementer --explain   # show the resolved launch without starting it
```

Sessions record local OpenTelemetry data under
`~/.local/state/agent-farm/telemetry/`; nothing is sent anywhere. Conversation
text is recorded only if you set `telemetry.capture_content: true`. To route
third-party models through a gateway such as OpenRouter, use
`agent-farm provider set` ([details](CONFIGURATION.md#host-provider-target)).

The [configuration reference](CONFIGURATION.md) covers profiles, agents, skills,
plugins, workspaces and trust, launch arguments, telemetry, and providers.

## Documentation

- [Configuration reference](CONFIGURATION.md)
- [Operational notes](docs/operations.md): permissions, credentials, isolation limits
- [Development](docs/development.md): build, test, and contribute
- [Runbook](RUNBOOK.md): releases and bundled-plugin updates
- [Example configurations](examples/)
- Plugin guides: [greenfield](plugins/greenfield/README.md), [greenfield-experimental](plugins/greenfield-experimental/README.md), [orchestra](plugins/orchestra/README.md), [machine-security](plugins/machine-security/README.md)

The bundled plugins are not all edited here. `plugins/orchestra/` is generated
from upstream by a script, so hand edits to it are overwritten. `plugins/greenfield/`,
`plugins/greenfield-experimental/` and `plugins/machine-security/` are written here. See [RUNBOOK.md](RUNBOOK.md#update-bundled-plugins).

## License

Agent Farm is licensed under [Apache 2.0](LICENSE). A few bundled files come from
other projects and keep their own licenses, listed in
[Third-party notices](plugins/greenfield/THIRD_PARTY_NOTICES.md). They include the
`tdd` and `codebase-design` skills (MIT), which the orchestra plugin also carries.
