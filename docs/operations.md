# Operational notes

What to know before running agents through Agent Farm. For configuration
syntax, see [CONFIGURATION.md](../CONFIGURATION.md). For releases, see
[RUNBOOK.md](../RUNBOOK.md).

## Launch permissions

**Agents run without permission prompts, including the
[subagents](../CONFIGURATION.md#subagents) a lead starts in the background, which
nobody is watching.** They can change and delete files, run commands and use every
connection they were given. Start them only in folders you trust, and stop one with
`agent-farm subagents stop`.

Codex runs with `--yolo`, which bypasses approval prompts and sandboxing.
Claude and `agy` bypass permission checks with `--dangerously-skip-permissions`.
OpenCode defaults to `--auto`, which approves actions unless explicitly denied.
For [headless OpenCode patrols](../CONFIGURATION.md#standalone-headless-opencode-jobs),
run Stage 1 and 2 with `--exec --isolated-db --read-only-permissions --idle-timeout 360`.
Use one absolute `--directory` per job and a disposable clone per repository.
The policy denies writes, external directories, Node, npm, Playwright and dev servers.
Native global permission settings stay unchanged.

Run `live-qa-runner` in an isolated writable test directory without
`--read-only-permissions`. OpenCode uses `--auto`, so keep production credentials
and real data out of reach. If no safe target runs, return `blocked` and explain
why in `notRun`.

Agent Farm passes `-c check_for_update_on_startup=false` to Codex so linked
reviewers can read their brief without waiting at the update prompt. This
overrides `config.toml` for the launch and leaves the file unchanged. To check
for updates in an interactive tab, append `-- -c check_for_update_on_startup=true`
to the launch command. ACP launches use the app server, which has no update screen.

Existing sessions and previously generated standalone child launchers keep the
configuration they were built with. Launch again through Agent Farm to generate
a bundle with the current behavior.

## Authentication and MCP connections

Remote workspace connections use native Claude/Codex/OpenCode authentication.
`agy` profiles with MCP connections are refused because no isolated per-launch
configuration is available. Its launches still load the user-global
`~/.gemini/config/mcp_config.json`, including servers added with `agy mcp add`;
Agent Farm cannot exclude them. Local stdio servers use their service's own CLI
or application login. Agent Farm has no OAuth credential store of its own. Native
credentials stay outside plugin sources and generated bundles.

MCP servers are registered under `orchestra_<connection>` names so that native
OAuth credentials created before Agent Farm became a standalone tool keep
working. This is a registration identifier, not a command alias.

`agent-farm mcp login` runs the native login; the native client owns token
storage and refresh (see
[CONFIGURATION.md](../CONFIGURATION.md#local-mcp-servers-and-native-sign-in)).
On macOS, native Keychain credentials can be reused across generated runtime
homes, and existing Codex file-based MCP credentials are linked from the
original home. Other platforms and credential backends are unverified; a
successful macOS login does not prove them.

[CONFIGURATION.md](../CONFIGURATION.md#your-own-mcp-servers) says which launches
also load MCP servers you set up yourself: Codex without a host provider always
does, and the `inherit` opt-in adds them elsewhere. Those servers run with the
agent's permissions. Under `inherit`, Claude also starts the servers in the
repository's `.mcp.json` without its approval prompt, because launches run with
`--dangerously-skip-permissions`; use `inherit` only in repositories you trust.

### Launch checks

Before starting a harness, Agent Farm checks the volume containing the target
directory. It warns below 2 GB and refuses below 500 MB. Both messages show
the available bytes. Free space or choose another volume with `--directory`.

Agent Farm checks sign-in with `claude auth status --json` or `codex login status`.
For Codex, `agent-farm doctor` checks the native home. A launch checks the
profile's runtime `CODEX_HOME`, where Codex will look for credentials.
Agent Farm links the native `auth.json` into that home. On Windows without
file symlink privileges, it uses a hard link and records the file identity
so the next launch can refresh the link after a new login or remove it after logout.
If a link from an older version already points to stale credentials, Agent Farm
cannot verify who owns the file. For a conflict on the runtime `auth.json`,
move the indicated file to a private location and retry.

If the harness reports that you are signed out or Codex cannot read credentials,
the launch stops and shows the login command. Run `codex login` in your usual
terminal for file storage. The OS keyring can keep a separate login for each
home. In that case, set `CODEX_HOME` to the directory in the error for one
`codex login` command. Retry the original launch.

An inconclusive check allows the launch. Agent Farm skips the probe for
recognized API credentials, custom providers and launches with native arguments.

`--build`, `--explain`, `--print-launch` and `--print-acp` skip these checks.
Set `AGENT_FARM_SIGNIN_CHECK=off` to skip harness probes and launch-time MCP checks.
For fixture harnesses, `AGENT_FARM_PREFLIGHT=off` skips the disk and harness
checks on launch.

### MCP sign-ins before launch

Before each Claude or Codex launch (`run`, `--exec`, `--print-launch` and
`--print-acp`; not `--explain`), Agent Farm asks the native harness whether it
holds a sign-in for every `auth: native` connection the agent would get.
OpenCode reads its local `mcp-auth.json` (under `XDG_DATA_HOME`, or
`~/.local/share` by default) and matches the launch's server URL without a
network request. No matching tokens means the connection is left out; an
unreadable auth store reports `unknown` and keeps it. `agy` MCP profiles are
refused. Agent Farm never prints a token or copies one into a launch bundle:

- Codex: `codex mcp list --json` with the connections passed as `-c` overrides,
  against the original Codex home. Codex looks in its credential store before the
  network, so the check is fast and works offline.
- Claude: `claude mcp get` for each connection, in parallel, from the same private
  folder `mcp login` uses. This connects to each server, so a confirmed sign-in is
  remembered for an hour in `~/.cache/agent-farm/claude-mcp-signins.json`.
- OpenCode: reads the local `mcp-auth.json` and checks only whether the entry for
  the connection name and server URL has tokens.

A connection the harness reports as not signed in is left out of that launch. The
agent's instructions say it is unavailable and not to sign in, and the launch
prints one line on stderr with the command that signs in, for example
`agent-farm mcp login linear --directory /path/to/repo`. Each path in that
command is quoted so that pasting it runs nothing inside the path; on Windows, a
path that cmd or PowerShell would expand is shown as a placeholder to fill in.
`mcp login` finds only workspace connections, so for a connection set in an agent
definition, use the harness's own MCP login. A connection left out still turns off
the project's `mcp-remote` bridge for the same server. The check fails open: if
the harness is missing, errors, or does not answer within a few seconds, the
connection stays in and nothing is printed. Set `AGENT_FARM_SIGNIN_CHECK=off` to
skip the check, for example on an offline machine. Native Codex subagents are
checked with the launch, including connections only they declare; when one is
left out, the subagent gets a copy of its config without it, under
`~/.cache/agent-farm/native-children/`. Native Claude subagents share the
parent's servers and get the same note.

`agent-farm doctor` runs the same check for the current directory's workspace and
lists each missing sign-in with its login command. `agent-farm inspect` reports
configured connections, not whether they are authenticated or reachable.

## Generated bundles and isolation

With `--isolated-db`, the temporary database directory holds the launch bundle
and any new snapshot until the job exits. Otherwise, launch bundles live in `.agent-farm/generated/` under the launch directory
(`--directory`, or the current directory), and snapshots in
`.agent-farm/snapshots/`. Ignore both in Git, and keep bundles and snapshots
that running sessions still use: a launch refuses a deleted snapshot.

Generated Codex runtime homes link native configuration and authentication
files, and native global skills and tools may remain visible. OpenCode mounts
only the selected global skills directory, while `agy` still loads its
user-global MCP servers. Bundles let different agent configurations run in the
same directory. They do not isolate filesystem changes, credentials, or native
global configuration. Give concurrent agents separate worktrees when they should
make independent code changes.

Workspace instructions and connection descriptions are prompt context, not an
access boundary. Telemetry agent access is a tool-availability policy, not a
filesystem sandbox. An instruction telling a child not to delegate is not a
security boundary.

## Plugin rollout

The bundled default plugin is `greenfield`. Users run `agent-farm plugin install`
after upgrading, plus `agent-farm plugin install NAME` for each other bundled
plugin they use (`greenfield-experimental`, `orchestra`, `machine-security`). `agent-farm plugin list` shows each installed plugin's name,
version, source, and profile count. For install, uninstall, and collision
behavior, see [CONFIGURATION.md](../CONFIGURATION.md#plugins).

## Limits

Configuration validation does not prove that a model is available, that MCP
servers are reachable, or that every selected skill runs successfully.
Subscription rotation, automatic cross-harness handoffs, and hosted daemon
orchestration are not implemented. Telemetry is local only; there is no remote
exporter.
