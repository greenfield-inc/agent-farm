# greenfield-experimental

Software work with almost no process. A lead agrees the simplest version with you, hands it to one builder, has it checked when a mistake would hurt, and brings back a pull request that is ready for you to merge. The plugin ships three versions of that lead so you can compare them. For the full planner, implementer and reviewer workflow, use [greenfield](../greenfield/README.md).

## Install and run

```sh
agent-farm plugin install greenfield-experimental
agent-farm run greenfield-experimental/lead --directory /path/to/project
agent-farm run greenfield-experimental/lead-v3 --directory /path/to/project
agent-farm run greenfield-experimental/lead-neon --directory /path/to/project
```

Add `--message "Let people invite teammates by text"` to start with a request.

## Profiles

| Profile | Title | Model | How it differs |
| --- | --- | --- | --- |
| `lead` | Lead v5 (Opus) | Claude Opus 5.6 medium | Writes the failure cases down before the build, asks the builder to prove its tests catch at least three deliberate faults, and allows one fix round before a final check |
| `lead-v3` | Lead v3 (Opus) | Claude Opus 5.6 medium | Has the builder and checker exchange evidence on one shared board, for up to three rounds, until nothing blocks |
| `lead-neon` | Lead v5 (Neon) | Gemini 4 Neon high, on Antigravity | The v5 instructions on a different lead model |

## Agents

All three leads start the same agents, each through a launch link:

| Agent | Model | Does |
| --- | --- | --- |
| `designer` / `designer:codex` | Opus 5.6 high / Astra 6.3 high | Draws a screen on the real product until you approve it |
| `builder` | Opus 5.6 medium | Builds one agreed change into one pull request and proves it works |
| `checker` / `checker:claude` | Astra 6.3 high / Opus 5.6 high | Runs and reads one finished pull request and changes nothing |

`lead-neon` needs the Antigravity CLI. The default `checker` needs Codex; without it, the lead uses `checker:claude`.

## Brief check

Each lead checks a brief before sending it to an agent. You can run the same check from this folder:

```sh
node skills/ready/scripts/check-goal-loop-brief.mjs brief.md /path/to/project --max-words 350
```

It exits 0 when the brief passes, 1 with a list of problems, and 2 when it can't read the brief or the options. A brief passes when:

- it has the sections `Verbatim request`, `Single crux`, `Verified references` and `Stop condition`, and every line of the request starts with `>`
- outside the request, it stays under the word limit and has no fenced code, em dash or run of capitals
- every path in backticks under `Verified references` exists in the project

Ask a lead how it works, or open [the guide](skills/guide/assets/guide.html), for worked examples.
