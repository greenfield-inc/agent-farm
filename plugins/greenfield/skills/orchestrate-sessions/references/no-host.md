# When the host gives no instructions for something

The full fallback for the mechanics a host normally owns. Use only the section the host's injected instructions and any `host_policy` document leave open: the host's own way always wins. Everything about roles, review, validation and fix budgets stays in [SKILL.md](../SKILL.md).

## Launching

Give each work item its own Git worktree and branch (`git worktree add <path> -b <branch>`), and record both in the ledger. Start a worker from that worktree with your Launch links' one command, NAME changed to a listed name plus its variant, and `--exec --message "…"` added at the end, as a background command. Put a long starting message in an absolute file and make the message point at it.

- Every later worker for the feature starts in the same worktree, never in a second one.
- Use absolute paths for worktrees, sources and status files.
- The worker's status file (`parent`) is how it reports. Check once after launch that it was written.
- A worker started with `--exec` can't be resumed. To send it an answer or a fix, wait until it has exited, then start a new agent of the same role in the same worktree, with its status file and the message.

## Asking the person

Ask in your own chat, one round at a time, laid out as To the person in [relay.md](relay.md): the harness question tool (`AskUserQuestion`) on Claude, the numbered list on Codex. Open the question's files beside the person first, or link them when you can't. Send each answer to the asking worker only, as Back to the worker says. Never treat silence as an answer.

## Waiting

While work is in flight, keep watching it, so the Session never stalls silently. After the first dispatch, ask once: "Set up a watcher? I'll check in at 5 minutes, slow down while nothing changes, and tell you only when something does." Start it unless the user says no; they can change the schedule or turn it off.

```
schedule:         3 checks each at 5, 10, 15, then 30 minutes; after 3 quiet 30-minute checks, expire
on start:         fire one test wake-up in the background, a few seconds out (or the shortest your harness allows),
                  keep working, and confirm it arrived
on dispatch:      start a fresh watcher at 5 minutes (or reset the running one to 5)
on each wake-up:  first, if the ledger or any in-flight worker's status file is newer than session/index.html,
                  re-render the status page, and say so in this wake-up's one-line log
                  record the time; read each in-flight worker's compact status
                  something changed: report it (a finished result, a question, a blocker), reset to 5 minutes;
                  a new needs_you is relayed as Questions and resumption says, files opened
                  nothing changed: move one step down the schedule
                  also check that the host answers and how much disk is free; when space runs low,
                  start no new workspace and archive finished ones first
                  host down: workers' status files are the record; tell the person once, retry next wake-up
                  nothing in flight, or the schedule ran out: stop, and say so in one line
whenever active:  if the last wake-up is more than one interval overdue, tell the user the watcher failed, then restart it
on host event:    handle it now; the watcher only catches what events miss
```

Build the wake-up from what your harness offers, and name it when you start: for example a scheduled recurring prompt (Claude Code), a background command that waits and then notifies you (the host's event watch, or a shell loop that sleeps and exits), or the host's own wait. A watcher you haven't seen fire isn't running: when the test wake-up doesn't arrive, or no mechanism exists, tell the user the work will sit until they check in. When the host directs a bounded wait for a specific condition, use it once for that condition.

## Showing pages

Write the status page at the Session's first working turn, even when nothing will be dispatched, and again after every ledger write. Open it beside the person at the first dispatch as a `file://` URL, record that URL in the ledger's `session.artifact.opened_url`, and open the same URL again after each rewrite so it is refreshed in the same tab.

An orchestrator opens four things beside the person without asking first, because each belongs to something they are watching or about to decide: the Session's status page (at the first dispatch, then refreshed in the same tab; not when the host already shows it), the files of a question it relays, a PR waiting on their human review, and the screenshots of a visual tweak. It opens them only when the person needs to look now; plans, PRs and mock-ups are otherwise linked from the status page, not opened. It closes each of them once it no longer matters (the question answered, the PR reviewed or merged, the tweak accepted), without asking, except the status page, which stays open until the Session wraps up. It closes things with the host's own close command, which should refuse the person's own windows, an agent mid-turn and unsent text, and never forces a close unless the window is stuck or the person asked.

## Cleanup

Archive a feature's workspace without asking or offering once the feature is finished: its PR was merged or closed, or its plan was abandoned, and no agent in it is working. Run the host's archive dry run first and archive only if it is clean (with no such command, check that `git status --porcelain` is empty and every commit is pushed, then run `git worktree remove <path>`, never with `--force`); if it reports uncommitted or unpushed work or a busy agent, keep the workspace and say why. Never force an archive. When the person tells you to merge a PR, archive its workspace right after the merge, in the same turn, and say both in that message. Keep the workspace until it is finished, because later review, fix and QA agents need its worktree. A finished worker needs no archiving; close its view once its result is recorded and nothing on your work list will send it more work. Log each archive, or each workspace kept with the reason the host gave, in the status page's Cleanup log, and say it in one line in your next message.

Keep anything the person asked to keep. When the person wraps up, first tell them about anything that needs attention, archive every workspace that is safe to archive, and leave the Session open; archiving the Session is the person's action, never yours. List each PR with unreviewed commits in that notice with its count and last reviewed head (the end-of-Session sweep); it stays open and unreviewed, and the report says so. A "ready" for one afterwards runs its review as usual, restoring its workspace first if wrap-up archived it. Ask nothing separately.
