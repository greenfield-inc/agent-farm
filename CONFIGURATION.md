# Configuration files

The central authoring directory is `~/.config/agent-farm/`. Every command
accepts `--config-root DIR` to use another directory. The CLI ignores the
`AGENT_FARM_CONFIG_ROOT` environment variable; Agent Farm sets it only for
generated launch bundles, which read it at dispatch time. The bare
`agent-farm` menu, `init`, and `doctor` always use `$HOME/.config/agent-farm`.

```text
settings.json                  Host settings: telemetry, usage, provider, default_plugin, mcp, registry, subagent_limit
profiles/
  planner.yaml                 CLI entry point with claude and codex variants
  implementer.yaml             CLI entry point: agent: implementer
agents/
  planner.md                   Agent configuration + instruction body
  planner-codex.md             The Codex variant's agent
  implementer.md
  socrates.md                  Child agent, selected by a parent definition
skills/
  create-ticket/
    SKILL.md                   Shared skill description + workflow instructions
    metadata/
      codex.yaml               Codex UI metadata and invocation policy
    references/
      intent-handoff.md        Supporting guidance
      socrates.md              Shared premise-review rubric
workspace.yaml                 Optional personal fallback workspace
overlays/
  my-project.yaml              Personal project settings
instructions/                  Optional shared instruction includes
references/
  orchestra/                   Shared reference folder, selected by agents
    zones.md
    rubrics/backend-api.md
plugins/
  greenfield/                  Installed plugin namespace
    plugin.yaml
    profiles/ agents/ skills/ instructions/ references/
.plugins/
  greenfield.json              Install receipt; do not edit
registry-sign-in.json          One-hour sign-in kept by `agent-farm publish`; do not share
```

The top-level `profiles/`, `agents/`, `skills/`, `instructions/`, and
`references/` directories are the unnamed local namespace. An agent may also be
`agents/<name>.yaml` or `agents/<name>/agent.yaml`; having more than one of these
forms for the same name is an error. Each installed plugin
has the same five-section layout under `plugins/<name>/`. A plugin source directory is also a valid config
root, so `agent-farm run planner --config-root /path/to/plugin` remains the
development workflow.

## Plugin and profile names

Use `plugin/profile` to select an installed profile unambiguously, for example
`agent-farm run greenfield/implementer`. Append `:variant` to pick one of a
profile's [variants](#variants), as in `greenfield/implementer:codex`. Qualified names contain exactly one slash;
both components use lowercase letters, digits, `_`, and `-`, beginning with a
letter. `run`, `inspect`, `load`, and `unload` all accept qualified names.

A bare name searches the local namespace and every installed plugin. It works
when exactly one candidate exists. If several plugins publish the name, Agent
Farm stops and lists all qualified candidates. Set `default_plugin` in
`settings.json` to make a bare name prefer one plugin while leaving explicit
qualified names unchanged:

```json
{
  "default_plugin": "roles"
}
```

`agent-farm profiles list` prints each qualified name, plugin version, and an
ambiguity marker. `inspect`, `--explain`, `--print-launch`, bundle manifests, and
each bundled `agent.json` include plugin/version metadata. The trace identity is
`plugin/profile@version`; local definitions use `local/profile@local`.

## Plugins

```sh
agent-farm plugin install                 # the bundled default, greenfield
agent-farm plugin install greenfield      # another bundled plugins/<name> folder
agent-farm plugin install /path/to/plugin # any plugin source directory
agent-farm plugin list                    # name, version, source, profile count
agent-farm plugin uninstall NAME
agent-farm plugin validate SOURCE         # check a plugin source without installing
agent-farm plugin pack SOURCE OUTPUT      # create a checksummed plugin package
```

Installed content lives under `plugins/<name>/`, with one receipt at
`.plugins/<name>.json`. An install or update holds a shared lock but compares
and writes only that plugin's files and receipt. `plugin uninstall NAME` removes
receipt-owned files only when their hashes still match; modified and missing
paths are reported, and changed files are left in place.

If install finds an older flat (pre-namespace) receipt, it stops without moving
or deleting anything. The error names the receipt and asks you to migrate the
configuration into `plugins/<name>/` before retrying, so legacy cleanup stays
explicit instead of guessing which flat files are still yours.

If two plugins publish the same profile, use `plugin/profile` or set
`default_plugin`. If globally loaded profiles select the same skill directory
name, unload the current owner before loading the other plugin; see
[Source files versus native output](#source-files-versus-native-output).

### Profiles from a registry

```sh
agent-farm subscribe @night-owls/night-shift     # install, and keep up to date
agent-farm install @night-owls/night-shift       # a copy that stays as it is
agent-farm install @night-owls/night-shift@1.0.0 # one version, also to go back
agent-farm update [@night-owls/night-shift]      # one profile, or all of them
agent-farm pin @night-owls/night-shift           # stay at this version; unpin undoes it
agent-farm remove @night-owls/night-shift
```

There is no public registry yet. To use your own, name it and the public key that
signs its list of pulled versions in `settings.json`:

```json
{"registry": {"url": "https://gallery.example.com", "public_key": "-----BEGIN PUBLIC KEY-----\n…"}}
```

Get the key from whoever runs the registry, not from its website: it is what
shows that the list is genuine even if the service is broken into.

**What is checked.** Before anything is written, Agent Farm checks the download
against the version's fingerprint, repeats the checks made at
[publishing](#publishing), and checks the signature of the list of pulled
versions. A wrong fingerprint, a bad signature, a list older than the last one
seen, or a missing file stops it with nothing changed. There is no malware scan.

**Accepting what it can do.** The first install shows every hook, command, script,
server, website and skipped permission, read from the files themselves, and asks.
So does an update that can do more, or that changes what the profile runs. Once a
profile has a hook, command, script or server, every file that is new, changed or
removed counts, because a command can use a file without naming it. Markdown, and
the profile, agent and `plugin.yaml` files Agent Farm reads itself, count only when
a command or script names them. So changes to Markdown otherwise install by
themselves: instructions are what a profile is. The answer is No unless you
choose Yes. Where there is no terminal to ask in, nothing changes, and it prints
how to accept exactly that version, with `--accept` and its fingerprint. An agent
must show you the list and wait for your yes; Agent Farm can't tell whether it
did. This is separate from [approving a repository's workspace](#trust-and-review).

**When it updates.** There is no background service. `agent-farm run`,
`agent-farm snapshot create` and the menu check first, when a profile from the
registry is installed:

- The list of pulled versions, unless that was tried in the last 5 minutes. It
  waits at most 1.5 seconds. `set global` and `load` do this too.
- New versions of subscribed profiles, at most once a day, waiting at most about
  3 seconds more. One installs itself only when it has been live for a day and
  has nothing to accept, as above. Otherwise a line says it waits for you.

A launch that uses an earlier [snapshot](#session-snapshots) checks the list but
doesn't update. Offline, launches go on with what is installed. When the newest
list is over 3 days old, each launch warns, and nothing updates by itself.

**Your edits.** An update compares the published version you had, your files and
the new version. A file only you changed, added or deleted stays that way. If you
and the publisher changed the same file, nothing changes, the files are named, and
`.plugins/merge-<name>/` in the config root holds both versions, your copies and
the `merge-my-profile-update` skill. Ask your agent to follow it; it finishes with
`agent-farm update @publisher/profile --merged`.

**Pulled versions.** A version its publisher or the registry pulled is switched off
at the next launch, before any of its hooks run, with the reason. Its skills are
also unset if you set them with `set global` or `load`. No launch uses
it, also from an earlier snapshot, and neither pinning nor a new registry address
prevents that. A session
that is already running isn't stopped. Your files stay where they are, and
`update` or `install @publisher/profile@VERSION` moves them to another version.

**For programs.** `agent-farm installed --json` prints what is installed from the
registry, without asking the registry: each profile's version, whether it is
subscribed, pinned or switched off and why, the files you edited, and an update
that waits. `install`, `subscribe` and `update` take `--preview --json`, which
downloads and checks a version, prints what it can do, what is new and the text
that changes, and installs nothing. Like the commands themselves, a preview first
saves the newest list of pulled versions and switches off a pulled profile. Hidden
characters are written out as codes; the profile's own words inside a title are
marked as `{"theirs": …}`. `installed --json` leaves out a profile whose receipt
can't be read, with a warning.

Files go in `plugins/<name>/`, with the published version in `.published.json`
there. The receipt records the publisher, fingerprint, and whether it is
subscribed or pinned. `.plugins/pulled.list` keeps the last list. An install or
update that is interrupted is undone by the next command.

### Publishing

`agent-farm publish SOURCE --registry URL --notes TEXT` sends a plugin folder to
a profile registry, where it is named `@publisher/<plugin name>`. There is no
public registry yet; [registry/README.md](registry/README.md) shows how to run
one on your computer.

1. It checks the folder as `plugin validate` does, and stops while any file or
   the notes hold a home path, an id (a UUID or a session id), a machine name,
   an email address or a secret. It names the file and line of each. The scan
   matches patterns, so it can't find a person's or customer's name.
2. It signs you in with GitHub: open the address it prints and enter the code.
   Only approved publishers whose GitHub account has two-factor on can sign in.
   The sign-in lasts an hour, in `registry-sign-in.json` in the config root.
3. It prints every file that would leave the computer, the version, the notes,
   the fingerprint, and what the profile can do on a computer that installs it.
4. It uploads only after a yes. In a terminal it asks. Elsewhere it prints a
   code, and the same command with `--yes CODE` uploads exactly what was shown;
   any change to the files, version or notes needs a new code.

The version is `--version`, else the one in `plugin.yaml` when it is above every
published version, else the next patch. After the upload it is written back to
`plugin.yaml`. Name the publisher with `--publisher` when you belong to several.

A release then waits, and only your publisher's members and the registry's admins
can see it. The command prints the page where you approve it, and offers to open
it unless you gave `--yes`. There you sign in with GitHub again, read what the release can
do and what is new, and approve it with a passkey, which makes that version live.
The first time, the page has you set the passkey up. See
[Approving a release](registry/README.md#approving-a-release).

`plugin.yaml` may carry a one-line `title` (at most 80 characters) and
`description` (at most 1000), which the registry shows. Only `plugin.yaml` and
the five sections are sent: at most 2,000 files, 1 MB each and 10 MB in all,
with no links or hidden files.

So that everything a profile can run is listed, `SKILL.md` and Codex skill
metadata must be in a plain form. Agent files are read exactly as a launch reads
them. Otherwise publishing stops and
names the line to change:

- UTF-8 text. A header starts with `---` as the whole first line and ends at the
  next `---`, also a whole line.
- Header YAML without anchors, aliases, tags or merge keys (`<<`).
- A command a skill runs as it loads is one line, `` !`command` ``, or a block
  between a line that is only ```` ```! ```` and one that is only ```` ``` ````,
  with no backtick inside.

A hook or tool Agent Farm doesn't recognise is listed with its whole definition.

`agent-farm publish --pull @publisher/profile@1.2.0 --reason TEXT --registry URL`
withdraws a version. This can't be undone; publish a higher version instead.

## Supported harnesses

Agent frontmatter accepts `harness: claude`, `codex`, `agy` (Google Antigravity),
or `opencode`. The same four names can be used for [profile and agent variants](#variants).
Every launch keeps the selected working directory, and native arguments after `--`
take their usual place before the message. Model `speed` remains Codex-only.

Claude and Codex use the launch behavior documented below. The two additional
harnesses use these mappings, verified against `agy` 1.6.4 and `opencode` 1.19.6.

### Antigravity (`agy`)

`model.name` passes to `agy --model`. `model.reasoning` passes to `--effort` and
accepts exactly `none`, `low`, `medium`, `high`, `xhigh`, or `max`. Launches always
pass `--dangerously-skip-permissions`.

An interactive launch uses `agy --prompt-interactive=PROMPT`. `--exec` uses
`agy --output-format json --print=PROMPT`. The value is attached with `=`, so a
prompt starting with `-` is never parsed as another option. PROMPT is one literal
argument holding the resolved instructions, paths of selected `SKILL.md` files,
and `LAUNCH CONTEXT`. With `--message`, it also has a `USER REQUEST` section
holding that message byte for byte. Compilation writes the base form at
`<route>/prompt.md` and bundles skill files in their usual `<route>/skills/`
folder. Explicit native arguments may select another mode; Agent Farm attaches
the prompt to their `--print`, `--prompt`, or `--prompt-interactive` flag, or
supplies the default mode flag when none is present.

The installed `agy` CLI has no per-launch system-prompt or isolated MCP-config
flag that Agent Farm can use. Instructions and skills therefore travel through
its documented prompt modes. It reads the user-global
`~/.gemini/config/mcp_config.json`, including servers added with `agy mcp add`,
and Agent Farm cannot exclude those servers from a launch. A profile with agent
or workspace MCP connections, or enabled telemetry agent access, is refused
rather than launched without those tools. `agy` also does not support Agent Farm
host-provider overrides, `--inherit-mcp`, global skill mounting, or native child
agents; use `opencode`, `claude`, or `codex` where those features are required,
and `mode: process` for children. Native `agy --conversation ID` resume is
available as a passthrough; Agent Farm's own `--resume` and `--print-acp`
preparation are unsupported.

### OpenCode (`opencode`)

`model.name` must use `provider/model`. It passes to `--model` and to the generated
config. `model.reasoning` is a nonempty provider-specific variant: interactive
launches put it in their generated agent config, and `--exec` also passes
`--variant`. Agent Farm uses `--pure` (no external plugins) and defaults to
`--auto` (auto-approve unless explicitly denied).

An interactive launch runs `opencode … --agent agent-farm`, using `--prompt MSG`
for `--message`. `--exec` runs `opencode run --format json …`, passing `-- MSG`
when `--message` is present and otherwise leaving the prompt on stdin for
`opencode run` to read. The selected agent is a primary OpenCode agent holding
the resolved instructions and `LAUNCH CONTEXT`. Compilation writes a base
`<route>/opencode.json`; each launch derives its final config, including model
overrides and launch arguments, at
`~/.cache/agent-farm/opencode/<content-hash>.json` and selects it with
`OPENCODE_CONFIG`. Explaining a launch writes no config file.

The generated config mounts selected bundle skills through `skills.paths` and
translates MCP connections to OpenCode `local`/`remote` entries. Bearer and stdio
credentials remain `{env:VARIABLE}` references. `opencode --pure mcp auth NAME`
provides native OAuth through `agent-farm mcp login`; the login gets a private
config under `~/.cache/agent-farm/mcp-login/`, the same isolated config
environment as a launch, and never puts a token in it.

OpenCode loads global settings even with `OPENCODE_CONFIG` set. Agent Farm
keeps the native `XDG_CONFIG_HOME` when the OpenCode directory is absent or
contains only runtime files such as `service.json` and `node_modules` and an
optional `opencode.json` with just `provider` and an optional `$schema`. Empty or
relative roots fall back to the home config for provider and skill discovery.
For nested launches, invalid roots or directories with other settings,
Agent Farm points `XDG_CONFIG_HOME` at `~/.cache/agent-farm/opencode-empty-config/`
and copies only custom providers from the native `opencode.json` into the
launch config. Both launches and login use the private directory for
`OPENCODE_CONFIG_DIR` and `OPENCODE_TEST_HOME` to exclude inherited settings
and the separate `~/.opencode` scan. They set `PWD` to the target directory,
`OPENCODE_CONFIG_CONTENT` to `{}`, and `OPENCODE_DISABLE_PROJECT_CONFIG`,
`OPENCODE_DISABLE_EXTERNAL_SKILLS` and `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS`
to `1`. Agent Farm rejects `--inherit-mcp` and host-provider overrides. Native child
agents and Agent Farm-managed `--resume`/`--print-acp` are also unsupported; use
`mode: process` and native `opencode --session ID` passthrough instead. Unlike
`agy`, OpenCode global skills are supported at `~/.config/opencode/skills` (or the
corresponding directory under `XDG_CONFIG_HOME`). When that directory exists,
the launch adds it to `skills.paths` so the isolated config still discovers it;
`AGENT_FARM_NATIVE_OPENCODE_CONFIG_HOME` preserves its location for Agent Farm
commands run inside a launch.

#### Standalone headless OpenCode jobs

Run one Stage 1 or 2 patrol per repository. Give each job one absolute
`--directory` pointing to a trusted disposable clone with read-only remote access.
Give the worker only the credentials it needs. Both OpenCode flags below
require a local run without native arguments. In Bash, set `repo` to the clone,
`task` to the assignment and `scratch` to a private directory for this job.

```bash
agent-farm run greenfield/proof-auditor --directory "$repo" --no-workspace \
  --exec --isolated-db --read-only-permissions --idle-timeout 360 \
  --message "$task" > "$scratch/events.jsonl"
```

For live QA, set `testdir` to an absolute, isolated writable directory with a
safe test build and synthetic data. Omit `--read-only-permissions` so Node,
npm, Playwright and dev servers can run. If no safe target exists, record
`blocked` with a reason in `notRun`.

```bash
agent-farm run greenfield/live-qa-runner --directory "$testdir" --no-workspace \
  --exec --isolated-db --idle-timeout 360 \
  --message "$task" > "$scratch/qa.jsonl"
```

- `--isolated-db` gives a standalone OpenCode `--exec` job a private temporary
  `OPENCODE_DB`. New snapshots and launch bundles share its temporary directory.
  Agent Farm ignores inherited parent and snapshot variables,
  reads the native provider settings and removes `PANE_*` and `AGENT_FARM_*`
  from the worker environment. It deletes the database directory when the
  child closes. Leave this flag off for linked jobs and resumes.
- `--read-only-permissions` compiles an OpenCode 1.19 `permission` policy into
  the selected agent's config. It replaces inherited `OPENCODE_PERMISSION`
  rules, omits `--auto` and denies edits, external directories and unlisted
  tools. It allows file reads, glob searches and selected Git commands,
  including `git status`, `git show` and `git fetch origin main`. Fetch updates
  local Git metadata. For GitHub inspection, use `gh pr view`, `gh pr diff`,
  `gh pr checks` or `gh issue view` in the terminal. OpenCode applies the rules
  to parsed commands. The rules deny browser flags and redirection operators
  in the text OpenCode checks. Shell patterns alone cannot isolate a process.
  Use `--build` to inspect `main/opencode.json` or `--print-launch` to inspect
  the effective `OPENCODE_CONFIG` before a run.
- `--idle-timeout SECONDS` works with any `--exec` harness. It forwards both
  output streams and restarts the deadline on each chunk. On silence it
  stops the job, writes a JSON stall event to stderr and exits with code
  124. Fractional seconds are supported. The default has no deadline.

## Profiles

Each YAML file selects `agent: <name>` and may optionally save a partial `model`
override and declared launch `args`:

```yaml
agent: implementer
model:
  name: gpt-6.3-astra
  reasoning: medium
args:
  mode: fast
```

Besides the optional display fields below, only `agent`, `model`, and `args` are accepted. A model preset may contain any
of `name`, `reasoning`, and `speed`; omitted fields keep the agent value. A
profile still cannot override the harness, tools, instructions, skills,
connections, or children. Command-line flags take precedence over the profile
preset, which takes precedence over agent defaults.

### Profile display fields

A profile may also carry what a host shows for it. All three are optional:

```yaml
# profiles/orchestrator.yaml
title: Orchestrator          # one line, at most 80 characters; defaults to the name
description: Software work. Plans, builds and reviews through its team.   # defaults to the agent's
photo: orchestrator.svg      # next to this file; SVG only
variants: …
```

The photo travels with the plugin (everything under `profiles/` is packed and
checksummed). It must pass an allowlist check, which `plugin validate`,
`profiles list --json`, `profiles set` and `agent-farm ui` run before using it
(a launch never reads the photo), with no extra dependency; when in doubt it
refuses and names the reason. A photo is UTF-8, at most 64 KB, with a root
`<svg>` that has a `viewBox`. It may use only shapes (`path`, `rect`, `circle`,
`ellipse`, `line`, `polyline`, `polygon`), `text` and `tspan`, `g`, gradients
(`linearGradient`, `radialGradient`, `stop`), `title`, `desc`, `defs`, `style`
and `use`. It may not contain `<script>`, `<foreignObject>`, `<image>`, an `on…`
attribute, a DOCTYPE or entity declaration, an `href` or `xlink:href` other than
`#fragment`, or, in a style, a CSS escape or comment, `@import`, `image-set(`,
`src(` or an external `url(`. Character references are decoded before these
checks, so `&#x75;rl(` counts as `url(`. The photo must be a regular file (not a
link) next to the profile, read with its size bounded. Hosts should show
photos only as `<img>`, which runs no script and loads nothing; `agent-farm ui`
does.

`agent-farm profiles set REF --title … --description … --photo FILE.svg`
changes them. For a local profile it edits the profile file (keeping its
comments and permissions) and copies the photo next to it as `<name>.svg`, or
`<name>-2.svg` when another local profile uses that file; nothing changes if the
edit fails. For an installed plugin's profile it
writes a display override to `profile-overrides/<plugin>/<name>.json` (and the
photo beside it) in the config root, so the edit survives a reinstall of the
plugin, which never sees it. An empty value removes the field.

`agent-farm profiles list --json` is the listing for hosts such as Pane. It
prints `{"schema": 1, "profiles": [...]}`, one entry per profile:

| Field | Meaning |
| --- | --- |
| `ref`, `name`, `plugin`, `version` | Identity |
| `title`, `description`, `photo` | Display fields with overrides merged in; `photo` is an absolute path, or null when there is none or it fails its check (then `photo_error` says why) |
| `sources` | For each display field: `plugin`, `file` (a local profile), `override`, or `default` |
| `editable` | `via: file` (a local profile) or `override`, and the profile file |
| `variants`, `default` | Each variant's agent, harness and model, default first; `null` for a single-agent profile, which has `agent`, `harness` and `model` instead |
| `command` | `agent-farm run REF` |
| `tree` | The default variant's subagents: each node has `alias`, `agent`, `mode` (`native`, `process` or `launch`), its `variant` or `variants` and `default`, `description`, a `command` for process and launch nodes (no `--parent`: a person needs none), and `children`. A link back to an agent already on the path has `cycle: true` and no children; an `any: true` link has `any` and `plugin`; a target that doesn't resolve has `error` |

An entry that fails to resolve has `ref`, `name`, `plugin`, `version` and `error` only. The text output of
`profiles list` is unchanged.

### Variants

When several profiles do the same job and differ only in harness or model, make
them one profile with variants instead:

```yaml
variants:
  claude:
    agent: planner
  codex:
    agent: planner-codex
    model:
      reasoning: high
default: claude
```

Each variant accepts exactly the fields above (`agent`, `model`, `args`). A
profile with `variants` has no top-level `agent`, `model`, or `args`, and
`default` must name one of its variants. Variants named `claude`, `codex`, `agy` or `opencode` must point at an agent
of the matching harness. Profiles also accept the experimental `neon` variant
for an `agy` agent. Agent variant sets accept only harness names. Other names
(such as `opus`) and mismatched harnesses fail resolution and `plugin validate`.

Select a variant with `NAME:VARIANT`, for example `agent-farm run
greenfield/planner:codex`. `agent-farm run` with a name and no variant launches
the default and never prompts, in a terminal too; it prints one line to stderr
naming the variant it used and the command for each other one, such as `Using
greenfield/planner:claude (default). Other variants: agent-farm run
greenfield/planner:codex`. `--resume` reopens the variant that started the
session (see [Resuming a session](#resuming-a-session)). When a launch fails
before the harness starts (the profile or variant does not resolve, or the
harness binary is missing), the error names the variant that failed and the
other variants that still resolve: `error: greenfield/planner:claude failed to
start: Missing native harness: claude. Try another variant: agent-farm run
greenfield/planner:codex`. Once the harness has started it replaces Agent
Farm's process, so a harness that exits on its own (for example, not signed in)
gets no hint. Only the interactive menu (bare `agent-farm`) asks which variant
to launch. The menu and `profiles list` show the default first, with the
model and reasoning for each variant. The list marks it with `[default]`.
`run NAME --explain` reports the selected `variant` and its `variant_source`.
The source is `default` for a bare name, `flag` for an explicit `:VARIANT`,
or `link` for a variant pinned by a launch link.

`run`, `inspect`, `load`, and `set
global` all accept `NAME:VARIANT`; `unload` and `unset global` also take it,
and remove whichever variant of that profile is loaded.

The manifest records the variant, and the trace identity becomes
`plugin/profile:variant@version`. `profile` itself stays the profile name, so
telemetry `agent_access.profiles` entries and Codex resume state are shared by
a profile's variants. Codex variants of one profile also share one private
Codex home, so don't run two of them with different skill sets in the same
directory at the same time. Plugin validation resolves every variant, not only
the default, for profiles and [agent variant sets](#agent-variant-sets) alike. The profile editor in `agent-farm ui` edits single-agent profiles;
edit variants in the YAML source.

`agent-farm run NAME` and its alias `agent-farm agent NAME` launch the complete identity.
`agent-farm load NAME` (also `agent-farm set global NAME`) links the profile's
top-level skills into the native user skill directory. Use `agent-farm loaded` to
list loaded profiles and `agent-farm unload NAME` to remove a profile's links.
Skills shared with other loaded profiles stay linked.

## Agents

Each Markdown filename is the agent identifier. YAML frontmatter defines the
harness, model/effort, description, skills, connections, and child bindings. The
Markdown body contains its instructions. Accepted frontmatter keys are `harness`
(`claude`, `codex`, `agy`, or `opencode`), `model`, `reasoning_effort`, `description`, `skills`,
`references`, `connections`, `subagents`, `args`, and one of `instructions_file` or
`instructions_files`. Child agents go under `subagents`, keyed by the name the
parent uses. Each binding needs `agent` and `mode`, and may set `description`,
`harness`, or `model`:

```yaml
subagents:
  reviewer:
    agent: reviewer
    mode: process
```

Every child binding declares `mode: native`, `mode: process` or `mode: launch`
(see [Launch links](#launch-links)); omitted modes and shorthand child names are
rejected. A native or process binding may also pin `variant: claude|codex|agy|opencode`
when its `agent` names a [variant set](#agent-variant-sets). Native children must use
the parent's harness and support one level only; native mode itself is implemented
only for Claude and Codex, so `agy` and `opencode` children use process mode.
Cross-harness children also use process mode. Shared instruction files may be
prepended with `instructions_files`. Actual agents live here whether they are
used as entry points, children, or both. A reference document such as
`skills/create-ticket/references/socrates.md` is a reusable rubric, not another
agent definition.

### Agent variant sets

An agent that is not a profile can still have a Claude and a Codex version under
one name. Write an agent YAML file that holds only `variants` and `default`, with
the same schema and rules as [profile variants](#variants):

```yaml
# agents/reviewer.yaml
variants:
  claude: { agent: claude-pr-reviewer }
  codex:  { agent: codex-pr-reviewer, model: { name: gpt-6.3-astra, reasoning: low } }
default: claude
```

`agent-farm run plugin/reviewer:codex` runs the Codex member, and a bare
`agent-farm run plugin/reviewer` runs the default with the same `Using …
(default)` line a profile prints. A child binding whose `agent` names a set runs
the set's default member; the member's `model` preset applies, and the binding's
own `model` wins over it. A set's members must be single agents, not other sets.
A set and a member can't share a file name (`agents/planner.yaml` next to
`agents/planner.md` is ambiguous), so name the Claude member `<name>-claude`.
`plugin validate` resolves every variant of every set. A suffix on a single agent
(`agent-farm run plugin/worker:codex`) is an error.

### Launch links

A launch link names an agent this one may start on demand, as its own launch:
interactive in a host tab, or headless with `--exec`. Unlike a native or process
child it is not compiled into the parent's bundle; the target resolves when it
starts, from the parent's [snapshot](#session-snapshots), so links may form cycles (a reviewer may start an implementer that may
start a reviewer). It does not inherit the parent's connections: it gets its own
and the workspace's, as a tab does.

```yaml
subagents:
  planner:  {agent: planner, mode: launch, description: Writes the plan}
  builder:  {agent: implementer, mode: launch, variant: codex, model: {reasoning: high}}
  reviewer: {agent: other-plugin/reviewer, mode: launch}
  anyone:   {mode: launch, any: true}
```

A link names an agent or a variant set, in this plugin or another
(`plugin/agent`). It may pin `variant` (only on a set), and set `model` and
`description`. `any: true`, with no `agent`, lets this agent start any agent in
its own plugin (agents only, as a named link). `plugin validate` checks that every link target exists
and that it and each of its variants resolve.

**The parent check.** Each launch gets an ID. Except with
[`--isolated-db`](#standalone-headless-opencode-jobs), the harness gets
`AGENT_FARM_PARENT=<ref>@<launch id>` in its environment, for example
`greenfield/orchestrator:claude@3f2a…`. When `agent-farm run NAME` has a parent,
from `--parent TOKEN` or else from an inherited `AGENT_FARM_PARENT`, NAME must
match one of the parent's launch or process links: by alias first, then by the
agent it names (bare or qualified). Otherwise the launch fails before any harness starts,
and the error lists the parent's links with the command for each. A name that is
the parent's native subagent is refused with "runs inside your harness, use
native delegation". The parent is checked by resolving its ref here, so a token
whose launch ID this machine never saw still works when the ref resolves. The
parent and the name are both looked up in the launch's snapshot, so a name the
installed plugin gained after the snapshot was taken is refused until a reload. A
`--resume` is not checked again: it keeps the parent and link recorded at its
first launch. A host that replays the command it ran (`run builder --parent …
--resume ID`) reopens the agent the launch recorded, even if `builder` names
something else by now, with the link's model while the parent's link still points
at that agent. With no parent (a person typing the command, or a host's New
Session), any profile or agent runs.

A matching launch link applies its pinned variant (naming another variant is
refused), its model, and its description (which replaces the agent's). The
target is looked up as an agent, even when a profile has its name. A parent ref
that names both a profile and an agent with different links is refused, because
the token can't say which one started the parent. Precedence, highest first: a command-line flag, the link,
the profile or set preset, the agent's own setting. A name matching a process
link runs the parent's compiled route headless, exactly as its dispatcher does.

An agent's instructions start with its links. Outside Pane, a Claude or Codex
agent is told to start them with its [subagent tools](#subagents). Inside Pane,
in launches a host prepares (`--print-launch`, `--print-acp`) and on other
harnesses, it gets the shared command once, then one line per link, as below. The
agent's own text follows, and `LAUNCH CONTEXT` stays last. An agent with no links
gets no such block.

```text
Launch links. Start an agent with this command, changing only NAME to a name below: … Any other name is refused:
/usr/local/bin/agent-farm run NAME --snapshot /work/session/.agent-farm/snapshots/9c41… --parent greenfield/orchestrator:claude@3f2a…
Names (variants in brackets, default first; pick one as NAME:VARIANT):
- greenfield/planner (claude, codex): Writes the plan
- greenfield/implementer:codex, your builder link
- other-plugin/reviewer
- greenfield/<agent>, any agent in greenfield
```

A name with no variant runs the default, and an agent
with no brackets has no variants. An `any: true` line stands for any agent in that
plugin, with any of its variants.
A line says `your <alias> link` when the alias differs from the agent's name.
When two links name the same agent, each line gives its alias as the name instead,
so the right link's settings apply.

The command uses the CLI that started this launch (passed on to children in
`AGENT_FARM_CLI`), `--config-root` when it isn't the default, and `--snapshot`
with the launch's snapshot folder as an absolute path; a path that
needs quoting is single-quoted, literal in a POSIX shell. On Windows its paths use
forward slashes, because Git Bash drops unquoted backslashes, and double quotes,
which Git Bash, PowerShell and cmd all read (single quotes when the path has a
character that double quotes expand). It also names `agent-farm.cmd` when the
CLI's folder has no extension-free `agent-farm`. A host that opens a tab for a
child runs the command, with the name filled in, as the tab's command.

**Not a security boundary.** An agent with a shell can unset
`AGENT_FARM_PARENT` or leave out `--parent`. The check catches wrong and stale
names, keeps a host's tree of who started whom truthful, and records the
parent, which is all it is for.

### Subagents

**Background agents run without permission prompts**, like every Agent Farm
launch, and nobody is watching them. Read [Launch permissions](docs/operations.md#launch-permissions)
before starting any.

Outside Pane, a Claude or Codex agent with launch links or process children is a
lead: it can start those agents, message them and get their results, on either
model. It gets one MCP server, `agent_farm_subagents`, with these tools. The same
actions are CLI commands that print JSON; in the lead's own shell they need no
`--lead`. In your own shell, `--lead` takes its launch ID; an agent's shell can act
only for that agent and refuses another `--lead`.

| Tool | Command | What it does |
|---|---|---|
| `list` | `agent-farm subagents list` | The agents it can start, and those it started with their status and last result |
| `start` | `agent-farm subagents start NAME --message TEXT` | Starts an agent in the background and names it, such as `builder-1`. Takes `directory`, `model`, `reasoning`, `speed` and `args` |
| `send` | `agent-farm subagents send AGENT --message TEXT` | More work, or an answer. The agent keeps its conversation |
| `wait` | `agent-farm subagents wait [AGENT...]` | Returns when an agent finishes, asks or fails, or after four minutes (`--timeout SECONDS`) with who is still working. A nested lead's wait can last longer, until it has a place among the agents at work |
| `stop` | `agent-farm subagents stop AGENT` | Ends the agent, its commands and any agents it started. A message sent meanwhile runs afterwards |
| `report` | `agent-farm subagents report --message QUESTION` | For a subagent: asks its lead a question |

- **Who can message whom.** A lead and the agents it started, nobody else. A
  subagent with links of its own is the lead of what it starts.
- **Results.** An agent's final reply is its result. `wait` returns each result
  once; `list` keeps the last one.
- **Questions.** The agent calls `report` and ends its turn. Its status is
  `question`, and the lead's next `send` is the answer.
- **Busy agents.** A message to a working agent waits for its turn to end. Each
  message is delivered at most once. When a turn ends before the harness showed it
  had the message, the result says `"message": "unclear"`; it is not sent again.
  A message can be up to 10,000 characters, so put a longer brief in a file.
- **How many at once.** Four across a lead and everything started under it; the
  rest wait. Set `"subagent_limit": 6` in `settings.json` to change it. An agent
  blocked in its own `wait` doesn't count, and gets a place back before `wait` returns.
  Known limit: cancelling a nested lead's `wait` can briefly let one more agent run.
- **Failures.** After a crash, a usage limit or a stop, the result has the error
  and the last output, and lists messages that were waiting as `not_sent`. Nothing
  restarts by itself. A later `send` continues the conversation. Agent Farm ends
  only processes it knows the agent started, and says so when it can't tell.
- **Closing the lead.** Working agents finish their turn and waiting ones don't
  start, at any level: agents started by its agents wait for the top lead too.
  Resume the lead and the queue continues and it can collect the results. This also works after
  `--switch-profile`.
- **Workspace.** A lead launched with `--no-workspace` starts its agents without
  one too.
- **Files.** Agent Farm doesn't stop two agents from editing the same files. Give
  each its own `directory`.

There is no service: each turn is one background process that continues the
harness's own conversation. Agents on `agy` and OpenCode can't be started this way
yet; the launch command still runs them.

`agent-farm subagents events --follow --lead ID` prints one JSON object per line
for the lead and everything started under it, for another program to show. Each has
`seq`, `at`, `event`, `id`, `name` and `lead`. The events are `started`, `sent`,
`working`, `reported`, then `done`, `question`, `failed` or `stopped`.

Messages, replies and raw harness output are kept, readable only by you, in
`~/.local/state/agent-farm/subagents/`. Agent Farm never deletes them; delete a
lead's folder there to remove its records. This is separate from telemetry, so
turning content capture off doesn't stop it.

Inside Pane, agents use `runpane` instead: these tools aren't added and the
commands refuse to run.

Agents may also declare launch arguments in frontmatter:

```yaml
args:
  mode:
    values: [standard, fast]
    default: standard
    description: fast makes the lead do every package itself
  review:
    values: [none, final, full]
    default: final
  parent:
    type: path
    description: status file to keep current
  source:
    type: string
```

Each argument is either an enumeration with a nonempty `values` list or a
free-form `type: string`/`type: path`. `default` and `description` are optional;
an enum default must be one of its values. Argument names use the same lowercase
configuration-name rule as agents. Paths are passed through literally and are
not resolved or checked for existence.

### Session snapshots

A snapshot is a frozen copy of what a launch can resolve, so a team of agents
runs one version of its plugins while the installed copy is updated. It holds
the files each installed plugin's receipt lists, plus files added to its
`profiles/`, `agents/`, `skills/`, `instructions/` and `references/` since; a
receipt that lists them all, without its source path; the config root's own `agents/`, `profiles/`, `skills/`,
`instructions/` and `references/`, with a symlink copied as the file or folder
it points to; and `default_plugin`. A file the receipt doesn't list is left out
when it is outside those folders, its name or a folder it is in starts with a dot
(`.env`, `.venv`) or is `node_modules` or `__pycache__`, or it is over 5 MB.
Also left out are `.DS_Store`, `Thumbs.db` and `desktop.ini` files, even listed
ones, and a listed file deleted from the folder. Writing a new snapshot names the
files added in place on stderr; reusing one prints nothing.
Except with [`--isolated-db`](#standalone-headless-opencode-jobs), it lives at `<launch directory>/.agent-farm/snapshots/<digest>/`, reads as a
config root, and is never changed once written: the same installed files give
the same folder. It sits outside `.agent-farm/generated/`, so a Pane Session move
copies it with the Session folder. Workspaces, overlays, connections, provider,
telemetry settings, records and trust still come from the real config root.

`agent-farm run` and `agent-farm agent` pick the snapshot they resolve from in
this order:

1. `--snapshot PATH`.
2. On `--resume ID`, the snapshot in the launch record.
3. An inherited `AGENT_FARM_SNAPSHOT` (ignored when empty or with `--isolated-db`). It wins over
   `--config-root`, so when its plugins differ from those installed in the
   config root in use (a plugin added, removed, or reinstalled with any file
   changed, by its receipt's checksums, or with files added in place), or its `default_plugin` differs, the launch prints `Resolving from AGENT_FARM_SNAPSHOT=PATH,
   which differs from what is installed in ROOT (set AGENT_FARM_SNAPSHOT= to
   resolve from --config-root)` on stderr. A snapshot that matches stays quiet.
4. Otherwise a new snapshot of what is installed, in the launch directory.

`--resume ID --reload` skips the first three and takes a new snapshot of what
is installed. `--reload` needs `--resume`, and can't be combined with
`--snapshot`. A relative `PATH` or `AGENT_FARM_SNAPSHOT` resolves against the
launch directory (`--directory`), so a host can name a snapshot inside a Session
folder that has moved. A record stores the snapshot relative to its launch
directory when it is inside it, with `/` separators; a resume resolves it against
its current `--directory` first, so it still finds the snapshot after the
folder moved, then against the directory it recorded.

Everything a launch resolves comes from its snapshot: the parent check, its own
bundle, a process link started by name, and a resume. Unless you use
`--isolated-db`, the harness gets
`AGENT_FARM_SNAPSHOT` with the snapshot's absolute path (empty for a bundle
built without one), and each launch-link line carries `--snapshot`, so children
and grandchildren share the parent's folder rather than copying it. The trace
identity's version comes from the snapshot's `plugin.yaml`. `--explain`,
`--print-launch` and `--print-acp` add `snapshot` (the digest) and
`snapshot_path`, and telemetry adds `agent_farm.snapshot`.

A snapshot is checked against its `checksums.json` on every use, ignoring the
`.DS_Store`, `Thumbs.db` and `desktop.ini` files a file browser leaves.
`checksums.json` uses `/` separators, so a snapshot moves between operating
systems. A launch that would take a new snapshot reuses a folder of the same name
only when it holds exactly the files hashed now; otherwise it replaces it, so a
folder committed to a repository can't stand in for the installed plugins. One
that is missing, fails its checksum, or was written in a newer format than this CLI
reads is refused with an error that names Reload profile and `--resume ID
--reload`. Agent Farm never falls back to the installed plugins for it. When a name
doesn't resolve from a given, recorded or inherited snapshot, the error ends with
`Resolved from snapshot PATH, taken TIME.`

A host creates one before it launches:

```bash
agent-farm snapshot create --directory /work/session --json
# {"path": "/work/session/.agent-farm/snapshots/9c41…", "digest": "9c41…", "plugins": {"greenfield": "0.1.1"}}
```

Without `--json` it prints the path. Agent Farm deletes no snapshots: they go
with their folder, and deleting one is safe for any launch that doesn't name it.
In a repository, add `/.agent-farm/snapshots/` to `.gitignore`, as for
`.agent-farm/generated/`; Agent Farm prints a hint once.

## Launch overrides and context

The repeatable `--arg key=value` flag sets declared arguments. An undeclared
key stops the launch. The error lists the accepted arguments and shows a
retry command for the same target. The command omits all `--arg` values,
the message and native arguments. Add back any inputs you need.

`--model`, `--reasoning`, and `--speed` override the entry agent's settings for
that launch.
Native and process child bindings can set `inherit_overrides: true` to take the parent's
explicit model name and reasoning from a preset, workspace or command line.
Each unspecified field keeps its child setting. A model name also selects
the parent harness for that child. Speed stays local to the entry. Reasoning and speed use the same
harness-specific validation as agent frontmatter. Speed is Codex-only and
accepts `standard`, `fast`, or `ultrafast` (Codex's `service_tier`; `standard`
is Codex's `default` tier); any non-Codex agent with a speed fails to load.

For an agent that declares the arguments above:

```bash
agent-farm run my-implementer \
  --model gpt-6.2-sol --reasoning medium --speed ultrafast \
  --arg mode=fast --arg review=full
```

Process children's dispatchers accept the same flags. Dispatcher flags override the
compiled child settings. Arguments stay local to each launch.
A dispatcher given `--message` starts the child with no stdin, so it runs the
same in the foreground or from a background shell that leaves stdin open.
Without `--message`, the child reads its prompt from stdin.

CLI model flags are reported as `override: ad hoc`; a saved model preset is
reported as `override: preset`. Because agent instructions may be tuned for
their configured model, an ad hoc override should be treated as an experiment.

The entry identity always ends with this exact launch-context format, with
declared arguments in declaration order and defaults included:

```text
LAUNCH CONTEXT
headless: true
mode: fast
review: final
parent: ../worktrees/invoice-pdf/.agent/status.json
source: docs/agent/plans/invoice-pdf/handoff/WP-01.md
```

`headless` is `true` for `--exec` and every `--print-launch`, and `false`
otherwise, including `--print-acp`. Claude Code receives the block through
`--append-system-prompt`. When instructions and native agent definitions together
exceed 16,000 characters, Agent Farm passes the full prompt through
`--append-system-prompt-file` to stay within the Windows command line limit.
Large native agent definitions also use a file in print mode. In interactive
mode, each affected agent gets instructions to read its own prompt file first.
These files live under `~/.cache/agent-farm/claude/`. `--explain` shows the text inline.

Codex receives the block through `developer_instructions`, `agy` in its prompt,
and OpenCode in the generated primary agent's prompt (see
[Supported harnesses](#supported-harnesses)). A Claude resume also gets it from a
`SessionStart` hook (see [Resuming a session](#resuming-a-session)). It is present whether or not a
message is supplied. Arguments are context only: there is no templating or
substitution into instructions, skills, or frontmatter.

Launch-specific state is materialized as a separate content-addressed bundle.
Its identifier includes the resolved model, arguments, their sources, and the
headless state. The original compiled bundle remains immutable, both bundles
remain checksum-verified, and launches with different argument values cannot
invalidate one another. The selected route's generated `agent.json` records the
same resolved launch metadata as `--explain`, `--print-launch` and `--print-acp`.

Within a plugin, bare profile-agent, child-agent, and skill references resolve
only in that plugin, regardless of what else is installed. A child may explicitly
use another plugin (`agent: shared/socrates`), and a skill entry may do the same
(`shared/review`). Missing dependencies fail validation and launch with the
plugin name; `inspect` records resolved cross-plugin dependencies. Cycles,
connection merging, native-child harness matching, and the one-level native-child
limit apply across namespace boundaries. Instruction paths stay inside the
plugin that owns the agent (or the config root for local agents).

## Skills

`SKILL.md` frontmatter provides the skill name and description; its body defines
the workflow. Supporting documents remain in `references/`; executable helpers
and assets keep their own appropriate directories. Agent definitions select
skills by directory name.

`metadata/codex.yaml` contains the existing Codex-native metadata schema:

```yaml
interface:
  display_name: Create Ticket
  short_description: Preserve intent and outcomes in tickets and Grain
  default_prompt: Use $create-ticket to capture intent and outcomes.
policy:
  allow_implicit_invocation: true
```

These settings describe how Codex presents and invokes the skill. They do not
declare child agents. The launcher preserves their bytes when translating the
filename; it does not reinterpret policy or infer a Claude equivalent.

## Shared references

A skill's own `references/` folder belongs to that skill. When several skills
and agents cite the same documents (a review rubric, a zone table, report
formats), put them in a top-level reference folder and select it from each agent
that needs it:

```yaml
---
harness: claude
model: claude-fable-5-2
skills: [do, discussion]
references: orchestra
---
```

`references` names exactly one folder, `references/<name>/`, in the agent's own
plugin (or the local namespace). A qualified name such as `orchestra/orchestra` (the `orchestra` plugin's
`references/orchestra/` folder, used from any other plugin)
selects another plugin's folder, following the same cross-plugin rules as
skills. The folder must exist and contain at least one file. Agents without the
field get no references; children do not inherit them, so select the folder on
every child that reads it.

The compiler copies the folder into that agent's bundle at
`<route>/references/`. The files are checksummed with the rest of the bundle,
and an edit produces a new bundle. Every launch of the agent, whether it is the
entry point, a process child, or a native child, gets this line in its instructions:

```text
Bundled references: /…/.agent-farm/generated/<bundle>/main/references. A path written as `.references/<path>` in your instructions or skills means /…/main/references/<path>; read it from there, not from the repository.
```

Skills can therefore cite `.references/zones.md`, the layout used by skill
repositories that sync a shared `.references/` directory into each project.
Agent Farm never writes that directory into the repository. `agent-farm load`
and `set global` install only skills, so references reach agents through
`agent-farm run`.

## Prepared launches and native arguments

`--print-launch` prints JSON containing `argv` (including `argv[0]`), `cwd`,
`bundle`, `env`, `launch`, effective `telemetry`, the [MCP mode](#your-own-mcp-servers) as `mcp`, profile/plugin/version, trace identity, and
cross-plugin dependencies; `env` contains only Agent Farm's own overrides, never
inherited values. Native arguments go after `--` or through repeatable
`--native-arg` options, precede the message, and replace the default headless
flags when supplied. Consumers spawn the printed `argv` verbatim and must not
assume `argv[0]` is the harness binary.

```bash
agent-farm run my-profile --print-launch --message 'Summarize this project' -- -p --output-format json
```

For the same profile, workspace, and canonical repository directory, Agent Farm
keeps the runtime Codex home and its session files stable across plugin updates,
profile edits, and Agent Farm upgrades, so later launches can resume the same
thread. A different profile, workspace, or directory uses a different home;
process child routes also have separate homes. Bundles remain content-addressed
and integrity-checked, while skill links in the runtime home refresh on launch.
The check ignores caches a skill leaves in its bundled folder (`.venv`,
`__pycache__`, `.pytest_cache`, `node_modules/.cache` and an untracked
`uv.lock`), so they don't block a resume. Any other added or edited file is refused.

### Resuming a session

Every launch gets a launch ID, recorded with the profile or agent name, its
variant, harness, directory, entry kind (`profile` or `agent`), the
[snapshot](#session-snapshots) it resolved from, and the parent
launch ID, parent ref and link when it has a parent, under
`~/.local/state/agent-farm/launches/`. Headless launches (`--exec`, process
children) are recorded with `headless: true` so they can be found; they can't be
resumed, except that a lead continues its own [subagents](#subagents). `--explain` writes nothing, and `--print-launch` and `--print-acp` give
the printed launch an ID for its parent token and telemetry without a record.
Claude uses an interactive launch's ID as its own session ID. Codex picks its own, so Agent Farm finds the
top-level Codex session the launch started in its runtime Codex home. This managed
resume flow supports Claude and Codex only. `agy` and `opencode` launches are still
recorded for launch relationships, but get no reported resume ID; use native
`-- --conversation ID` or `-- --session ID` passthrough respectively. Agent Farm's
`--resume` rejects those two harnesses.
`--resume ID` reopens that conversation:

```bash
agent-farm run greenfield/orchestrator --resume 0c6d0d57-2f8b-4c8e-9a47-5b1f9e2f3a10
```

With a bare profile name, a resume uses the variant
that started the session, so a session begun on `:codex` resumes on Codex even
when the default is Claude. Naming a different variant, or a different profile,
is an error, because the conversation belongs to the other harness, unless you
add `--switch-profile` (below). If the
session closed before anything was saved, Agent Farm starts a new conversation
under the same ID. An ID Agent Farm did not record is passed to the harness as
a native session ID. `--resume` works only for interactive launches, and it
cannot be combined with native resume arguments such as `-- --continue`; those
leave session identity to the harness. With `--exec`, a native resume also gets
a fresh Agent Farm launch ID so child launches can identify their parent.

A launch started through a [launch link](#launch-links) resumes as the agent it
recorded (see that section). A resume resolves from the snapshot in its record,
so a profile, agent or variant removed from the installed plugin since then
still resumes, with the files it started with. `--resume ID --reload` instead
takes a new snapshot of what is installed and records it. A record written
before snapshots (Agent Farm 0.3.0 and older) resolves from what is installed:
when its name no longer resolves there, the resume starts nothing and exits
non-zero with `Session ID was started as greenfield/implementer:opus, which this
Agent Farm no longer has. Start a fresh Session.`

`--resume ID --switch-profile` continues a Claude conversation under the
profile the command names, for example after a Pane Session switches its lead
to another profile:

```bash
agent-farm run greenfield/reviewer --resume 0c6d0d57-2f8b-4c8e-9a47-5b1f9e2f3a10 --switch-profile
```

The named profile resolves as a fresh launch would (a name without a variant
gets its default), from `--snapshot`, `--reload` or the record's snapshot as
for any resume, and the recorded profile no longer needs to resolve. The launch
gets a new launch ID and record, with the recorded conversation as its
`native_session_id` and the old ID as `switched_from`; it prints the new ID as
`AGENT_FARM_SESSION_ID`, so resume the new ID from then on, without the flag.
The old record is kept. When the named profile and variant are the ones
recorded, the flag changes nothing. The switch is refused, starting nothing,
when the two profiles run on different harnesses (a Claude transcript means
nothing to Codex) and between Codex profiles, because Codex keeps each
profile's threads in that profile's own runtime Codex home. It is also
refused when the ID has no launch record, or when the recorded Claude session
has no saved conversation, so a switch never prints a new ID for an empty
conversation; the old ID still resumes as before. The harness and
no-conversation errors end with `Start a new session instead: agent-farm run REF`.

Claude Code keeps the original system prompt on `--resume`. Every
Claude `--resume` (with or without `--switch-profile` or `--reload`) also passes
`--settings` with a `SessionStart` hook that gives Claude this launch's
instructions as `additionalContext`, headed `AGENT FARM PROFILE INSTRUCTIONS
(REF, TIME)` and saying they replace any earlier profile instructions in the
conversation. The hook runs the Node that runs Agent Farm, with no shell, to
print a file under `~/.cache/agent-farm/resume-context/`, named by its content,
with TIME set when it runs: Claude ignores a context identical to one already in
the conversation, which would otherwise lose a switch back to an earlier profile.
It runs on every `SessionStart` of that Claude process (the resume, then any
`/clear` or compact). Claude uses only the last `--settings` it is given, so a
native `--settings` (a file or inline JSON) is read and the hook added to its
`SessionStart` hooks; one that can't be read stops the resume. Where Claude's
settings disable hooks (`disableAllHooks`, or managed settings that allow only
managed hooks), the hook doesn't run and a resume keeps the instructions the
conversation started with. Fresh launches and Codex resumes are unchanged.

A host that runs `agent-farm run` in a terminal it owns can restore that
terminal into the same conversation. When the host sets
`AGENT_FARM_REPORT_SESSION_ID=1`, each interactive launch prints
`AGENT_FARM_SESSION_ID=ID` on its own line on stderr before the harness starts.
Set the host's resume command to `{command} --resume {sessionId}` with that ID,
and Agent Farm reopens the same conversation on the same variant. For older
Pane builds, a launch with `PANE_PANEL_ID` set and no
`AGENT_FARM_REPORT_SESSION_ID` prints `PANE_AGENT_SESSION_ID=ID` instead.

Each Claude agent's generated plugin folder also has `hooks/hooks.json`, which
registers a `SessionStart` hook (startup, resume, `/clear` and compact) that
runs `hooks/session-start`. When the host sets `AGENT_FARM_SESSION_HOOK` to an
executable, the script runs `"$AGENT_FARM_SESSION_HOOK" session-start` with the
hook's input on stdin, so the host knows which conversation the terminal is on
after a `/clear` or `/resume` inside Claude. For older Pane builds, when only
`PANE_PANEL_ID` and an executable `PANE_RUNPANE_BIN` are set, it runs
`"$PANE_RUNPANE_BIN" panels conversation --hook` instead. Otherwise it exits at
once. It never prints anything, always exits 0, and stops the command after 3
seconds. Headless Claude launches (`--exec`, `--print-launch`, process
children, and native `-- --print` or `-p`) set `AGENT_FARM_HEADLESS=1`, and the
hook skips them: they inherit the host's variables but are not that terminal's
conversation. Codex launches have no hook.

### ACP sessions

`--print-acp` describes a Claude or Codex profile for an [Agent Client Protocol](https://agentclientprotocol.com)
client, such as an editor or desktop chat view, instead of a terminal; `agy` and
`opencode` profiles are rejected because no adapter configuration has been
verified for them. The client runs the
printed command, which starts the harness's ACP adapter under the telemetry
wrapper, and sends the printed session settings. The agent gets the same model,
effort, instructions with `LAUNCH CONTEXT` (`headless: false`), skills,
subagents and MCP servers as `agent-farm run`. Nothing is launched while
printing, and `--model`, `--reasoning`, `--speed` and `--arg` apply as usual.

```bash
agent-farm run greenfield/implementer:claude --print-acp --acp-adapter /path/to/claude-agent-acp/dist/index.js
```

Like `--print-launch`, the JSON reports the profile and variant, plugin, trace
identity, workspace source, cross-plugin dependencies, `bundle`, `launch`, and
the effective `telemetry` and `telemetry_access`. It also has:

| Field | Meaning |
| --- | --- |
| `harness` | `claude` or `codex` |
| `adapter` | The adapter `package` and `version` this output was verified against: `@agentclientprotocol/claude-agent-acp` 0.100.0 and `@agentclientprotocol/codex-acp` 2.5.0. Agent Farm doesn't install adapters; the client installs and pins them |
| `argv`, `cwd` | The command to spawn and its working directory, with ACP on its stdin and stdout. Spawn `argv` verbatim, as with `--print-launch` |
| `env` | Agent Farm's overrides to add to the client's environment, including the variables in the table below and, for Codex, the runtime `CODEX_HOME`; never inherited values or secrets |
| `session` | Parameters for `session/new`, and for `session/load` with the saved `sessionId`. Its `cwd` is the same directory as the top-level `cwd` |
| `model`, `effort` | The resolved model and effort, for display and checks. Claude's adapter may report the model by its alias, such as `opus` |
| `mode` | The session mode the client must select with `session/set_mode` after `session/new` and `session/load`: `bypassPermissions` for Claude, `agent-full-access` for Codex |

`--acp-adapter PATH` names the adapter file to run, relative to the current
directory: a `.js` entry runs with the Node.js running Agent Farm, and anything
else runs as is. Without it, `argv`
names the adapter's command, `claude-agent-acp` or `codex-acp`, to find on `PATH`.
`--print-acp` doesn't take `--message`, `--resume` or native arguments: the client
sends prompts and loads sessions itself. The harness must be installed, because
an adapter left to itself would run its own bundled copy instead; Agent Farm
fails if it can't find it.

How each profile field reaches the agent:

| Profile field | Claude (`claude-agent-acp`) | Codex (`codex-acp`) |
| --- | --- | --- |
| Harness | `CLAUDE_CODE_EXECUTABLE`: the installed `claude` | `CODEX_PATH`: the installed `codex` |
| Model | `ANTHROPIC_MODEL` and `_meta.claudeCode.options.model` | `CODEX_CONFIG` `model` |
| Effort, fast tier | `_meta.claudeCode.options.effort` | `CODEX_CONFIG` `model_reasoning_effort`, `service_tier` |
| Instructions with `LAUNCH CONTEXT` | `_meta.systemPrompt.append` | `CODEX_CONFIG` `developer_instructions` |
| Skills | `_meta.claudeCode.options.plugins`: the bundle route as a local plugin | the prepared runtime `CODEX_HOME`, as for a terminal |
| Native subagents | `_meta.claudeCode.options.agents` | `CODEX_CONFIG` `agents` |
| MCP servers | `_meta.claudeCode.options.mcpServers` with `strictMcpConfig`, off under the [inherit opt-in](#your-own-mcp-servers) | `CODEX_CONFIG` `mcp_servers` |
| Permissions | `mode` `bypassPermissions`, set by the client | `INITIAL_AGENT_MODE=agent-full-access` |
| Telemetry | the wrapper's OTEL environment, which the adapter passes to `claude` | the wrapper points `CODEX_PATH` at the bundle's `codex-otel.mjs`, which adds the collector settings to `codex app-server` |

MCP servers travel in each harness's own configuration, and `session.mcpServers`
stays empty, because ACP's MCP entries hold literal header and environment values.
This way a secret is still named by its environment variable and is resolved
inside the harness, as in a terminal launch.

Process children run as they do from a terminal. Each start of the command is a
new telemetry session, so a client that restarts the adapter and loads the same
ACP session records one telemetry session per process. Resume is the ACP
client's `session/load`; Agent Farm's `--resume` and launch records don't apply.
Agent Farm doesn't check Windows here.

## Local OpenTelemetry collection

Every launched session collects lifecycle telemetry by default on the machine
running Agent Farm, under `~/.local/state/agent-farm/telemetry/<session-id>/`.
Claude and Codex also get their native OTEL configuration. `agy` and OpenCode
collect the launch lifecycle span and metadata without added native OTEL settings.
This applies to interactive runs, `--exec`, bundled process children, and commands
spawned from `--print-launch` or `--print-acp`. Building, explaining, or printing a launch does not
start a receiver or create a session; reusing a printed command creates a new
session each time. Native subagents are represented by their harness's telemetry.

Each directory contains:

- `session.json`: launch metadata, trace/span IDs, running/finished state, and exit
  code or signal. A running record left after a crash or `SIGKILL` is incomplete.
- `traces.jsonl`: native spans and an `agent_farm.session` lifecycle span.
- `logs.jsonl` and `metrics.jsonl`: native events and metrics, when exported.

Each JSONL line is a standard OTLP JSON `ExportTraceServiceRequest`,
`ExportLogsServiceRequest`, or `ExportMetricsServiceRequest`, suitable for later
replay to the corresponding OTLP/HTTP endpoint. No remote export is performed by
Agent Farm. Files use mode `0600` and session directories use `0700`.

Resources carry the harness, agent/profile, plugin/version, model, workspace,
bundle, route, headless mode, OS username/UID, hostname, working directory,
sanitized command arguments, and declared launch arguments. Git repositories also
include worktree path, branch, commit, and the canonical Git common directory as
`agent_farm.project.directory`, shared by linked worktrees. Git remote URLs and
the inherited environment are not recorded. Non-Git directories are supported.

`agent_farm.session.id`, `agent_farm.session.trace_id`, and
`agent_farm.session.span_id` correlate native resources with their launch.
Process children inherit the parent session ID and W3C trace context. Every
launch also records `agent_farm.launch.id`, `agent_farm.entry.kind` (`profile` or
`agent`) and, when it has a [parent](#launch-links), `agent_farm.parent.launch.id`,
`agent_farm.parent.ref` and `agent_farm.link`. `agent_farm.profile` holds the entry
name, a profile's or an agent's. A launch started in another terminal with
`--parent` (a host tab) inherits no session ID, so the run list, the explorer and
the hierarchy nest its session under the first session recorded with the parent's
launch ID. They do the same when the inherited session belongs to another launch than
the recorded parent (`--parent` named a different launch than the shell's). `telemetry export --launch ID` still exports only that launch's own
sessions and the children that inherited its session ID; exporting a launch with
its tabs is not supported. Native trace
IDs are preserved: harnesses may start independent traces, particularly interactive
Claude sessions, so use the session attributes to join those traces.

Configure host-local storage in `~/.config/agent-farm/settings.json` (or
`--config-root`). The directory must be absolute:

```json
{
  "telemetry": {
    "enabled": true,
    "directory": "/absolute/path/to/agent-farm-telemetry"
  }
}
```

Set `telemetry.enabled` to `false` to disable collection, or override it for a
launch with `AGENT_FARM_TELEMETRY=off` / `AGENT_FARM_TELEMETRY=on`. Disabling
collection restores direct native execution and leaves native telemetry settings
alone. Process children inherit the host configuration root. Settings are not
embedded in published plugins. Remote exporters such as Langfuse and named
exporter selection are not implemented yet; only local collection is supported.

### Artifact bundle exports

Export selected sessions and their recorded descendants into an existing local
document bundle (a directory containing `bundle.json`):

```sh
agent-farm telemetry export --bundle tmp/greenfield/my-work --session current
agent-farm telemetry export --bundle tmp/greenfield/my-work --session current --max-bytes 10485760
agent-farm telemetry export --bundle tmp/greenfield/my-work --session SESSION_ID --require-finished
agent-farm telemetry export --bundle tmp/greenfield/my-work --launch LAUNCH_ID --require-finished
```

Repeat `--session` for additional roots. `--launch` takes the ID an interactive
`agent-farm run` launch reports (`AGENT_FARM_SESSION_ID`, the ID `--resume`
takes) and exports every session recorded under it, one per run, so a resumed
launch exports all of them. This is how an orchestrator exports a worker after
it exits. Subsequent exports can omit both to reuse the roots recorded in
`bundle.json`. Exports are always project-scoped; use `--project DIR` from
outside the project. `--directory STORE` selects local storage; inside a
launched session the export command inherits its collector store.

An export keeps the record of what happened, by one rule for every harness: the
log events for prompts, model requests and responses (with tokens and cost),
tool decisions and results, skills, subagent and agent messages, errors, session
start and compaction, plus `metrics.jsonl` and `session.json` (start, end and
exit). It writes them to `evidence/telemetry/<session-id>/`. Timing traces
(`traces.jsonl`) and other events, such as hook and startup housekeeping,
credential lookups and any kind a harness adds later, are left out. String
fields longer than 4,096 characters are shortened. The local store still keeps
everything.

Use `--max-bytes N` to limit the telemetry written by one export. The second
example allows 10 MiB. Pass a positive decimal integer up to 209715200
(200 MiB, the default). Each file is also limited to 48 MiB. A refresh uses
the default unless you pass the flag again.

The exporter reserves 256 bytes for `evidence/telemetry/export-status.json`
and space for every `session.json`. If they cannot fit, increase the budget
or select fewer sessions in a fresh bundle. The exporter divides the remaining
bytes among the sessions still to process, taking logs first, then metrics.
It skips whole JSONL batches that do not fit and continues looking for smaller
ones. If an earlier export contains a session missing from the new selection,
the refresh stops before replacing evidence. Use a fresh bundle to keep the
old session files out of the new export.

For Codex, the exporter filters out `codex.sse_event` chunks whose `event.kind`
matches `response.*.delta`. Completion events stay eligible for export.

Check `export-status.json` after export. `complete` means every selected
session finished. `truncated` means a size limit caused the exporter to skip
one or more batches. Both can be true. `max_bytes` gives the budget and
`session_bytes` gives the combined size of the session files. The status
file itself also counts against the budget.

- `events_over_budget` counts eligible log events skipped for size.
- `oversized_log_batches` counts log lines over 64 MiB separately. The
  exporter skips these before parsing, so their event counts are unknown.
- `metrics_left_out_bytes` counts skipped metric bytes, including newlines.

The command preserves unrelated manifest fields, including the existing
published artifact identity. In `bundle.json`, the `telemetry` record includes
the same status, roots, included sessions, launch IDs, export time and
`publication: pending`. It also records `contents: "events"`, `events.kept` and
`events.left_out` (counts per event kind), `shortened_fields` and
`traces_left_out_bytes`. The manifest groups unknown event names longer
than 128 characters or beyond the first 256 distinct names under `other`.
`delta_events_left_out` counts skipped stream chunks. Routine filtering and
field shortening leave `truncated` false.

The exporter replaces a hand-written path or unversioned object with a note
on stderr. It reuses session IDs from version 1 records, including older
exports without launch IDs. Unsupported versions and invalid IDs stop the
export before any files change.

To refresh the local bundle automatically after a launched harness exits, set
`AGENT_FARM_ARTIFACT_BUNDLE` to the absolute bundle directory before launch. The
bundle must exist by exit. Export failures are reported without changing the
harness's exit status. This does not upload anything: the parent/orchestrator
must refresh the existing artifact using the destination's publishing tools after
the process exits. Omit `--require-finished` to take an incomplete snapshot
while a session runs. Retry with the flag after exit. The flag refuses a
snapshot if a selected session or known descendant has not recorded completion.
A worker that requests its own finished export gets instructions for its
orchestrator to export after exit. A crash can leave a session unfinished
indefinitely. Keep those snapshots marked incomplete.

Captured conversation content requires `--include-content` to export, or explicit
`AGENT_FARM_EXPORT_CONTENT=on` for post-exit exports. Metadata itself can contain
private paths or tool arguments. Keep artifact access private and never bundle the
whole machine store. Exports reject symlink files/directories and are bounded to
100 roots and 500 sessions. The byte limits leave room below Grain's limits
of 50 MiB per file and 250 MiB per revision. Other bundle
files also count toward the revision limit. Concurrent exports
to one bundle fail with a lock error; retry after the active export finishes.

Project workspace instructions own provider-specific upload commands and audience
policy. Shared skills should describe the evidence contract without naming tools.

### Agent access and the local browser

Collection and agent access are separate switches. Collection defaults on;
agent access defaults off. To give every launched profile read-only telemetry
tools, add this to the trusted `.agent-farm/workspace.yaml`:

```yaml
name: my-project
telemetry:
  agent_access:
    enabled: true
    scope: project
```

Optionally restrict access to exact entry names (a profile's or an agent's, as
`agent-farm run` resolved it):

```yaml
telemetry:
  agent_access:
    enabled: true
    profiles: [greenfield/implementer, telemetry-analyst]
```

Omitting `profiles` inherits any host/overlay allowlist; if no layer specifies
one, every profile is allowed. `profiles: []` allows none. Lists replace rather
than union across layers. A personal overlay can set `enabled: false` or replace
the list. Plugin profiles require their qualified name (`plugin/profile`). The
entry profile's policy applies to its process children; native subagents inherit
their harness's tools. Rebuild/relaunch after changing workspace policy: already
running harnesses and generated bundles retain their workspace snapshot.

Allowed Claude, Codex, and OpenCode launches receive the `agent_farm_telemetry`
stdio MCP server automatically, including prepared launches. Requesting it for
`agy` fails explicitly because no per-launch MCP configuration is available. No
separate profile or skill is required. Its five read-only tools are `list_sessions`, `get_session`,
`query_spans`, `query_events`, and `summarize_sessions`. `get_session` defaults to
the current recorded session; use `session_id: current` in span/event queries.
When collection is disabled, history remains available but there is no current
session. Inspection and launch explanation report the effective policy and a
`telemetry_access` boolean indicating whether this profile receives the tools.

Project scope includes all linked worktrees of the same canonical Git common
directory. Outside Git it uses the exact canonical launch directory. Agents
cannot change the store path or scope through tool arguments. Only host
`settings.json` may configure `agent_access.scope: "machine"` for automatic
injection; repository and overlay files may only specify `project`. Machine
scope covers all projects in the selected local store, not other stores.

This is a tool-availability policy, **not a filesystem sandbox**: an unrestricted
agent running as your OS user can still read files or invoke commands itself.
Recorded arguments, tool output, and events can contain sensitive or untrusted
text; do not treat telemetry text as instructions.

Open the optional browser UI on demand:

```sh
agent-farm ui
agent-farm ui --project /path/to/repo --no-open
agent-farm ui --directory /path/to/telemetry --scope machine
```

The UI binds only to `127.0.0.1`, uses a random URL token, and validates Host and
Origin. It starts neither an agent nor collection, and stops with
Ctrl-C. A persistent, searchable session sidebar opens a conversation reader on
the right. The sidebar groups loaded sessions by full worktree path, with
collapsible groups and explicit profile labels. Distinct paths are never merged
just because their folder names match; missing worktrees fall back to the project
path or an Unknown worktree group. Group counts reflect loaded, filtered sessions.
The default Timeline shows nested activities on a wide shared time axis, retaining
the light app theme. Turn reader provides conversation content; Timeline & events
restores the earlier native spans/events list with relative-duration bars.
Session links support browser Back/Forward and direct linking; Previous
and Next move between loaded sessions. Earlier model requests and context are
collapsed, while the newest request opens with separate instructions, input/context,
and output sections. Request timing, input/output/cache tokens, and reported cost
appear beside the content. The list refreshes every five seconds; use Refresh to
update an open conversation. Timeline & events and Session details keep the raw
evidence accessible. The URL is
a local bearer capability: do not share it. `--port` optionally chooses a port.
The default scope is the current project and the store follows trusted workspace
settings; `--directory` explicitly selects a store without loading the workspace.

`agent-farm traces` remains a compatibility alias for `agent-farm ui`. Both open
the same light-themed dashboard with Sessions and Profiles navigation. Telemetry
and the telemetry MCP tools remain read-only; profile management has separate
same-origin JSON POST endpoints requiring an additional request header.

### Managing profiles in the UI

`--config-root DIR` chooses the host configuration directory (default:
`~/.config/agent-farm`). Profiles are host configuration, not files written into
the selected project. The project determines trusted workspace context when
resolving a profile. Profile inspection and validation still enforce workspace
trust, even when `--directory` bypasses workspace discovery for telemetry.

- Each profile shows its title, description and photo (as an `<img>`), with any
  local display override merged in, and the `profiles set` command that changes
  them. The list shows a title next to the name when it differs.
- **New profile** creates a launch preset referencing an existing agent, with an
  optional model override. Define agents through `agent-farm init` or configuration
  files first; this version does not edit shared agent definitions.
- Local profiles have a form for the agent reference, model/reasoning/speed
  overrides, and declared arguments. Blank overrides inherit the agent setting.
  Invalid profiles expose YAML source for repair.
- **Resolved** shows effective settings, instructions, skills, source information,
  and the workspace-controlled telemetry access decision. It does not expose
  connection objects or provider credentials. Captured instructions can still be
  sensitive; keep the local URL private.
- Plugin profiles cannot be edited in place. **Duplicate to local** qualifies
  their agent reference so the local preset retains plugin dependencies.
- **Review changes** validates with the same resolver as launches and shows the
  before/after source without writing. **Save profile** validates again and
  atomically replaces the local preset. Existing files require a matching content
  revision; stale edits and creation collisions fail instead of overwriting them.
- Writes are limited to local `profiles/<name>.yaml`; symlink write targets and
  directories are rejected. Existing comments are preserved by form edits.
  Changes affect future launches, never running sessions or prepared snapshots.

There are no profile deletion, plugin installation, agent-launch, or workspace
trust mutation controls in this first management UI.

For manual MCP configuration use `agent-farm telemetry mcp --project /path/to/repo`
(the same `--directory`, `--scope`, and `--config-root` options are supported).
This explicit command does not apply a profile allowlist; automatic injection
does. Stdout contains only newline-delimited MCP JSON-RPC.

Queries default to 25 results (maximum 100), returning `next_cursor` for more.
Session scans cap at 5,000 directory entries; each signal scan caps at 32 MiB /
10,000 records. Signal pages cap at roughly 128 KiB and oversized records include
truncation notices. Queries report partial or malformed exports; pagination is a
live view and can shift as new sessions arrive. Summaries cover their page only,
not an inferred total. Native token fields are preserved in span attributes but
are not summed across potentially overlapping spans. Missing completion is shown
as `unfinished`, never assumed to mean running or successful. Metrics remain in
the raw OTLP files; metric aggregation is not exposed yet.

### Conversation content capture

#### Hierarchical run explorer

The browser groups Agent Farm launches by their recorded parent session IDs before
filtering and pagination. A matching child brings its top-level profile session
into the list. Only sessions inside the configured scope can join that hierarchy;
an unavailable parent leaves the child independently inspectable.

The structure pane and timeline use exact trace/span parent IDs. Claude interaction
spans represent user turns; Agent/Task tool spans represent delegation, with nested
requests and tool calls underneath. Generic gen-AI chat and agent spans are also
recognized. Explicit prompt/turn IDs can group events when spans are absent, but
these groups have unknown elapsed time/completion. Harness versions differ in what
they export: full Codex turn/sub-agent boundaries and transcripts are not guaranteed.
Missing links appear under **Unlinked activity**, never inferred from timestamps.

Select a turn to read its message, activity, and explicitly captured final response;
select a child agent to inspect its own requests without mixing in its children's
transcripts. Breadcrumbs and Back links navigate ancestors. The Timeline tab shows
overlapping work on a common axis; gaps are not classified as idle. Elapsed time
comes from the selected span/session, not summed child durations. Request-level
usage/cost rolls up once per ancestor, with missing cost coverage shown explicitly.

Explorer reads are bounded to 16 linked sessions, 2 MiB per signal per session,
1,000 spans/2,000 events per session, and 4,000 spans/8,000 events per run. The
structure/timeline render at most 500 activities and depth 32. Partial scans are
marked; drill into a branch or open a child session independently to narrow the
view. The raw query endpoints retain their separate limits documented above.

#### Opt-in text recording

Conversation text is **off by default**. To record it for future sessions, explicitly
set this in host settings, a trusted workspace, or a personal overlay:

```yaml
telemetry:
  capture_content: true
```

This can record sensitive system instructions, user messages, earlier conversation
history, tool inputs/results, and model output. Anyone with access to the local
files or the allowed telemetry tools can read captured content. Setting it back to
`false` affects future launches, not already-recorded data. Capture is independent
of agent-access policy; collection must be enabled. No settings are changed by
opening the viewer.

For Claude, capture enables inline request/response-body events and native content
gates, with a 262,144-character harness limit. The reader joins bodies by exact
request/body identifiers, separates harness context from user text, and deduplicates
request spans and usage events. It does not load arbitrary `body_ref` paths.
Extended-thinking blocks are not displayed. See the
[native event and privacy documentation](https://code.claude.com/docs/en/monitoring-usage).
For Codex, capture enables native user-prompt logging; a complete context/output
transcript is **not guaranteed** by its OTEL exporter. Standard gen-AI message
attributes are rendered when present. There is no stdout interception or scraping
of native transcript files.

Old redacted sessions show “not captured”; missing prices show “not reported”, not
zero. Costs are harness-reported values, not invoices or estimates based on a
hardcoded price table. Request totals are deduplicated by native session/request
identity; partial cost coverage and scan warnings remain visible. The reader pages
five requests at a time, bounds displayed content to 96,000 characters per request
(24,000 per section), and marks truncation. Uncorrelated captured bodies are shown
separately, not assigned to an output by timestamp guessing.

### Workspace telemetry settings

The same optional `telemetry` block is accepted in a repository's
`.agent-farm/workspace.yaml`, the personal fallback `<config-root>/workspace.yaml`,
and personal overlays. It supports `enabled` and `capture_content` (booleans),
`agent_access` (the policy above), and `directory` (absolute
path), with either field omitted to inherit its value. Unknown fields, inline
credentials, and remote endpoint/exporter settings are rejected.

```yaml
# .agent-farm/workspace.yaml
name: my-project
telemetry:
  enabled: true
```

Keep machine-specific paths in host settings or a personal overlay:

```yaml
# ~/.config/agent-farm/overlays/my-project.yaml
telemetry:
  directory: /absolute/path/to/my-project-traces
```

Precedence, from lowest to highest: built-in defaults, host `settings.json`, the
selected workspace, its personal overlay, then `AGENT_FARM_TELEMETRY` for the
on/off switch. Telemetry merges field by field; an empty block inherits everything.
The fallback workspace is selected only when there is no repository workspace
file, and never receives an overlay. `--no-workspace` skips workspace telemetry
but still uses host defaults and the environment override.

Repository telemetry appears in the trust review and telemetry-only changes
require approval just like other workspace changes. `workspace show` reports the
merged workspace fields and provenance; `inspect`, `--explain`, `--print-launch`
and `--print-acp` report the effective `telemetry` values without starting collection.

The resolved workspace telemetry is saved as `workspace_telemetry` in the bundle
manifest. Process children use that snapshot rather than rediscovering the
workspace or rereading its overlay. A new launch rebuilds when workspace or
overlay telemetry changes; old repository bundles still fail if their approved
workspace bytes change or approval is revoked. Host defaults and the environment
override remain runtime inputs to each dispatch. Already printed commands retain
the effective settings they were prepared with.

Workspace telemetry affects sessions launched through Agent Farm. Global
workspace installation continues to install only connections and instructions;
it does not change telemetry for native CLI sessions launched independently.

### Collection lifecycle and privacy

With collection enabled, a supervisor inherits the terminal and streams, launches
the harness, forwards termination signals, and preserves its exit status. The
harness has a separate PID. A per-session HTTP receiver binds only to `127.0.0.1`
on an ephemeral port with an unguessable URL path; it accepts OTLP/HTTP JSON, with
an 8 MiB request limit. Local storage/listener failures warn without preventing
the harness from running. Completed exports are saved as they arrive, and shutdown
allows up to one second for in-flight requests after the harness exits.

Agent Farm configures [Codex's OTLP exporters](https://developers.openai.com/codex/config-reference/)
and [Claude Code's telemetry and beta tracing](https://code.claude.com/docs/en/monitoring-usage)
for this receiver. Native detail depends on the installed harness version and its
policy; older versions may emit only logs/metrics, and managed Claude settings can
override telemetry configuration. The lifecycle span is independent of native
telemetry support. The adapters avoid editing native config files. Explicit native
Codex telemetry overrides are superseded while collection
is enabled; inherited OTLP destinations/headers are cleared in the child.

Prompt/instruction text and arbitrary native argument values are omitted from
launch telemetry. Declared arguments with secret- or content-related names are
redacted; other declared values are recorded, so do not put secrets in innocently
named arguments. Native prompt/tool-content logging is disabled by default, but received
native events can still contain sensitive metadata such as tool errors and paths.
The collector preserves those payloads rather than claiming full content
sanitization. Opt-in `capture_content` includes native conversation payloads as
described above; stdout/stderr are never intercepted. There is no automatic
retention policy yet; remove completed session directories when no longer needed.

### Usage ledger

The usage ledger keeps one row per model request: token counts and short labels,
never prompt, response, or tool text. Rows are built field by field from a fixed
list, so nothing else in an event or transcript reaches them:

```json
{"v":1,"ts":"2026-12-17T21:04:11.120Z","machine":"m_0123456789ab","machine_name":"mac-mini",
 "source":"agent-farm","provider":"anthropic","plan":"max","model":"claude-opus-5-6",
 "harness":"claude","profile":"greenfield/implementer","launch":"…","session":"…",
 "project":"agent-farm","key":"req_…","in":1200,"out":850,"cache_read":91000,
 "cache_write_5m":0,"cache_write_1h":4100,"reasoning":null,"cost_usd":0.41}
```

- `in` is new, uncached input. Codex counts cached input (and cache writes)
  inside its input total, so Codex rows store that total minus both, the way Claude
  counts. `out` includes reasoning; `reasoning` repeats Codex's share of it.
- `key` identifies the request: Claude's request ID, Codex's response ID from a
  rollout, or for Codex telemetry and older rollouts, the conversation ID and event
  time. A key is written once.
- `project` is the repository folder name, or `null` outside a repository. It is
  never a path.
- `plan` is `max`, `pro`, and so on when the source records it, otherwise
  `unknown`. Claude transcripts never record it. `cost_usd` is set only where
  Claude's telemetry reported it.
- `source` is `agent-farm` (telemetry), `claude-transcript`, or `codex-rollout`.

Rows go in `<usage dir>/<machine id>/<yyyy-mm>.jsonl` by UTC month, with files
`0600` and folders `0700`. The usage dir is `~/.local/state/agent-farm/usage`
unless host `settings.json` sets another absolute path:

```json
{"usage": {"directory": "/absolute/path/to/agent-farm-usage"}}
```

`machine.json` in the usage dir holds the machine's ID, generated once, and a
display name, which starts as the host name and may be edited.

Two commands fill the ledger. Both may be rerun at any time and add only what is
new; a lock keeps two runs on one machine apart.

```bash
agent-farm usage index [--directory STORE]   # telemetry store; default: telemetry.directory
agent-farm usage import                      # Claude transcripts and Codex rollouts
```

`index` reads each session's Claude `api_request` and Codex `response.completed`
events, and records a finished session in `indexed-sessions` so it isn't read
again. `import` reads `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`),
the native Codex home's `sessions` and `archived_sessions`, and the Codex homes
Agent Farm launches with under `~/.cache/agent-farm/native-proof/`. It skips Claude
requests already in the ledger, so an Agent Farm request keeps its profile and plan
when `index` ran first. Codex telemetry and rollouts share no request ID, so a Codex
conversation's rows come from whichever source the ledger saw first. Run `index`
before `import`.

Claude Code deletes transcripts after `cleanupPeriodDays` (30 by default), so run
`import` at least that often to keep history.

## Host provider target

To route launches through an API gateway, set the provider, then export the
key in the environment that launches Agent Farm:

```sh
export OPENROUTER_API_KEY="..."
agent-farm provider set openrouter --base-url https://openrouter.ai/api --api-key-env OPENROUTER_API_KEY
agent-farm provider show
agent-farm provider clear
```

This writes the `provider` block of `settings.json` in `~/.config/agent-farm/`
(or the `--config-root` directory). To choose which models it routes, add
`match` to that block by hand after running `provider set`, which rewrites the block. The file is plain JSON, so it can't contain comments:

```json
{
  "provider": {
    "name": "openrouter",
    "base_url": "https://openrouter.ai/api",
    "api_key_env": "OPENROUTER_API_KEY",
    "match": "slash-models"
  }
}
```

> **Which `match` should I use?**
> - You have a Codex/Claude Code subscription AND use OpenRouter for third-party models → `"slash-models"`
> - Everything goes through one gateway (corporate proxy, single API key) → `"all"`

Supply the named variable in the child's environment. This host setting is read
at launch, stays outside plugins and bundles, and applies to Claude and Codex.
`match: "all"` routes every Claude/Codex launch through the provider and is the default when the field is absent;
`agy` and OpenCode launches reject an applicable provider override rather than
silently bypassing it.
`match: "slash-models"` routes only model slugs containing `/` (like `deepseek/deepseek-v4.1-flash` or `z-ai/glm-5.3-flash`) through the provider; models without `/` (like `gpt-6.3-astra` or `claude-fable-5-2`) use their native harness and login.
The name must start with a lowercase letter, use letters, digits, underscores or hyphens, and
must differ from the built-in `openai` provider. The URL may use HTTP or HTTPS
and must contain no credentials, query, or fragment. `api_key_env` must name an
environment variable that Agent Farm does not override at launch.

Codex receives a generated runtime `config.toml` with `model_provider` and a
provider table containing `base_url`, `wire_api = "responses"`, and `env_key`.
The profile's model still applies. Native configuration is left untouched;
native credentials and other supported files remain linked when present.
A provider launch works without a native Codex home or login. The endpoint
must support the Responses API. Use the gateway root for `base_url`: Agent Farm
appends `/v1` for Codex if it is absent, and Claude adds `/v1/messages` itself.
Native configuration settings are not copied into the generated provider configuration.

Claude receives `ANTHROPIC_BASE_URL` and all four
`ANTHROPIC_DEFAULT_HAIKU_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`,
`ANTHROPIC_DEFAULT_OPUS_MODEL`, and `ANTHROPIC_DEFAULT_FABLE_MODEL` aliases,
each set to the profile's model. The printed `ANTHROPIC_AUTH_TOKEN` is an
environment reference, such as `${GATEWAY_API_KEY}`. Because Claude treats
that variable literally, the printed argv includes a Node prefix that resolves
the reference inside the launched child, then replaces itself with Claude.
Spawn the complete argv verbatim with the inherited environment plus the
printed overrides. No key value is printed or stored in the bundle; strict
MCP mode and native stdio remain intact. The key need not exist during preparation.

Remove the provider setting to restore native launch behavior, including linking
the native Codex configuration on the next launch.

## Source files versus native output

| Authoring file | Generated Codex skill | Generated Claude skill | Generated `agy`/OpenCode skill |
| --- | --- | --- | --- |
| SKILL.md | SKILL.md, unchanged | SKILL.md, unchanged | SKILL.md, unchanged |
| metadata/codex.yaml | agents/openai.yaml | Omitted | Omitted |
| references and other support files | Preserved | Preserved | Preserved |
| Top-level `references/<name>/` selected by `references:` | `<route>/references/`, named in developer instructions | `<route>/references/`, named in the appended system prompt | `<route>/references/`, named in the `agy` or generated OpenCode prompt |

The generated `agents/openai.yaml` name is Codex's native convention. It will
still appear inside generated bundles; it is not part of the central authoring
layout. Imported skills with that native filename remain supported. A skill
containing both metadata filenames fails rather than choosing one silently.

Session bundles copy the translated files under the launch directory's
`.agent-farm/generated/`. User-level `load` builds a native layout for normalized
skills under `~/.cache/agent-farm/user-skill-layouts/`, using file links to the
central sources, and links that layout into the native user skills directory.
Existing file edits remain live. After adding/removing files or renaming a
metadata path, unload all profiles sharing that skill and load them again.
Unloading removes owned user-skill links, not source files or cached layouts.

Claude, Codex, and OpenCode user skill directories are global. Agent Farm therefore refuses
to load a same-named skill from a different plugin instead of renaming or
overwriting it. `agy` global mounting is unsupported; its prompt-based bundle
still carries selected skill paths for `agent-farm run`. The error names the skill and both plugin owners. `agent-farm
loaded` shows the owning plugin for every profile and skill. `agent-farm status
global` without `--harness` lists Claude, Codex, and OpenCode. This conservative
rule is portable across the harnesses: Codex documents duplicate frontmatter
names as separate entries, while Claude documents name-based override precedence.

Native global installs should use `agent-farm load`, rather than directly copying
the authoring directory, so the required metadata filename is generated.

## Workspaces and repositories

Track `.agent-farm/workspace.yaml` at the Git repository root to share project
connections and instructions with every teammate and linked worktree:

```yaml
name: my-project
instructions: |
  Use the authenticated gh CLI for GitHub tasks.
connections:
  project-tools:
    type: mcp
    url: https://YOUR-MCP-SERVER.example/mcp
    auth: native
  gcloud:
    type: mcp
    command: example-cloud-mcp
    env:
      CLOUDSDK_CORE_PROJECT: shared-project
    env_vars: [CLOUD_TOKEN]
```

Use `models` to set the model or effort for a launch in a repository workspace,
personal fallback workspace or personal overlay. Use the full launch name,
including the resolved variant even when you launch the default.

```yaml
models:
  greenfield/reviewer:claude:
    name: claude-opus-5-6
    reasoning: high
  greenfield/reviewer:codex:
    reasoning: high
```

Each field follows this priority, highest first. CLI flags win, followed by the
personal overlay, the selected workspace, the launch link and the profile.
Agent defaults supply any remaining fields.

Only `name`, `connections`, `instructions`, `models`, and `telemetry` are accepted. The
optional [telemetry block](#workspace-telemetry-settings) configures local collection.
`name` is required
and uses the configuration-name rule: a lowercase letter followed by up to 63
lowercase letters, digits, underscores, or hyphens. Instructions must be text.
Agent Farm never writes this file. Repository `AGENTS.md`, `CLAUDE.md`, and
references remain repository-owned. Secrets and native OAuth credentials stay
outside authoring files; environment-variable references stay references.

Selection uses `--directory PATH`, or the current directory, in this order:

1. `--no-workspace` selects none.
2. The nearest enclosing Git repository's approved `.agent-farm/workspace.yaml`,
   with its personal overlay.
3. `<config-root>/workspace.yaml`, if there is no repository workspace file.
4. None.

The user fallback uses the same schema, with optional `name`. It needs no
approval, receives no overlay, and is never layered under a repository file.
An untrusted repository file blocks noninteractive use; it does not select the
fallback. An orchestrator can run `agent-farm run PROFILE --directory /other/repo`
to use that project's workspace automatically.

Discovery walks up to the nearest `.git` directory or file.
A bare repository has no working-tree workspace. Without an enclosing
working tree, it uses the fallback. Malformed Git directory entries fail with an
error. Symlinked workspace files and workspace paths resolving outside the
repository are refused.

### Personal overlays

Put personal settings in `<config-root>/overlays/<name>.yaml`, where `name` is
from the repository file. The overlay accepts `connections`, `instructions`, `models`, and `telemetry`,
without a `name` field, and needs no approval. It stays available across worktrees
because it lives outside the repository.

```yaml
# ~/.config/agent-farm/overlays/my-project.yaml
instructions: Use my selected cloud account.
connections:
  gcloud:
    env:
      CLOUDSDK_CORE_ACCOUNT: me@example.com
```

Connections merge field by field: `env` merges by key with the overlay winning;
`env_vars` lists are unioned; every other supplied field replaces its shared
value. Overlay-only connections are added. Overlay instructions follow shared
instructions. For example, shared `env: {PROJECT: team, ACCOUNT: shared}` plus
overlay `env: {ACCOUNT: personal}` yields `{PROJECT: team, ACCOUNT: personal}`.
Telemetry merges field by field with overlay values winning, and reports
per-field provenance. The complete result must pass connection validation, including no overlap between
`env` and `env_vars`. Different definitions in an agent's own connections still
produce a conflict.

### Trust and review

Repository workspaces can launch commands and inject instructions into agents
that bypass native permission prompts. Approve the exact file before using it:

```sh
agent-farm workspace trust --directory /path/to/repo
agent-farm workspace trust --directory /path/to/repo --yes  # scripted approval
agent-farm workspace show --directory /path/to/repo
agent-farm workspace untrust --directory /path/to/repo
```

`trust` shows every connection's type, URL or full command and arguments,
environment variable names without their values, and full instructions. If a
previous version was approved, it shows that version and changed field paths.
`--yes` still prints the summary. Approval is stored under
`~/.local/state/agent-farm/workspace-trust/`, keyed by the real Git common directory
and SHA-256 of the workspace bytes. Identical files in linked worktrees share
approval. Agent Farm checks that a linked worktree's `.git` file points to a
registration under the common directory's `worktrees/` folder and that the
registration points back to that file. A direct pointer to another checkout's
`.git` directory is invalid. Changed content needs approval. `untrust` revokes
all approved versions for that repository. Personal overlays and the user
fallback are user-owned.

Each approval is a record at
`workspace-trust/<sha256(real common directory)>/<sha256(file bytes)>.json`
containing `{ "version": 1, "common": "<real common directory>", "sha256": "<file hash>" }`.
A private `last.json` beside it keeps the last approved content, which `trust`
uses to show changes. Directories use mode 0700 and files mode 0600.

For submodules and checkouts created with `git init --separate-git-dir`, Git
stores no worktree registration for the main checkout. Run `agent-farm workspace trust`
once in that checkout, even if you approved it under version 1. Its version 2
record adds `repository`, the canonical checkout path. Registered worktrees can
use that approval too.

An interactive `run` asks about an untrusted file. Declining launches without any
workspace and says so. `--exec`, `--print-launch`, `--print-acp`, `--build`, `--explain`, `inspect`,
noninteractive runs, MCP login, and native workspace installation never prompt;
they fail with the file path and the `workspace trust` command. `workspace show`
is an explicit review operation: it displays the merged workspace, per-field
sources, overlay path, and trust state even before approval, without launching
anything. Its output includes literal non-secret environment settings.

Process children retain their parent's resolved workspace snapshot and launch
directory. Dispatch checks approval again and refuses a changed, missing, or
revoked repository workspace. Each bundle contains its own runtime. Rebuild with
`agent-farm run` to pick up new checks or an updated workspace.
Overlay edits affect subsequent builds, not existing child snapshots.

`inspect`, `--explain`, `--print-launch`, `--print-acp`, and bundle manifests report
`workspace_source`: its `source` is `repository:<path>`, `user:<path>`, or `none`,
with an overlay path when present and a trust state. By default, generated bundles stay under
`.agent-farm/generated/` in the launch directory, and [snapshots](#session-snapshots)
under `.agent-farm/snapshots/`. Ignore both folders in Git; Agent Farm prints a
one-time hint for each that is not ignored.

## Inspection and compatibility names

`agent-farm profiles list` displays each entry point's qualified name, plugin and
version, ambiguity status, and resolved model settings.
`agent-farm inspect PROFILE --directory PATH` returns the full resolved
configuration graph and source paths without generating output. It reports
configured MCP endpoints, not credentials or a live connection status. It also
reports the preset, resolved arguments, resolved model, and the agent/preset
source of each model field. `--explain`, `--print-launch` and `--print-acp` add the actual
launch metadata, including any flag sources and `ad hoc` override marker.

`greenfield/implementer` has two variants: `claude` (the default, Claude Opus
5.6) and `codex` (GPT-6.3 Astra at medium effort). See the
[Greenfield guide](plugins/greenfield/README.md#orchestration) for Codex worker
routing.

## Local MCP servers and native sign-in

A workspace can combine HTTPS servers with local stdio processes:

```yaml
instructions: |
  Use the project associated with this workspace. Keep operations within
  the repository and scope requested by the user.
connections:
  remote-service:
    type: mcp
    url: https://YOUR-MCP-SERVER.example/mcp
    auth: native
  local-service:
    type: mcp
    command: example-mcp-server
    args: [serve]
    env:
      PROJECT_ID: example-project
    env_vars: [EXAMPLE_API_TOKEN]
```

Choose either `url` with `auth`, or `command` with optional `args`, `env`, and
`env_vars`. Arguments are passed as an array, without shell evaluation. Commands
must be available on PATH or use an absolute path; servers run in the chosen
repository. `env` contains literal **non-secret** settings. `env_vars` names
variables inherited at launch, without resolving their values into the bundle.
Do not put tokens in URLs, arguments, or literal environment values.

For an HTTPS server that accepts an API-key bearer, name the child environment
variable instead of storing the token:

```yaml
connections:
  api:
    type: mcp
    url: https://mcp.example.com/mcp
    auth: bearer_env
    env_var: SERVICE_TOKEN
```

Supply `SERVICE_TOKEN` in the native client's environment at launch. Claude
receives `Authorization: Bearer ${SERVICE_TOKEN}` and expands the reference
when it loads the MCP configuration. Codex receives
`bearer_token_env_var = "SERVICE_TOKEN"`, including in native child-agent files.
OpenCode receives `Authorization: Bearer {env:SERVICE_TOKEN}` in its generated
remote-server config; the same `{env:...}` form is used for stdio environment
references. `agy` profiles with MCP connections are refused. The bundle and
launch arguments contain only the variable name, never its value.
`env_var` is required for `bearer_env` and is invalid for `native` or `none`.
Bearer connections do not use the OAuth login command. Claude loads them in the
same configuration as workspace and agent connections, in strict MCP mode by
default (see [Your own MCP servers](#your-own-mcp-servers)).

Claude receives an HTTP/stdio MCP JSON configuration; Codex receives equivalent
native configuration, including native child-agent files. OpenCode receives its
generated `local`/`remote` config (see [Supported harnesses](#supported-harnesses)).
Claude native children inherit their parent's connections. Process children
receive their own generated configuration. Workspace `instructions` are prepended to each agent's instructions;
project/account guidance is context, not an enforced access boundary.

Codex also loads the project's own `.codex/config.toml` files: each one from the
launch directory up to the nearest `.git` folder or worktree file (only the launch
directory's own when there is none). It merges a server's fields across those files,
the one nearest the launch directory winning, and Agent Farm reads them the same
way. A project server whose merged endpoint matches one of the agent's connections
is turned off for that launch, so the service does not start twice (for example an
old `mcp-remote` bridge that opens a browser sign-in on every launch). Agent Farm
passes `-c mcp_servers.<name>.enabled=false` plus the server's own `command` or
`url`, and the same entries in `CODEX_CONFIG` for `--print-acp`. A server's
endpoint is its `url`, or the first `http(s)://` argument of its command;
connections are read the same way. Endpoints match when scheme, host and path
agree, ignoring case in the scheme and host, a trailing slash and the query, or
when one path extends the other by whole segments
(`https://mcp.sentry.dev/mcp/<org>` matches `https://mcp.sentry.dev/mcp`).

Agent Farm reads each `[mcp_servers.<name>]` table's `command`, `url` and `args`,
following TOML's rules for strings, escapes, comments and quoted or spaced keys, so
text inside a string (such as an example table in `developer_instructions = """…"""`)
or a comment is never read as a server. It fails open: a server that any layer
declares another way (an inline table, dotted keys such as
`mcp_servers.<name>.url = …`, or a value it cannot decode) is never turned off,
because an override it cannot read might point that server somewhere else. Also left
alone: servers whose name contains a dot, `=` or a quote (Codex's `-c` cannot address
them), Agent Farm's own server names (`orchestra_<name>` and `agent_farm_telemetry`),
project servers with no matching connection, and the project files themselves.
Claude needs none of this by default: strict MCP mode ignores the project's
`.mcp.json`. Under the [inherit opt-in](#your-own-mcp-servers), Claude loads the
project's servers, duplicates included, as a native session does.

Run `agent-farm doctor` to find workspace endpoints repeated in
`.codex/config.toml` or `.mcp.json`. It also warns about environment variable
placeholders in Codex command arguments, which Codex passes literally.

To sign in to a remote OAuth server, use the same workspace and connection name:

```sh
agent-farm mcp login remote-service --directory /path/to/repo
```

The command runs the native client's login flow for each installed OAuth-capable
harness (Claude, Codex, OpenCode) that does not already hold a sign-in for the
connection, one after the other. Complete each browser consent in an interactive
terminal. Each harness keeps separate native credentials, so the first login
usually opens one browser sign-in per harness. Add `--harness claude`, `codex`,
or `opencode` to sign in for one harness only, without checking first. `agy` is
rejected because its MCP commands include no OAuth login/auth operation. Claude
and Codex launches check these sign-ins first and leave out a connection that is
not signed in. OpenCode checks its local `mcp-auth.json` (under
`XDG_DATA_HOME`, or `~/.local/share` by default) without a network request, matching
the connection name and server URL; a connection with no matching tokens is left
out. An unreadable auth store reports `unknown` and keeps the connection; see
[operations](docs/operations.md#mcp-sign-ins-before-launch).
`agent-farm doctor` lists the missing ones for the current directory's workspace.
Stable server names and URLs reuse credentials across repositories. Changing an endpoint or connection name can require another
login. Refresh failures, revoked access, and provider policy can also require login.

Claude login uses a small private configuration under
`~/.cache/agent-farm/mcp-login/`; it does not register workspace tools globally.
Codex login targets the original native Codex home, even when invoked from inside
an Agent Farm session. No tokens are copied into launch bundles. Local MCP servers
use their own service's authentication; use that service's login command.

### Your own MCP servers

By design, launches are strict: they load the workspace and agent connections,
not MCP servers you set up yourself in Claude or Codex. Claude gets
`--strict-mcp-config`. Under a host provider, Codex gets a generated config
without your `[mcp_servers]`. Without a provider, Codex reads your own
`config.toml`, so your servers already load there.

When the default leaves out servers that inheritance can load, Agent Farm tells
you and the agent how many it skipped. The hint names up to three personal
servers and counts project servers without naming them. Use `--inherit-mcp` in a trusted
repository to load them. Choosing strict mode explicitly silences the hint.

OpenCode has an isolated generated config as described under
[Supported harnesses](#supported-harnesses); `agy` cannot accept per-launch MCP
servers. Neither accepts `--inherit-mcp`.

For Claude and Codex, to load your own servers as well, opt in through host `settings.json`:

```json
{ "mcp": "inherit" }
```

Or opt in for one launch with `--inherit-mcp`; `--strict-mcp` returns to the
default for one launch. A per-launch flag reaches process children through
`AGENT_FARM_MCP` (`inherit` or `strict`), which you can also set yourself. The
flag wins over that variable, and the variable wins over `settings.json`.
With inherit, Claude also loads the user and local servers in `~/.claude.json`
and the project's `.mcp.json`. Launches run with `--dangerously-skip-permissions`,
so the project's servers start without Claude's approval prompt; use inherit only
in repositories you trust. Codex under a provider gets your `[mcp_servers.NAME]`
tables copied into its generated config, in a runtime home separate from strict
launches. A table that holds a multi-line string is not copied, and the launch
prints one line naming it. If one of your servers has the same name as a
connection (`orchestra_<connection>`), the connection wins (Codex leaves your
table out) and the launch prints one line naming it. Telemetry tools
(`agent_farm_telemetry`) load in both modes. A connection left out for a missing
[sign-in](docs/operations.md#mcp-sign-ins-before-launch) stays out in both modes;
your own servers are not checked. `--print-acp` follows the same mode.
`--explain` and `--print-launch` report an `mcp` field with `mode`,
`user_servers`, the `overridden` names, and `hint` when present.

## Connection descriptions

Remote and local connections may include an optional `description`:

```yaml
connections:
  analytics:
    type: mcp
    url: https://YOUR-MCP-SERVER.example/mcp
    auth: native
    description: |
      Query product analytics for this workspace's project.
      Select the project before running queries.
```

Agent Farm renders nonempty descriptions from each agent's resolved connections
into a **Workspace tools** section in its generated instructions. The section
includes the connection name and native MCP registration name, and reaches both
native and process children. A connection added only to a child contributes
instructions only to that child. Descriptions also work on agent-defined
connections. Existing connection conflict rules still apply.

Use descriptions for a service's purpose, project selection, and usage guidance.
Keep workspace-wide guidance in the optional top-level `instructions` field.
Descriptions are prompt context, not native MCP transport settings, authentication,
access restrictions, or replacements for the server's tool schemas. Do not include
secrets in descriptions.

## Global workspace installation

Omit the profile to mount a workspace with `set global`. The equivalent explicit
commands are `workspace load`, `workspace unload`, and `workspace loaded`.

```sh
agent-farm workspace load --directory /path/to/repo --harness codex
agent-farm workspace unload --directory /path/to/repo --harness codex
agent-farm set global --directory /path/to/repo --harness codex
agent-farm set global --directory /path/to/repo --harness claude
agent-farm status global
agent-farm unset global --directory /path/to/repo --harness codex
agent-farm unset global --directory /path/to/repo --harness claude
```

Load resolves the approved repository workspace and overlay, or the user fallback,
from `--directory PATH` (default: current directory). It installs
all of that workspace's connections, global `instructions`, and connection
`description` fields. Agent-specific connections are not included. No profile or
model settings are changed. There is one global workspace slot per harness.
Global installation mutates native configuration only for Claude and Codex;
`agy` and OpenCode use their generated launch configuration instead.

| Harness | MCP configuration | Workspace guidance |
| --- | --- | --- |
| Claude Code | `~/.claude.json`, user `mcpServers` | `~/.claude/CLAUDE.md` |
| Codex | `~/.codex/config.toml`, `mcp_servers` | `~/.codex/AGENTS.md`, or existing `AGENTS.override.md` |

`CLAUDE_CONFIG_DIR` moves both Claude files into that directory (`.claude.json`
and `CLAUDE.md`). Codex uses `AGENT_FARM_NATIVE_CODEX_HOME`, the legacy native-home
variable, or `CODEX_HOME` before its default directory. This targets the original
native home when the command runs inside an Agent Farm session.

Agent Farm records ownership under
`~/.local/state/agent-farm/user-workspaces/state.json`. It refuses existing server
names, unmanaged workspace markers, and symlink configuration/context files.
Loading the same unchanged workspace again is idempotent. Unload verifies owned
entries and removes its marked guidance; it preserves unrelated entries and
instructions. Codex's surrounding TOML formatting is preserved; Claude JSON is
reformatted. Changes to managed entries or guidance must be reconciled before
unloading. Keep the ownership registry until unloading is complete; the original
workspace source is not needed for unload.

Writes use atomic file replacement, concurrent-change checks, an Agent Farm
operation lock, and rollback on write errors. Avoid editing native configuration
while loading or unloading. Skill and workspace operations wait up to five seconds
for a busy registry and recover the lock if its owner has exited.

Authentication remains native. Environment-variable references remain references;
Agent Farm does not resolve secret values into configuration. Remote login still
uses `agent-farm mcp login CONNECTION [--directory PATH] [--harness claude|codex|opencode]`.
Add `--no-workspace` to this command or `agent-farm workspace show` to skip the workspace.
Unload removes configuration, not credentials. Start fresh native sessions to
observe changes. Project-level native settings can override global configuration.
Claude Agent Farm `run` uses `--strict-mcp-config` by default; scoped launches use their
automatically resolved workspace and agent connections. Global installation is
for native sessions started outside Agent Farm.
