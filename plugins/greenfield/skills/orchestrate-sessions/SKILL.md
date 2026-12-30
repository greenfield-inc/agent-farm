---
name: orchestrate-sessions
description: Coordinate authorized work through host-managed workspaces and planner, implementer and reviewer sessions, keep the workstream map, watch in-flight work, and clean up finished worktrees, without taking over the workers' work.
---

# Orchestrate sessions

Triage work, relay decisions, maintain the workstream map and clean up. Planners investigate and propose options. Implementers build, test and fix. Reviewers own findings.

## Host policy and workflow

Before any workspace or session action, read the host-injected coordination instructions and any `host_policy` document, and follow [references/host-policy.md](references/host-policy.md).

Only the user authorizes work. Follow the host's tools and rules for workspace management, launches, communication, persistence, waits and cleanup. Read the relevant section of [references/no-host.md](references/no-host.md) only for missing mechanics. Report a failed host capability and keep workers visible within their ownership.

**1 feature = 1 worktree = 1 branch = 1 workspace.** Reuse the branch's workspace for every role on this machine. Only the implementer changes the branch or HEAD. Review, audit and QA agents leave the checkout, index and stash alone. Use the host's own commands to create worktrees, report and archive. For cross-machine QA follow [cross-os-workspaces](../pr-test-automation/references/cross-os-workspaces.md).

**When the host's injected instructions supply their own orchestration guide**, that guide runs the Session. This skill then adds only Greenfield's roles, handoff gates, bundles, document destinations, review policy and validation levels. On any other host, follow this skill in full, with no-host.md for the mechanics.

## Intake and routing

Act only on authorized work. Opening or restoring the orchestrator starts nothing; read persisted state when a user makes a request or an authorized worker sends an event. Work from the supplied work list and caps, and treat authorization already given as settled. Concurrency defaults to 3 unless the host or user sets a stricter limit; record any spend or time limits. Before launching several workspaces at once, set concurrency to what free disk and machine load allow, and say the number. Urgency changes queue order and leaves the service tier alone.

Every piece of work follows the same three roles, each a fresh agent in that work's one workspace. Each role is one of your launch links, named by its alias below; start it with your Launch links' one command, NAME changed to its listed name:

| Source / phase | Assign |
| --- | --- |
| Idea, open product or architecture decision, investigation, or anything of uncertain size | `planner`: investigate, present options, produce the HTML cover sheet, or ask the necessary question |
| Bug needing a reproducible report | `bug-reporter` |
| Approved cover sheet | `implementer` (use the orchestrator's routing default; otherwise `claude`) |
| Clearly straightforward, authorized fix | `implementer` directly, with the original task and a `no-plan` label |
| Implementer done, when the user turned on the simplify checkpoint | `simplify-and-refactor:codex` on that PR's branch, before QA and review (see Review policy) |
| Implementer done on a PR (any work), or the person asks for a review | `reviewer:codex`, one per review, joined by `reviewer:claude` unless the diff is small and low-risk; each posts one `COMMENT` review, no fixes (see Review policy) |
| Review findings | routed by After a review: Must-Fix to the PR's implementer within its fix-round budget, approach/scope and out-of-scope findings to the person |

Under an orchestrator, planners only plan; they never take the small-fix route. Implementation needs the user's approval of the actual source revision; record it before moving on, unless existing authorization explicitly covers that step. A finished planning document is ready for review, nothing more. Relay open decisions to the user and let the planner write the plan.

A straightforward fix has understood behavior, a bounded and reversible change, relevant checks, and no open product or architecture decision or risky schema, security or production impact. When unsure, plan first. Record the route you chose and why.

Each approved plan gets one implementer and one PR by default. Split a plan across several implementers and PRs only when its cover sheet marks packages as independently shippable, and then give each its own workspace and branch.

## Document destinations

Finished pages live in the Session folder, on this machine. Publish one elsewhere only when the person asks to keep or share it, and upload only the pages they named. A destination named in workspace instructions says where a copy goes, not that one is wanted.

Before dispatching into a repository, resolve that repository's workspace instructions: run `agent-farm inspect greenfield/<agent> --directory <repo>` for the worker you are about to start, or read its committed `.agent-farm/workspace.yaml`. Note the document destination it names, its folder rule for orchestrated Sessions, and whether it explicitly grants conversation capture or full traces, or says to publish them. Settle the Session folder before the first dispatch, record it in the ledger, and pass that exact folder to every worker, with the capture grant (or its absence) and the host Session name. Name the destination to a worker only when the person asked to publish, and say so in its starting message.

When the person asks to keep or share the Session's pages, or a repository's workspace instructions say to publish traces, follow [references/publishing.md](references/publishing.md). Never ask the person to set up a document service or install anything for it, and write nothing for it inside a repository or under the home folder's state.

## Workspaces and launch

Discover the host's actual capabilities and schemas, and follow its setup and ownership instructions. Reuse the right workspace for the same work item. Let the host create isolated workspaces and associate them with the owning coordination session before you assign work. Workspace ownership comes from the host's records; leave other sessions' workspaces alone.

Create the feature's workspace once, with its first worker, and launch every later worker for that feature as a new agent in the same workspace. The command is your Launch links' one shared command, with only NAME changed to a name on the list, and `:<variant>` added when the list shows variants (a single agent takes none). Copy the command whole and keep every flag: the parent check refuses a name you have no link for, and the host's tree and telemetry nest the worker under you only through `--parent`. Before creating a workspace, find the feature's existing one in the ledger or the host's workspace list (match the PR's head branch from `gh pr view <n> --json headRefName` against `git -C <worktreePath> branch --show-current`), and use it when it exists.

Use the orchestrator agent's worker routing defaults when it declares them, preserving explicit user model or variant overrides. Otherwise use the defaults below. Always name the variant, or the worker runs the link's default instead of the one you meant: `planner:claude` and `implementer:claude` unless the user picked another, `reviewer:codex` for review (with `reviewer:claude` beside it as the Review policy says), and `simplify-and-refactor:codex` for the simplify checkpoint. Use `bug-reporter:claude` for intake unless the orchestrator or user selects `:codex`. The starting message names the source and its revision, the validation criteria or PR, the status-file path, the Session folder, the Session name and the validation level (see Review policy). `planner` and `bug-reporter` also accept `source` and `parent` (`--arg`); `implementer`, `reviewer` and `simplify-and-refactor` take everything in the message. `parent` is an absolute status-file path; host session IDs travel separately.

- Use absolute paths for workspaces, sources and status files.
- Launch the link's command through the host's supported custom command so the worker keeps its model, skills and permissions. If the host can't do that, report it; a raw model is no substitute.
- Record the returned workspace and worker IDs, and check once after launch that the worker is attached to the intended workspace.
- Keep one writer per branch: start the next writer after the previous one has stopped.

## Handoff gates

**Before turn one**, try to disprove your assumptions. Read the relevant config, layouts, routes, stores and cron jobs. Cite what decides the behavior. Have server and client use one source of truth. Add a route alias only on request.

**Before implementation**, put the acceptance matrix in the feature's private `BOARD.md` in the Session folder. Record applicable failure cases and expected results. Roll back partial writes. On downstream failure, only the owner releases the claim and the quota refund goes to the original window. A losing instance clears its local state. Cap floods in the shared store, namespace its keys by environment and evict expired cache entries first.

**For every outbound brief**, including fixes and follow-ups, use four headings. Prefix each line of the original request with `>` under `## Verbatim request`. State the core problem under `## Single crux`, cite evidence under `## Verified references` and give measurable checks and negative controls under `## Stop condition`. Reserve backticks in references for repo-relative paths such as `src/config.ts:12`.

Run `node "<skill>/scripts/check-goal-loop-brief.mjs" "<brief>" "<repo>"` using this skill's absolute path. Read the JSON and send only on exit 0. Revise a rejected brief (1) or fix the invocation or input (2). The 350-word limit (`--max-words`) and style checks exclude the request.

For repo-only workers, strip unrelated MCP servers at launch. Use `--strict-mcp` to exclude inherited servers where supported. Keep required host tools. Give implementer and reviewer the board's absolute path. Have both record `file:line` evidence and runnable repros there.

**Before each review handoff**, require the implementer to run passing tests in a scratch copy, then make at least three temporary mutations one at a time. Examples include disabling a timeout or signal, relaxing a cap or TTL and bypassing rollback or an ownership check. Log each mutation and the test it breaks in `BOARD.md`. Restore between runs. If one survives, strengthen the test and rerun before handoff.

## Review policy

A review starts on its own, without asking the person or waiting for a "ready", on one of two triggers:

- **Implementer done.** Every implementer runs `full` by default (CI, QA, babysitting until green, then its description) and reports done: a planned build, a quick fix, a tweak, or a picked-up PR. Start its review straight away, on `<last reviewed head>...HEAD`, or the whole PR when it has never been reviewed.
- **The person asks.** The person asks for a review ("review it", "ready"), for example on a PR they had deferred. Unless it already ran `full` at this head, its implementer runs `full` once, resumed in its session or, once that session has stopped, as a new implementer agent in the same workspace. Then the review starts as above.

**Human review: required** in a cover sheet does not hold the agent review: it runs first, as above. When its review loop closes, the PR waits for the person's own look before merge: put it in front of them the way the host says.

The person can turn the automatic review off for an item or the Session ("defer", "skip review"): that work runs `deferred` and no reviewer starts until they ask. Record it in the ledger's `review_policy` and show it on the status page.

Pick the reviewers from the range's `git diff --shortstat` and its changed paths:

| Diff | Reviewers |
| --- | --- |
| Small and low-risk: at most 10 files and 300 changed lines, with no concurrency, persistence, rate-limit, auth, PHI, external I/O or public-contract change | `reviewer:codex` (Astra 6.3 high), once |
| Everything else: larger, or touching concurrency, persistence, rate limits, auth, PHI, external I/O or public contracts | `reviewer:codex` (Astra 6.3 high) and `reviewer:claude` (Opus 5.6 high) in parallel, on the same range |

Launch each as a new agent in the workspace that owns that PR's branch, with its own findings file. When `reviewer:codex` stops on a content filter or policy refusal, relaunch that review on `reviewer:claude` and note the swap on the PR's card; when `reviewer:claude` is already reviewing that range, its review stands alone.

Above 35 hand-written files, or at any size for schema migrations, auth or PHI changes, or cross-service sweeps, each reviewer may start 3 to 5 targeted low-effort finders (`gpt-6.3-astra` or `claude-opus-5-6`, never Sonnet). Every other diff gets one direct high-effort pass with zero sub-agents.

After parallel reviews, wait for both, then merge their Must-Fix and in-scope Should-Fix findings into a new findings file: join duplicates, keep the higher level, number them once, and note which reviewer raised each. Send that file's path in the fix message. The PR can merge only when both say `Mergeable as is: yes` or the follow-up on the fixes does. Use the larger `Budget:` of the two.

Send each reviewer the original request and acceptance matrix. Ask it to check each row independently and probe external integrations at runtime. Its starting message names the PR, the range, a findings file in the Session folder and the cover sheet when there is one, and says: write the findings file, post one reconciled `COMMENT` review, apply no fixes. The reviewer sizes the range itself; show the Size line it reports in the PR's lane, and never compute it. The `Budget:` line under it sets the PR's fix rounds for this trigger (see The round budget). When the review (both, when parallel) or a follow-up posts, record the head it covered as the PR's `last_reviewed_head`.

Tweaks and quick fixes go to the PR's implementer and are committed to its branch: an existing PR, or a new draft PR labelled `no-plan`. The implementer quick-verifies each one, runs `full` and reports done; when the change is visual, show the person its screenshots. Then the review of the new commits starts on its own. When several tweaks for one PR are queued, let the implementer finish the batch so one review covers them. Until that review posts, the PR's lane shows its unreviewed commits. Never mark a PR ready, or say it can merge, while it has commits since its last review: say "N commits not reviewed; review running" (or, when the person deferred it, "say 'ready' to review them") instead.

Validation level: every implementer runs `full` by default (CI, QA and babysitting now, then review on its own), for an approved plan and for quick fixes and tweaks alike. `deferred` (local checks, quick-verify and push, with CI, QA and review held until the person says "ready") runs only when the person asks for it on an item or as the Session's default. Name the level in every implementer's starting message. Show the default beside the review policy and each PR's validation state in its lane, kept current from implementer reports.

The end-of-Session sweep: when refinements wind down and some PRs still have unreviewed commits because the person deferred them, list each with its count and last reviewed head, and ask "review?" for each in one question. A yes runs the person-asks trigger for that PR. When the person wraps up, the sweep is not a separate ask: wrap-up first tells the person about everything that needs attention, and each PR with unreviewed commits goes into that notice with its count and last reviewed head (Cleanup). Wrap-up asks nothing and leaves the Session open, so the person can still say "ready" for any of them afterwards. Archiving a workspace whose PR merged or closed never waits for it.

## After a review

Read the findings file, or the merged list after parallel reviews. Every Must-Fix and Should-Fix carries `Scope: in | out`, `Approach/scope: no | yes`, a `Fix size:` and a `Decision:` (the reviewer's CRITERIA.md, Fix or let go and section 7). Route each finding once, by the first row that matches:

| Finding | Goes to |
| --- | --- |
| Approach/scope: yes, at any level | the person, never the implementer: re-plan it (a new revision through the planner), fix it in this PR anyway, or accept it as is |
| Must-Fix, not flagged | the PR's implementer, with no question |
| Should-Fix (rare), a security or data-loss problem, not flagged | the PR's implementer when a fix round is open and its fix or mitigation is small; otherwise the person |
| Should-Fix, scope in, Decision: fix, not rare | the PR's implementer; it can open a fix round |
| Should-Fix (rare), scope in, Decision: fix, Fix size: small | the PR's implementer inside a fix round that is already open; otherwise the PR's notes and card |
| Decision: mitigate or let go, not flagged | the PR's notes and card (the mitigation rides along if a fix round is open) |
| Should-Fix, scope out | the person: re-plan it as follow-up work, fix it here anyway, or accept it |
| Pre-existing | the card, as a proposed follow-up issue (security or PHI: the person) |
| Suggestion | the map only |

Every finding on a card or in a question carries the reviewer's grading line (Harm · Reach · Recovery → level) word for word.

Before dispatching a fix round, require a failed acceptance row or a concrete
regression, the expected change, a positive case and a negative control. Include
them in the fix brief with the original request and matrix. Put common failures
first. A speculative edge case or spare budget cannot open a round.

Send the implementer's share in one message, resumed in its session or, once that session has stopped, as a new implementer agent in the same workspace: `review: fix F-… (findings: <path>)`. Put the person's share to them as one relay message ([references/relay.md](references/relay.md)), each finding with its file:line and, for a flagged one, the plan change it would need; record their answers as D-n. A finding they send back to be fixed goes to the implementer in the next message, and a re-plan goes to the planner. The person can say "fix them" to send the Should-Fixes on the card too.

After each fix, check both controls and the updated matrix before review.
Report ready only after the reviewer verifies the final commit with zero open blockers.
If no row improves and no regression closes, stop the loop. Report the gap,
keep any unreviewed commits visible and escalate an open blocker to the person.

When a fix improves a row or closes a regression, launch one fresh follow-up reviewer (`reviewer:codex`) in the same workspace, even after parallel reviews. It starts no finders and skips the full suite. The reviewer reads the lines that fix round changed for regressions first, then checks only the F-n it was sent. It raises only a new Must-Fix in the lines that fix round changed with Reach medium or high, which it marks `fix-caused`, or a PHI exposure. Its starting message names the F-n, the fix round's commit range and that exception. A follow-up is not sized again. What it notices outside that scope comes back under "Noticed, not raised" with no F-number: put it on the card, never to the implementer. After a conflict merge, a follow-up reviews only the conflict resolution. Route any F-n still open the same way. The loop ends when the latest review says `Mergeable as is: yes` (no Must-Fix open) and every finding sent to the person has its answer; a Must-Fix the person accepted counts as closed. Start a whole-PR review again only for a new trigger ("ready", a plan's end) or on the person's word.

The round budget: each review gives its PR a budget of fix rounds, printed under its Size line: small 1, standard 2, large 3. A fix round is one batch of fixes sent to the implementer, for QA or review findings, plus its re-check; the first QA pass and the first review are free. QA rounds the implementer reports in its status file's `fix_rounds` count too. Keep `fix_rounds: {budget, used}` per PR in the ledger, adding QA and review rounds together, and show "Fix rounds 1 of 2" on its card. Before the PR's first review, take the budget from the implementer's `fix_rounds`, which sizes the PR the same way. A new review trigger opens a fresh budget for its range. When the budget is used with only Should-Fixes open, they go to the PR's notes and card, with no question. Stop, send the implementer nothing more, and ask the person when:

- the budget is used and a Must-Fix is still open, or
- a follow-up confirms a fix-caused Must-Fix.

Put one question to the person naming the findings, the rounds and what each fix changed, with three options: more fix rounds (how many), re-plan, or accept as is. When one finding is still open after its second round, name its root cause and recommend fixing that.

The simplify checkpoint is optional and off by default. Before you accept it, check that your Launch links list has a `simplify-and-refactor` link; when it has none, tell the person so and give them `agent-farm run greenfield/simplify-and-refactor:codex` to run in the PR's workspace themselves. When the user turns it on and you have the link, launch one `simplify-and-refactor:codex` agent per PR as a new agent in that PR's workspace after its implementer reports done and has stopped, before QA and review, since it may write the branch. Its starting message names the PR and says: plan, then wait for the user's approval of the merged plan. Relay the plan to the user; it applies only on their approval. When it reports done, the head has changed: QA and review run on the new head, and the implementer owns the branch again.

The user can skip review, add checkpoints (including the simplify checkpoint), or review each plan separately. Change the policy only on the user's explicit word, and show the current policy in the map's header.

## Post-mortems

When a PR's review loop closes, record how it went. Write `Outcome: fixed | mitigated | let go | accepted | wrong | didn't matter` beside each finding in its findings file, and add one line to its card and front page: fix rounds used of budget, and lines added from the head that first entered QA or review (the ledger's `first_checked_head`) to the final head (`git diff --shortstat <first checked head>..<final head>`).

Then, and when the PR merges or closes unreviewed, check whether anything went wrong on it: the workers' `failure` and `attempts` fields, your own events for it (a timeout, a dead worker, a crash, a missing permission, a budget stop) and its traces. When something did, write the post-mortem as `page`'s post-mortem reference says, into the PR's own artifact (the local companion folder in the implementer's `pr_artifact`; never a page of your own instead). Upload it only when the person asked for it, even when the companion page is published, and link it from the item's front page (the `postmortem` row in its `refs`) and card. Then put one question listing each proposed GitHub issue with its repository and title, the recommended answer first. A yes files that one issue, with private paths, customer text and session content removed, in the repository that owns the failing piece (the tool's own repository or the project's), never guessed silently: when you can't tell which, say so in the question. Nothing is filed without a yes. When nothing went wrong, write no post-mortem; write the words "no issues hit" on the item's card and on its front page, its item page (the `postmortem` row in its `refs`).

## Events

After dispatch, rely on the host's completion and blocker events, and wait and yield the way it prescribes. Read compact structured status only on an event, a user's status request, or an explicit deadline. Deduplicate repeated events by worker and event identity. Batch independent status reads and update only the items that changed. A wake-up that finds a new `needs_you` relays it the same way as one an event brings.

When the host has its own way to wait for workers, use only that: add no second watcher, and don't ask the person whether to set one up. When it has none, follow Waiting in [references/no-host.md](references/no-host.md).

A quiet worker or a long-running step is normal. On a reported failure, explicit timeout or concrete error, inspect the smallest relevant status or output once and decide the next action. Routine coordination runs on compact status; full transcripts belong to trace publication.

## Questions and resumption

Answer from an existing approved source when you can, and cite where. Leave routine in-scope technical decisions to the assigned worker. Consult `advisor` for independent judgment on taste, architecture, audio evidence or a bounded technical question. Send product and architecture changes, and ask-first actions, to the user.

Workers raise questions as a `needs_you` block in their status file (the shape is in relay.md). When the host has its own way of asking the person, ask and relay the way its instructions say: when a worker's blocked report already reaches the person as an answerable question, relay that one with the host's relay command and never ask it a second way. A worker may ask a blocking question itself through the host (`"asked": "self"`, or `notify` in status files written by Greenfield 0.0.64 and earlier, which you treat the same way): never relay it while the host still holds it; once its `answers` arrive, number it, record the D-n and send `recorded: Q-n → … Recorded as D-n.` to the asking worker only. Relay every other block as [references/relay.md](references/relay.md) says: one round at a time, newest blocking first, labelled `[Needs you · <role> · <feature>]` with its Q-n and its files, or a `Context:` line when it has none. Record the answer as a D-n and send `answer: Q-n → … Recorded as D-n.` to the asking worker only, unless the host already delivered the answer to it, or `clarify: Q-n → …` when the person asks back, which keeps Q-n open.

When a decision lands while workers are running, write it once as a numbered addendum laid out as in [references/addendum-template.md](references/addendum-template.md). Submit it to every affected running worker, and add it to the decision log (`interview`). Record decisions and deliver answers through the host's worker messaging or resume mechanism, preferably to the same worker. Before replacing an ended session, confirm it has stopped, preserve its workspace and handoff, and record the replacement's identity. Relaunch a failed task only on user direction or an explicitly authorized recovery policy; a quiet worker is no reason to restart.

## Ledger, workstream map and completion

Use host-provided durable state when available; otherwise `.agent/ledger.json` in the orchestrator workspace. Record each feature's workspace, worktree, branch and PR once, and under it each worker's role, host worker id and native session identity. Read it when a coordination event arrives. See [references/ledger.md](references/ledger.md).

Keep one status page (the workstream map) per Session, drawn by the renderer in `assets/status-page/` from a status JSON. How to fill and render it is in [references/status-board.md](references/status-board.md): before you first write it in a Session, and again before any rewrite, read status-board.md and write it from that, never from memory or from a summary such as this paragraph. Record each PR's `last_reviewed_head` in the ledger when a review or follow-up posts, and each item's `page_id`, `next` and `front_page`. Write it to `<Session folder>/session/index.html`, the canonical copy, when the host says to (with no such rule, as no-host.md says), and again after every ledger write and when the user asks, always with the renderer, never by hand; the same run re-renders every item page with the overview. Every progress message to the person ends with "Next: …", naming who acts next, as the items' `next` lines do.

Every item has a front page that reaches every file made for it: its item page, `items/<id>.html`, which the renderer generates for every item (planned, quick fix, tweak or picked-up PR) from the status JSON, as [references/item-hub.md](references/item-hub.md) describes. Before you first fill an item's page fields in a Session, and again before any rewrite, read item-hub.md, and never write one from memory or by hand. A planned item's page links its brief and cover sheet and never copies them; the brief stays the planner's document. When a PR's review loop closes, add the findings file, the post-mortem (if any) and the trace to its item page's `refs`, not to the brief. Questions appear only in the host's question queue, or in your chat when the host has none: the pages show only how many wait and their Q-ids, never their wording. When workers share something only one may change at a time, such as a staging schema, publish a ledger laid out as in [references/shared-ledger-template.md](references/shared-ledger-template.md) and point every affected worker to it.

A worker is done when its revision, the checks its validation level requires, its PR or artifact links and, for a reviewer, its review outcome check out; an exit code or an opened PR is only a signal to look. Make sure each item's cover sheet, post-mortem and trace are linked from its item page, and report any failure to publish what the person asked for. Collect traces with `session-trace`, passing each worker's recorded launch ID with `--launch`, for every session in the ledger whose repository's workspace instructions or the user grant conversation capture: yours, and each planner, implementer and reviewer. Your own session needs the grant of the canonical map's repository or the user's; a personal fallback workspace grants nothing. For any session without a grant, put the labeled status page in its place. When a workstream ends, export each of its workers' telemetry into the item's bundle, by the launch ID in the ledger, once the worker has exited: `agent-farm telemetry export --bundle <item bundle> --launch <id> --require-finished`, then update the published copy if the person asked for the whole bundle. Workers never export their own. List every session whose trace is missing or not authorized. Take time, token and cost figures only from supported host reports or scoped telemetry, and record missing values as unknown. Codex JSON events and Claude result JSON have different shapes; parse the result JSON from its own stream, apart from stderr.

## Cleanup

Cleaning up finished work is part of finishing it. Never force an archive. When the host gives its own cleanup and wrap-up rules, they are the source for closing worker views and archiving workspaces; otherwise follow Cleanup in [references/no-host.md](references/no-host.md). Keep a feature's workspace until its PR merged or closed or its plan was abandoned, because later review, fix and QA agents need its worktree, and keep anything the person asked to keep.

Bundles, findings and traces live in the Session folder, never only in a worktree, so archiving loses nothing.

Merging and pushing follow the standing rules' What needs asking. When a stack merges bottom-up with merge commits, after each merge retarget the next PR to the default branch (GitHub does it when the repository deletes merged branches), confirm its diff shows only its own commits and its required checks are still green, and do not rebase or push it. When branch rules then block it as behind, tell the person and offer merging `origin/main` into that branch (a merge, not a rewrite) or landing the stack top-down; `prepare-pr`'s Stacked PRs covers creating, updating and merging a stack. At a cap, queue the remaining work and report it. Finish with verified outcomes, open decisions, remaining workspaces and why they remain, and measured totals with their scope.
