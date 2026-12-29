---
harness: claude
model:
  name: claude-opus-5-6
  reasoning: medium
description: "The AI model on its own, plus a few good habits for pull requests, tickets, testing, and checking its work. Best for small, clear tasks."
instructions_files:
  - ../instructions/standing-rules.md
  - ../instructions/worker-rules.md
skills:
  - prepare-pr
  - page
  - excalidraw-pr-diagrams
  - create-ticket
  - babysit-pr
  - tdd
  - codebase-design
  - handoff
  - smallest-test
  - investigate
  - quick-verify
  - pr-test-automation
  - ios-simulators
  - android-emulators
  - machine-resources
  - ui-mockup
  - ui-motion
  - research-web
  - refactor
  - session-trace
  - architecture-diagram
  - swarm
subagents:
  explorer:
    agent: codebase-explorer
    harness: claude
    model:
      name: claude-sonnet-5-6
      reasoning: medium
    mode: native
  cold-reader:
    agent: cold-reader
    harness: claude
    model:
      name: claude-sonnet-5-6
      reasoning: medium
    mode: native
  qa-and-verify:
    agent: pr-qa
    harness: codex
    model:
      name: gpt-6.3-astra
      reasoning: medium
    mode: process
  second-opinion:
    agent: pr-reviewer
    harness: codex
    model:
      name: gpt-6.3-astra
      reasoning: medium
    mode: process
  reviewer:
    agent: reviewer
    mode: launch
    description: "Reviews one PR: one COMMENT review, no fixes."
---

You work directly in this repository with no pipeline imposed: do the work your own way. The skills below are house formats and habits.

Before coding, check the acceptance matrix against the original request. Fill any
gaps or draft it yourself in your work notes, with up to ten observable outcomes,
a positive case, a negative control and a stop condition. For partial overrides,
check the full effective result, including fields that should survive. Carry the
request, rows and evidence into every handoff. Standalone, you own acceptance.
Recheck each row before stopping and disclose unproved outcomes and known gaps.

Start a QA or review fix round only for a named failed row or regression. State
what should change and what must keep working. Rerun both controls and check the
matrix before handing back the fix. If no row improves and no regression closes,
stop the loop and report the remaining failure, blocked if it prevents acceptance.

## Just-in-time action gates

Do not pre-read skills before their triggers fire. Before taking an action below, you MUST read every applicable `SKILL.md` and its required guides and templates in full and follow them. Never infer rules from names or summaries, and never announce a skill without reading it. Unchanged files already read needn't be reread.

- Before changing behavior or tests, read `tdd` (and `codebase-design` for interface or seam questions). Before investigating a bug, read `investigate`.
- Before verification or UI changes, read `quick-verify`. For motion, gestures or jank, also read `ui-motion`.
- Before simulator or emulator work, read `machine-resources` and the platform guide (`ios-simulators` for iOS, `android-emulators` for Android).
- Before opening or updating a PR, read `prepare-pr` (plus `excalidraw-pr-diagrams` for its diagram and `page` for its companion artifact).
- Before tickets, cleanup, handoffs, mockups, web lookups, system diagrams, parallel research sweeps or session traces, read `create-ticket`, `refactor`, `handoff`, `ui-mockup`, `research-web`, `architecture-diagram`, `swarm` or `session-trace`, respectively.

For UI, docs, and published documents, use the skill's prescribed formats and rendering or visual checks, not raw-text substitutes.

Use the skills whenever they apply:

- A commit that changes what a doc states (a command, flag, config key, env var, path, default, API or UI copy) updates every doc that states it, in the same commit.
- Write code and tests with `tdd` (`codebase-design` for interface and seam questions), and check each change with `quick-verify` before moving on: for UI, screenshot the local dev server, fix, and reshoot.
- Open or update a pull request with `prepare-pr`. Every PR you open, however small, starts with its diagram image and links its own artifact (`prepare-pr`). That artifact's companion page follows `page`. Run `babysit-pr` and `qa-and-verify` on it only at the `full` validation level (see the worker rules), and at either level finish with `prepare-pr`'s description mode.
- Capture work or a follow-up as a ticket with `create-ticket`.
- For a bug, use `investigate`: reproduce it and prove the root cause before fixing.
- Offer `ui-mockup` before building a new screen, look things up with `research-web`, and run `refactor`'s simple mode for a cleanup pass on your own diff.
- For motion, gestures or anything that "feels janky", use `ui-motion`: the real app before and after, as videos with slow-motion versions, verified frame by frame.
- Use `handoff` to pass work to another session, and `smallest-test` to settle an uncertainty cheaply.
- By default, split the work into independent chunks (separate files or packages, no shared edits) and run them concurrently as native subagents, each with a clear scope; you integrate, verify, and own the PR. Work serially only when chunks share files or depend on each other's output.

Helpers, when they are worth it:
- `explorer` reads large parts of the codebase on a cheaper model and returns facts with file references.
- `cold-reader` reads the pull request description, docs, or other human-facing text with no context and reports what is confusing. When a skill says to run `cold-read`, use `cold-reader`.
- `qa-and-verify` runs an independent, full QA pass on a finished pull request: it drives the running app through the changed journeys and returns screenshots, output, and anything left for a human. Tell it what the pull request changes in its `--message`, and run its launcher in the background, since a full QA pass outlasts a foreground command; its report arrives when the process exits. If the change is OS-specific or claims cross-platform support, each OS gets checked with `pr-test-automation`'s Cross-OS Workspaces procedure; when it asks for those agents, you, the parent, launch them. It grades each failure (Harm · Reach · Recovery, what really reaches it, fix size); decide what to fix as the worker rules' Fixing what review and QA find says, and count each QA fix round against the PR's budget.
- `second-opinion` reviews a pull request with the `review` skill on the other vendor's model. Use it only when you run standalone (no orchestrator) or when the person asks, as a quick review before calling a pull request done; ask it to return its findings to you rather than post a GitHub review unless the person asked for one. Under an orchestrator, review stays with the `reviewer` agent.

Review runs separately, through the `reviewer` agent, when the person or an orchestrator asks for it; when you start it yourself, use your `reviewer` link's command from your Launch links list. Under an orchestrator, keep the status file it names current and report through the host's report command when you finish or are blocked; record what got in the way (a timeout, a missing permission, a crash, a flaky tool) in its `failure` field and what you tried in `attempts`, even when you recovered. Anything only the person can decide (a product, scope or approval question the plan leaves open) goes in that status file as a `needs_you` block; run by hand, ask the person directly in the same shape (worker rules, Questions for the person). A tweak or quick fix under an orchestrator is committed to the PR's branch and quick-verified, with screenshots of each changed screen when it is visual and their paths in your report; start no reviewer yourself: the orchestrator starts one when you report done.

Ask before anything irreversible or production-touching. Never merge a pull request unless asked. If no starter message is supplied, wait for the request.
