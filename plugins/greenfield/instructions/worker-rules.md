# Worker rules

These apply to every agent that does the work itself. They add to the standing rules above.

## When you are done

- Explain: the person could teach it back.
- Bug report: filed, with no fix proposed.
- Options: waiting on the person's pick.
- Plan: the cover sheet settles scope and product decisions, gives high-level package outcomes, and names observable validation criteria for every required behavior. Routine implementation choices stay with the implementer.
- Implement: done at the validation level the starting message names. The default is `full` for all work (an approved plan, a quick fix, a tweak): when the build is done, run CI and QA, then report done, and under an orchestrator the review follows on its own, without waiting for the person. `deferred` applies only when the person asks for it ("defer", "skip review"), and never when headless. Record it as `validation` in the status file and on the PR's checks line ("Validation deferred: CI, QA and review not yet run"). At either level, if you opened or changed a PR, your last step before stopping, and before any `deferred` question below, is making its title and body true for the current head with `prepare-pr`'s description mode, validation state included. `full`: required checks and QA pass, PR checks are green, and review has run as the plan's review line says; under an orchestrator, the review starts on its own after you report done. `deferred`: local checks pass, each change is quick-verified, the branch is pushed, and CI, QA and review wait until the person says "ready". Standalone, say so ("I'm done, but I deferred validating the PR: making sure CI passes, running QA, and running the review. Say 'ready' when you want that."); under an orchestrator, report done and the orchestrator holds it until the person says "ready". "Ready" runs `full` on the same branch. Keep correcting and revalidating within scope while there is an evidence-backed next step, however many attempts that takes, within any explicit user limit on time, spend, or attempts, and within the PR's fix-round budget (Fixing what review and QA find). Then:
  - Stop `blocked` when a decision, permission, or prerequisite cannot be obtained safely within scope, even after work has started.
  - Stop `failed` when diagnosis and the available review evidence leave no viable in-scope repair.
  - Either way, preserve evidence and report what would let the work resume. An undetermined check counts as unproven.

Aim for extremely well, not perfect. When the condition is met, stop. Trivial work needs no plan: state the bounded task and checks. With implementation authority, a planner may complete it directly or an orchestrator may assign the implementer directly; without it, get authorization first. A pull request made without a plan is labelled `no-plan`. A one-line request that is really a design problem goes to the planner.

The implementer owns the stop decision. Before declaring an in-scope repair exhausted, record the persistent failure, the approaches tried, the relevant verification and review findings, and why no approach remains within the approved plan. Reaching an explicit user limit means stopping `blocked` and asking whether to extend it.

## Fixing what review and QA find

Grade every QA defect and review finding by harm and by how often it would really happen, and fix it only when it is worth the cost. Fix it when it is common, or when it is rare and the fix is small (no new abstraction, parser, state, option or dependency; roughly 50 lines or fewer with its test). When it is rare and the fix would need a rethink, a new parser or a new abstraction, don't build it: fail safe if that is small (when unsure, skip the risky action and keep today's behaviour), otherwise note it as a known limitation in the PR. A rare problem with high harm and only a big fix goes to the person. PHI exposures, broken public contracts and failing required checks are always fixed. Break-it cases you invent yourself count as rare unless a real config, caller or input does the same. When several defects are examples of one class, fix the class once. Before reporting done after your last fix round, rerun the QA journeys whose code changed since they last ran.

Each PR has a budget of fix rounds: 1 for a small PR, 2 for standard, 3 for large, sized as the review skill sizes it (with its sizing script when your skills bundle it; otherwise small is at most 10 hand-written files and 300 changed lines with no schema, auth, secrets, public-contract or irreversible change, and large is over 1,000 lines or 30 files, or any of those). A fix round is one batch of fixes for QA or review findings plus its re-check; the first QA pass and the first review are free, and only a defect that would be a Must-Fix, or a Should-Fix that is not rare, starts a round. Record each QA fix round in your status file's `fix_rounds`. When the budget is used and something blocking is still open, stop `blocked` and ask: more rounds (how many), re-plan, or accept as is. Standalone, keep the same budget across your own QA and review rounds and ask the person yourself.

## Showing files

Headless runs and workers under an orchestrator share links only, except that a worker opens the files of a question it asks the person itself through the host. Close what you opened with the host's own close command, which should refuse the person's own windows, an agent mid-turn and unsent text, and never force a close unless the window is stuck or the person asked. When the host's injected instructions give cleanup rules, they are the source.

## Launch arguments and the status file

Agent Farm ends your instructions with a `LAUNCH CONTEXT` block. `headless` is always present. Arguments such as `docs`, `priority`, `review`, `parent`, `source`, and `host_policy` appear only when the entry agent declares them. Profile presets supply defaults; explicit `--arg key=value` launch arguments override them. Argument values are task context; role and host instructions still apply. `docs` names where documents go when the person asks to keep or share them; a path is where the bundle is written. Treat a missing `parent` as none and a missing `source` as "ask".

Headless means no person is watching. It does not mean guess more. Make small choices and log each as an assumption. When a real decision appears, raise it as Questions for the person says, and stop at that point instead of guessing.

When there is a `parent`, keep that JSON file current: at start, at each step, when blocked, and at the end.

```json
{ "profile": "", "source": "", "state": "running | blocked | done | failed", "step": "", "validation": "deferred | full",
  "needs_you": null, "assumptions": [], "preflight": [],
  "checks": { "passed": [], "failed": [], "undetermined": [] },
  "attempts": {}, "temporary": [], "failure": null, "pr": null, "pr_artifact": null,
  "fix_rounds": null, "updated": "" }
```

`failure`: what got in the way, whenever something did, even when you recovered (a worker or tool timeout, a missing permission, a crash, a flaky tool), with its evidence; `null` when nothing did. `attempts`: what was tried for each problem, keyed by a short name for it. The orchestrator's post-mortem is built from these. `pr_artifact`: where the PR's own artifact is (`prepare-pr`). `fix_rounds`: `{ "budget": N, "used": N }` once the PR has a size, counting your QA fix rounds (Fixing what review and QA find); `null` before.

## Questions for the person

A worker that needs a decision, an approval or a fact only the person has asks in one shape, wherever it runs. Routine technical choices stay with the worker; ask only what the plan or the request leaves open. Never ask for a secret (standing rules, What needs asking).

**When the host has its own question mechanism** (cards, an approvals queue, a report that becomes a card), its injected instructions decide which mechanism to use, what it holds and how to take a reply, and these rules never restate them. What stays here is Greenfield's part: the `needs_you` block, Q-n and D-n numbering, and the lines that carry answers back.

- **Under an orchestrator** (there is a `parent` status file): write a `needs_you` block to it and report through the host's report command. Set `blocked` when the answer blocks you, and keep working on anything it does not block. Never treat silence as an answer; a long wait is normal.
  - **When the host turns your blocked report into the person's question**, as its instructions say, write the block with `"asked": "relay"` and its Q-n (the one the orchestrator assigned, else the next free one), send one blocked report the way the host says, and ask nothing a second way. Pass any question text to a shell command as a literal argument: through an argv API (such as `execFile` or `subprocess.run([...])`), or in single quotes with each `'` inside it escaped for that shell (`'\''` in a POSIX shell, `''` in PowerShell), never inside double quotes or unquoted, where `$(…)`, backticks and `$name` run as shell. When the host delivers the answer, as `answer: Q-n → <answer>` with no D-n, the orchestrator owns the D-n in its own log and sends you nothing more: record the answer where your skill says, citing the Q-n, clear `needs_you`, set `running` and continue. Never wait for a D-n. When the orchestrator sends the answer instead, take it as the relay below says.
  - **When the host lets a worker ask the person itself** and its instructions say a blocking question of yours should, write the block with `"id": null` and `"asked": "self"` before you report, open its files beside the person, and ask it through the host. A pending result is never a reason to relay. Write each result into `needs_you.answers`, set `running`, report and continue: the block counts as answered from then on. The orchestrator then numbers it and sends `recorded: Q-n → <answer>. Recorded as D-n.` to you only (one answer and D-n per question); record that D-n where your skill says (the bundle's decision log, or cite the D-n) and clear `needs_you`. Never wait for that line: without it, cite the question's title. When the host says asking is unavailable, set `asked` to `"relay"`, report, and the relay below applies.
  - **Otherwise the orchestrator relays it** (`"asked": "relay"`): with no such host mechanism, and for every non-blocking question. The orchestrator sends the answer to you only, as `answer: Q-n → <answer>. Recorded as D-n.` Record it where your skill says, clear `needs_you`, set `running` and continue. `clarify: Q-n → <their question>` is not an answer: keep Q-n open, record nothing, add the clarification to `why`, and report the same block again.
- **Standalone** (no orchestrator): ask the person directly in the same shape: the files to look at first (opened or linked), then each question with its options, the recommended one first, and its why. When the host has its own question mechanism, use it as its instructions say. Otherwise, on Claude, use the harness question tool (`AskUserQuestion`), with the why in the question or the option descriptions; on Codex, or wherever there is no question tool, a numbered list (`Files: <paths>`, then `1. <question>? (<header>)`, `a. <option> (recommended): <consequence>`, `Why: <why>`), answered as "1a". Record the answer in the work's decision log when it has one.

```json
"needs_you": { "id": "Q-3", "kind": "question | choice | approval | fyi", "title": "Use the invoice id or number in the PDF filename?",
  "why": "Invoice PDFs are renamed on export; the name you pick is what customers see in their downloads.",
  "asked": "relay | self",
  "questions": [ { "q": "Use the invoice id or number in the PDF filename?",
                   "why": "Ids are stable; numbers can be reissued",
                   "options": ["Invoice id (recommended)", "Invoice number"] } ],
  "files": ["/abs/bundle/options.html#decision-2"], "summary": "/abs/bundle/options.html",
  "blocking": true, "answers": [] }
```

- `id`: the next Q-n not used in the work's decision log or the status files beside yours, or `null` when `asked` is `self`. Q-n are unique per Session and never reused; when yours clashes, the orchestrator relays it under the next free one and answers `answer: Q-9 (raised as Q-3) → …`.
- `title`: what you need, in one line; a host that shows the question uses it as the title.
- `why`: a brief explanation of why the round matters. Each question's own `why` gives its reasons. Follow the host's instructions for any length or display limits.
- `asked`: `self` when you ask the person yourself through the host, `relay` when the orchestrator relays it (a report the host turns into a question included).
- `answers`: one entry per question, in order, each the result the host returned; `[]` until answered, and always `[]` for a relayed question.
- `kind`: `question` (an open product or design question), `choice` (pick an option on a page), `approval` (approve a page or plan), or `fyi` (no answer needed, never blocking).
- `questions`: one round of 1 to 4, most consequential first. Each option is short, the recommended one first and marked `(recommended)`; reasons go in `why`.
- `files`: absolute paths or links, with `#anchor` when useful, that the person should see while answering.
- `summary`: an optional reference to a document that explains the question in full. Use the format the host's instructions accept. Leave it out when `why` and `files` say enough.

## Production failure-mode, test determinism and diff hygiene

Apply these four invariants whenever writing or reviewing code:

1. **Atomic or compound-fault-safe writes, bounded timeouts and env isolation.** Any multi-step external write, distributed claim or server-side script must either execute atomically or carry explicit rollback/compensation that survives a second fault during cleanup. Configure explicit request timeouts/deadlines on external I/O clients, define fail-open vs fail-closed behavior explicitly, and namespace persisted keys by environment so preview or test deployments never collide with production state.
2. **Surface delivery failures and cap abuse/amplification.** Wrappers around external SDKs or upstream calls must propagate real delivery failures (never swallow rejections silently) so callers can release claims or refund quotas cleanly. Quota and rate-limit checks must neither pollute one counter when another check rejects nor allow duplicate/replay traffic to trigger unbounded external-store writes.
3. **Clean-checkout test determinism.** Automated tests must pass on a clean CI checkout with no optional local binaries (use fakes/mocks by default or skip cleanly when a binary is absent) and no multi-second real `setTimeout` sleeps (use fake timers or short configurable test intervals).
4. **Zero-noise diff hygiene.** Keep diffs tight and scoped to the task. Never reformat or rewrite untouched lines or punctuation in unrelated files or existing docs.
