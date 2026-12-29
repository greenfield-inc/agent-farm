# Relay

How a worker's `needs_you` reaches the person, and how the answer goes back. One round at a time, newest blocking question first; batch `fyi` blocks into the map instead.

When the host has its own way of asking the person, ask and relay the way its instructions say; this page keeps only Greenfield's numbering and the lines back to the worker.

## The block

Workers write it in their status file; you only read it.

- `id`: its Q-n, or `null` until you number a question the worker asked itself. `kind`: `question`, `choice`, `approval`, or `fyi` (no answer needed). `blocking`: whether the worker waits.
- `title`, `why`: what it needs, and why it matters. `questions`: 1 to 4, each with `q`, its own `why`, and its options, the recommended one first.
- `files`, `summary`: what the person should see while answering.
- `asked`: `self` when the worker asked the person itself through the host, otherwise `relay`. `answers`: the results, in order, for a `self` question; `[]` until answered.

## Asked by the worker itself

A block with `"asked": "self"` already reached the person: the worker asked it itself through the host. Never relay it while the host still holds it. A block whose `asked` holds `notify`, the name Greenfield 0.0.64 and earlier used, is the same worker-owned block: treat it as `self` whether it is pending or answered, keep its answers, and never relay or re-ask it for that value alone. The status pages show it only by count, and on its item page as a Waiting row that links the asking worker (status-board.md).

- **Answered** (`answers` is not empty): assign the block the next free Q-n and each answer the next free D-n, record them as for an answer below, and send `recorded: Q-n → <answer>. Recorded as D-n.` to the asking worker only, with one `→ <answer>` and one D-n per question in order when the block has several. On the next rewrite its row moves to Decisions.
- **The question is gone** (a crash, an interrupt or a restart): when `answers` is empty and the host shows the worker's agent in any state other than blocked on two checks at least a minute apart, relay the block as below. One check is not enough: a worker that is told to wait runs briefly before it asks again.

Every other block, `"asked": "relay"` or with no `asked`, is relayed.

## A worker's blocked report that is already a question

When the host turns a worker's blocked report into an answerable question for the person, built from the `needs_you` in its status file, never put the same question to the person a second way: relay that one with the host's relay command, record the answer as the host's instructions say, and send the line under Back to the worker, unless the host already delivered the answer to it.

## To the person

Show the files in `files` the way the host's question mechanism does, for example as links on its card. With no such mechanism, open every file beside the person first; they belong to the question, so open them without asking, and link them where you can't. When `files` is empty, find where the question's context lives (a page and anchor, a PR comment, a file and line, a decision) and add a `Context: <where the context lives>` line to the round instead. The status pages never show a question's wording: only its Q-id, in the overview's pointer and its item page's Waiting row. Then put the round:

```text
[Needs you · <role> · <feature>] Q-n <title>
1. <question>?                                        (<header>)
   a. <option> (recommended): <consequence>
   b. <option>: <consequence>
   Why: <why>
Files   <each file, linked or opened beside you>
Context: <where the context lives>                    (only when there are no files)
```

When the host has its own question mechanism, put the round through it as its instructions say, the worker's blocked report included. Otherwise, on Claude, put the questions through the harness question tool (`AskUserQuestion`) once the files are open, the recommended option first; on Codex, use the numbered list above, answered as "1a". Keep the worker's options and wording; add only the label, and the Context line when there are no files.

## Back to the worker

- **Already delivered.** When the host typed the answer into the worker's tab or session itself, record the D-n with its Q-n and send nothing more. You own that D-n; the worker continues and cites the Q-n.
- **An answer.** Record each question's answer as the next D-n in that work's decision log (the bundle's, with `interview`), or in the map's Decisions log when the work has no bundle. Send one line to the asking worker only: `answer: Q-n → <the answer, quoted exactly when it is free text>. Recorded as D-n.` Nobody else gets it; a decision that changes other running work goes out as an addendum.
- **A question back.** Send `clarify: Q-n → <the person's question>` to the asking worker, even when you can answer it yourself from an approved source (then add your answer and its source after it, and show the person the same), so the worker adds it to `why`. Q-n stays open and nothing is recorded; relay its next report the same way.
- **A clash.** Q-n are unique per Session. When a worker's id is already used in the map, relay it under the next free Q-n and answer `answer: Q-9 (raised as Q-3) → …`.

Never answer a product question for the person, and never treat their silence as an answer.
