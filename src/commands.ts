export interface Flag {
  name: string;
  description: string;
  type: 'string' | 'boolean';
  default?: string;
}

export interface Command {
  name: string;
  usage: string;
  group: 'start' | 'launch' | 'inspect' | 'configure' | 'plugins';
  description: string;
  flags?: Flag[];
  examples?: string[];
}

export const commands: Command[] = [
  {name:'ui',usage:'agent-farm ui [--project DIR] [--config-root DIR] [--directory STORE] [--scope project|machine] [--no-open] [--port PORT]',group:'inspect',description:'Launch the local Agent Farm dashboard for sessions and profile management. Opens your browser, not an agent session. --directory selects the telemetry store; --config-root selects editable host configuration.'},
  {name:'traces',usage:'agent-farm traces [UI OPTIONS]',group:'inspect',description:'Compatibility alias for agent-farm ui. Opens the dashboard; it does not launch an agent.'},
  {name:'telemetry',usage:'agent-farm telemetry mcp [--project DIR] [--directory STORE] [--scope project|machine]\n       agent-farm telemetry export --bundle DIR [--session ID ...] [--launch ID ...] [--project DIR] [--directory STORE] [--include-content] [--require-finished] [--max-bytes N]',group:'inspect',description:'Serve read-only telemetry tools over stdio MCP, or export selected sessions (or every session of an `agent-farm run` launch ID) and their descendants into an existing artifact bundle, keeping the record of what happened. Export is project-scoped and local only; publishing remains the workspace workflow’s responsibility.'},
  {name:'usage',usage:'agent-farm usage index [--config-root DIR] [--directory STORE]\n       agent-farm usage import [--config-root DIR]',group:'inspect',description:'Add model requests to this machine’s usage ledger: token counts and labels, never prompt or response text. index reads a telemetry store (--directory, or the configured one); import reads Claude Code transcripts and Codex rollouts, skipping requests already in the ledger. Both are safe to rerun. See CONFIGURATION.md, Usage ledger.'},
  {
    name: 'run',
    usage: 'agent-farm run [PLUGIN/]NAME[:VARIANT] [options] [-- native arguments...]',
    group: 'launch',
    description: 'Launch a profile in the native Claude Code, Codex, Antigravity (agy), or OpenCode terminal. For a profile with variants, a name without :VARIANT launches the default without asking and prints the commands for the others; add :VARIANT to run another. When a variant harness is missing or signed out, Agent Farm automatically fails over to an installed variant (preferring the parent harness when launched via --parent; set AGENT_FARM_AUTO_FAILOVER=off to disable). --resume reopens a Claude or Codex session; agy and opencode sessions resume through their native flags after --. --print-acp supports Claude, Codex, Antigravity (agy), and OpenCode.',
    flags: [
      {name: 'no-workspace', description: 'Skip workspace connections, instructions, and telemetry overrides; host telemetry defaults still apply', type: 'boolean'},
      {name: 'directory', description: 'Repository to open', type: 'string', default: 'cwd'},
      {name: 'message', description: 'Send an initial message after launch', type: 'string'},
      {name: 'model', description: 'Override the entry agent model for this launch', type: 'string'},
      {name: 'reasoning', description: 'Override the entry agent reasoning effort for this launch', type: 'string'},
      {name: 'speed', description: 'Override Codex speed (standard, fast or ultrafast) for this launch', type: 'string'},
      {name: 'arg', description: 'Repeatable declared launch argument in key=value form', type: 'string'},
      {name: 'build', description: 'Generate the bundle and print its path (no launch)', type: 'boolean'},
      {name: 'explain', description: 'Print the resolved launch command as JSON (no launch)', type: 'boolean'},
      {name: 'exec', description: 'Headless execution (no interactive terminal)', type: 'boolean'},
      {name: 'isolated-db', description: 'Run a standalone OpenCode --exec job with a private temporary database and no inherited Pane or Agent Farm identity', type: 'boolean'},
      {name: 'read-only-permissions', description: 'Compile OpenCode patrol permissions for --exec, --print-launch or --build', type: 'boolean'},
      {name: 'idle-timeout', description: 'Stop an --exec run after this many seconds without stdout or stderr and exit 124', type: 'string'},
      {name: 'print-launch', description: 'Prepare a headless launch and print argv, cwd, bundle and env overrides as JSON. Consumers spawn the printed argv verbatim and must never assume argv[0] is the harness binary; it may be a wrapper with prefix arguments before the harness flags.', type: 'boolean'},
      {name: 'print-acp', description: 'Print the launch for an ACP client (an adapter command under the telemetry wrapper, cwd, env overrides, session/new settings and the session mode) as JSON. Interactive: LAUNCH CONTEXT says headless: false. See CONFIGURATION.md, ACP sessions.', type: 'boolean'},
      {name: 'acp-adapter', description: 'With --print-acp: the ACP adapter to run (a .js entry runs with Node.js); defaults to claude-agent-acp or codex-acp on PATH', type: 'string'},
      {name: 'agent-only', description: 'Look NAME up as an agent, even when a profile has the same name (the commands in profiles list --json trees use it)', type: 'boolean'},
      {name: 'parent', description: 'The parent token (PLUGIN/NAME[:VARIANT]@LAUNCH-ID) of the agent starting this one; NAME must be one of its launch or process links. Defaults to AGENT_FARM_PARENT. See CONFIGURATION.md, Launch links.', type: 'string'},
      {name: 'resume', description: 'Claude/Codex only: reopen an earlier interactive session by the ID Agent Farm reported (AGENT_FARM_SESSION_ID) or a native session ID, from the snapshot it recorded. For agy/opencode, pass --conversation/--session after -- instead', type: 'string'},
      {name: 'snapshot', description: 'Resolve from this snapshot folder (relative to --directory, or absolute) instead of the installed plugins. Defaults to the resumed record\'s snapshot, then AGENT_FARM_SNAPSHOT, else a new snapshot. See CONFIGURATION.md, Session snapshots.', type: 'string'},
      {name: 'reload', description: 'With --resume: take a new snapshot of what is installed now and record it, instead of the recorded one', type: 'boolean'},
      {name: 'switch-profile', description: 'With --resume: continue a Claude session under the profile this command names, as a new launch with its own ID (printed as AGENT_FARM_SESSION_ID); refused across harnesses and for Codex. See CONFIGURATION.md, Resuming a session.', type: 'boolean'},
      {name: 'strict-mcp', description: 'Leave out your own native MCP servers where Agent Farm supports strict isolation; the default (overrides settings.json mcp)', type: 'boolean'},
      {name: 'inherit-mcp', description: 'Also load your own Claude or Codex MCP servers (overrides settings.json mcp); not supported for agy or opencode', type: 'boolean'},
      {name: 'native-arg', description: 'Repeatable native argument, before the message; use --native-arg=--flag for flags', type: 'string'},
      {name: 'config-root', description: 'Configuration directory, including host provider targeting in settings.json', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm run planner',
      'agent-farm run greenfield/implementer:codex',
      'agent-farm run implementer --directory ~/repos/my-app',
      'agent-farm run greenfield/implementer:codex --speed ultrafast',
      'agent-farm run greenfield/planner --directory ~/repos/my-project --message "Plan issue #42"',
      'agent-farm run planner --directory ~/repos/my-app --print-launch',
      'agent-farm run greenfield/implementer:claude --print-acp --acp-adapter ./node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js',
      'agent-farm run greenfield/implementer --resume 4f07cdb3-6e0d-4926-b680-917e38acccc4',
      'agent-farm run greenfield/implementer --resume 4f07cdb3-6e0d-4926-b680-917e38acccc4 --reload',
      'agent-farm run greenfield/reviewer --resume 4f07cdb3-6e0d-4926-b680-917e38acccc4 --switch-profile',
      'agent-farm run implementer --print-launch --message "Continue" -- exec resume THREAD --json',
    ],
  },
  {
    name: 'subagents',
    usage: 'agent-farm subagents list | start NAME --message TEXT | send AGENT --message TEXT | wait [AGENT...] | stop AGENT | events [--follow]\n       agent-farm subagents report --message QUESTION',
    group: 'launch',
    description: 'Start and message a lead\'s Claude and Codex subagents outside Pane, as JSON: the same actions as the tools the lead has. Agents run in the background without permission prompts. NAME must be one of the lead\'s launch or process links. See CONFIGURATION.md, Subagents.',
    flags: [
      {name: 'lead', description: 'The lead\'s launch ID; an agent\'s own shell has it already (AGENT_FARM_PARENT)', type: 'string'},
      {name: 'message', description: 'The message for start and send, or the question for report', type: 'string'},
      {name: 'directory', description: 'start: folder the agent works in', type: 'string', default: 'the lead\'s'},
      {name: 'model', description: 'start: model override; --reasoning, --speed and --arg work as in run', type: 'string'},
      {name: 'timeout', description: 'wait: seconds before it returns with no results', type: 'string', default: '240'},
      {name: 'follow', description: 'events: keep printing new events, one JSON object per line', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: 'the lead\'s'},
    ],
    examples: [
      'agent-farm subagents start builder --message "Fix the login test"',
      'agent-farm subagents send builder-1 --message "Also cover the empty password"',
      'agent-farm subagents events --follow --lead 4f07cdb3-6e0d-4926-b680-917e38acccc4',
    ],
  },
  {
    name: 'init',
    usage: 'agent-farm init [--full]',
    group: 'start',
    description: 'First-time setup. Checks prerequisites, installs the default plugin, and walks through available profiles.',
    flags: [
      {name: 'full', description: 'Show everything at once (no step-by-step prompts)', type: 'boolean'},
    ],
    examples: [
      'agent-farm init',
      'agent-farm init --full',
    ],
  },
  {
    name: 'profiles list',
    usage: 'agent-farm profiles list [--json]',
    group: 'inspect',
    description: 'List local and installed profiles with qualified name, plugin/version, ambiguity, agent, harness, and model. --json adds each profile\'s title, description, SVG photo path (local overrides merged in), variants and subagent tree, for hosts such as Pane.',
    flags: [
      {name: 'json', description: 'Print the listing as JSON (schema 1), with display fields and the subagent tree', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm profiles list',
      'agent-farm profiles list --json',
    ],
  },
  {
    name: 'profiles set',
    usage: 'agent-farm profiles set [PLUGIN/]NAME [--title TEXT] [--description TEXT] [--photo FILE.svg]',
    group: 'configure',
    description: 'Change a profile\'s title, description or SVG photo. A local profile\'s file is edited; an installed plugin\'s profile gets a local display override in the config root, which survives plugin reinstalls. An empty value removes the field. Photos must pass the SVG check (CONFIGURATION.md, Profile display fields).',
    flags: [
      {name: 'title', description: 'One line, at most 80 characters', type: 'string'},
      {name: 'description', description: 'At most 1000 characters', type: 'string'},
      {name: 'photo', description: 'An SVG file, at most 64 KB, that passes the allowlist check', type: 'string'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm profiles set greenfield/orchestrator --title "Orchestrator" --photo ./orchestrator.svg',
    ],
  },
  {
    name: 'inspect',
    usage: 'agent-farm inspect [PLUGIN/]NAME[:VARIANT] [--directory PATH] [--no-workspace]',
    group: 'inspect',
    description: 'Show the resolved agent graph for a profile: model, skills, children, connections, and source files. Output is JSON.',
    flags: [
      {name: 'directory', description: 'Directory whose repository workspace to inspect', type: 'string'},
      {name: 'no-workspace', description: 'Inspect without a workspace', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm inspect planner',
      'agent-farm inspect greenfield/planner --directory ~/repos/my-project',
    ],
  },
  {name:'agent',usage:'agent-farm agent [PLUGIN/]NAME[:VARIANT] [options] [-- native arguments...]',group:'launch',description:'Alias for run. See agent-farm help run for launch options.'},
  {name:'load',usage:'agent-farm load [PLUGIN/]NAME[:VARIANT] [--harness claude|codex|opencode] [--config-root DIR]',group:'configure',description:"Link a profile's skills into the native user skill directory. Defaults to the profile's harness."},
  {name:'unload',usage:'agent-farm unload [PLUGIN/]NAME[:VARIANT] [--harness claude|codex|opencode]',group:'configure',description:'Remove the skill links owned by this profile. Skills shared with other loaded profiles stay linked.'},
  {name:'loaded',usage:'agent-farm loaded',group:'inspect',description:'List profiles loaded into user skills across all harnesses.'},
  {
    name: 'status global',
    usage: 'agent-farm status global [--harness HARNESS]',
    group: 'inspect',
    description: 'Show all global skills: managed (by Agent Farm), unmanaged (pre-existing), or changed (modified managed links).',
    flags: [
      {name: 'harness', description: 'Filter to one harness', type: 'string'},
    ],
    examples: [
      'agent-farm status global',
      'agent-farm status global --harness claude',
    ],
  },
  {
    name: 'set global',
    usage: 'agent-farm set global [PROFILE[:VARIANT]] [--harness HARNESS]',
    group: 'configure',
    description: "Install a profile's skills into the native user skill directory so they are available in every repository. Only skills are mounted — not the model, identity, or sub-agents.",
    flags: [
      {name: 'harness', description: 'Target harness (default: profile harness)', type: 'string'},
      {name: 'directory', description: 'Mount this directory’s resolved workspace when PROFILE is omitted', type: 'string'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm set global planner --harness claude',
      'agent-farm set global --directory ~/repos/my-project --harness codex',
    ],
  },
  {
    name: 'unset global',
    usage: 'agent-farm unset global [PROFILE[:VARIANT]] [--harness HARNESS]',
    group: 'configure',
    description: "Remove a profile's managed skills from the native user directory.",
    flags: [
      {name: 'harness', description: 'Target harness', type: 'string'},
      {name: 'directory', description: 'Unmount this directory’s workspace when PROFILE is omitted', type: 'string'},
      {name: 'save', description: 'Save pre-existing unmanaged skills as a new profile before removing', type: 'string'},
      {name: 'model', description: 'Model ID for the saved profile (required with --save)', type: 'string'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm unset global planner --harness claude',
      'agent-farm unset global --save my-old-skills --harness codex --model gpt-6.3-astra',
    ],
  },
  {
    name: 'mcp login',
    usage: 'agent-farm mcp login CONNECTION [--directory PATH] [--harness claude|codex|opencode]',
    group: 'configure',
    description: "Sign in to a remote MCP connection using the native harness's OAuth flow, for each installed harness that is not signed in yet (or only --harness). Run once per connection. Launch inside the repository to use its approved workspace.",
    examples: [
      '# Sign in to each MCP connection once; Claude, Codex and OpenCode each open a browser if needed (agy MCP OAuth is unsupported):',
      'agent-farm mcp login linear --directory ~/repos/my-project',
      'agent-farm mcp login sentry --directory ~/repos/my-project',
      '',
      '# Only one harness:',
      'agent-farm mcp login posthog --directory ~/repos/my-project --harness claude',
      '',
      '# Then launch with the workspace:',
      'agent-farm run greenfield/planner --directory ~/repos/my-project',
    ],
  },
  ...['trust','untrust','show','load','unload','loaded'].map(operation=>({
    name: 'workspace '+operation,
    usage: 'agent-farm workspace '+operation+(operation==='loaded'?'':' [--directory PATH]')+(operation==='show'?' [--no-workspace]':operation==='trust'?' [--yes]':['load','unload'].includes(operation)?' --harness claude|codex':''),
    group: 'configure' as const,
    description: ({trust:'Review and approve the repository workspace; approval is shared by linked worktrees.',untrust:'Revoke all workspace approvals for this repository.',show:'Show workspace connections, instructions, telemetry settings, field provenance, and trust state.',load:'Mount workspace connections and instructions in a native harness configuration; telemetry applies only to Agent Farm launches.',unload:'Remove only the owned workspace connections and instructions.',loaded:'List mounted workspaces.'} as Record<string,string>)[operation]!,
  })),
  {
    name: 'provider set',
    usage: 'agent-farm provider set NAME --base-url URL --api-key-env VAR',
    group: 'configure',
    description: 'Configure a model provider for all launches by default. Set provider.match to "slash-models" in settings.json to route only model slugs containing /.',
    flags: [
      {name: 'base-url', description: 'Provider API base URL', type: 'string'},
      {name: 'api-key-env', description: 'Environment variable holding the API key', type: 'string'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm provider set openrouter --base-url https://openrouter.ai/api --api-key-env OPENROUTER_API_KEY',
      'agent-farm provider set deepseek --base-url https://api.deepseek.com --api-key-env DEEPSEEK_API_KEY',
    ],
  },
  {
    name: 'provider show',
    usage: 'agent-farm provider show',
    group: 'inspect',
    description: 'Show the currently configured provider, if any.',
    flags: [
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm provider show',
    ],
  },
  {
    name: 'provider clear',
    usage: 'agent-farm provider clear',
    group: 'configure',
    description: 'Remove the provider configuration. All profiles will use their native harness.',
    flags: [
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: [
      'agent-farm provider clear',
    ],
  },
  {
    name: 'plugin install',
    usage: 'agent-farm plugin install [SOURCE|BUNDLED-NAME]',
    group: 'plugins',
    description: 'Install or update one isolated plugin. With no source, install bundled greenfield; a bundled name selects another plugins/ folder.',
    examples: [
      'agent-farm plugin install',
      'agent-farm plugin install /path/to/config',
    ],
  },
  {
    name: 'plugin list',
    usage: 'agent-farm plugin list',
    group: 'plugins',
    description: 'List installed plugin names, versions, sources, and profile counts.',
    examples: ['agent-farm plugin list'],
  },
  {
    name: 'plugin uninstall',
    usage: 'agent-farm plugin uninstall NAME',
    group: 'plugins',
    description: 'Uninstall receipt-owned files that are unchanged and report modified files left in place.',
    examples: ['agent-farm plugin uninstall roles'],
  },
  {
    name: 'plugin validate',
    usage: 'agent-farm plugin validate SOURCE',
    group: 'plugins',
    description: 'Validate a configuration directory: check all profiles resolve, skills exist, and agent definitions parse.',
    examples: [
      'agent-farm plugin validate /path/to/config',
    ],
  },
  {
    name: 'snapshot create',
    usage: 'agent-farm snapshot create [--directory DIR] [--json] [--config-root DIR]',
    group: 'plugins',
    description: 'Copy every installed plugin, and the config root\'s own agents and profiles, into DIR/.agent-farm/snapshots/<digest>/ and print its path. The same installed files give the same folder. Pass it to run --snapshot. --json prints {path, digest, plugins}.',
    flags: [
      {name: 'directory', description: 'The launch directory that holds the snapshot', type: 'string', default: 'current directory'},
      {name: 'json', description: 'Print {path, digest, plugins} as JSON', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory whose plugins are copied', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm snapshot create --directory ~/sessions/s1 --json'],
  },
  {
    name: 'plugin pack',
    usage: 'agent-farm plugin pack SOURCE OUTPUT',
    group: 'plugins',
    description: 'Create a checksummed plugin package from a source configuration directory.',
    examples: ['agent-farm plugin pack ./plugins/roles /tmp/roles-package'],
  },
  {
    name: 'doctor',
    usage: 'agent-farm doctor',
    group: 'inspect',
    description: 'Check your setup: prerequisites, config directory, profiles, skills, and MCP sign-ins for the current directory\'s workspace.',
    examples: [
      'agent-farm doctor',
    ],
  },
  {
    name: 'installed',
    usage: 'agent-farm installed --json',
    group: 'plugins',
    description: 'What is installed from the registry, as JSON (schema 1): version, subscribed or pinned, switched off and why, the files you edited, and an update that waits for you. Reads only this computer.',
    flags: [
      {name: 'json', description: 'Required: the only form there is', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm installed --json'],
  },
  {
    name: 'install',
    usage: 'agent-farm install @PUBLISHER/PROFILE[@X.Y.Z] [--accept FINGERPRINT] [--preview --json]',
    group: 'plugins',
    description: 'Install a copy of a profile from the registry in settings.json. It stays as it is until you update it. Shows what it can do and asks first. With a version, installs that one, also to go back to it. See CONFIGURATION.md, Profiles from a registry.',
    flags: [
      {name: 'accept', description: 'Accept what this exact version can do, given its fingerprint; for when there is no terminal to ask in', type: 'string'},
      {name: 'preview', description: 'Install nothing; print what this version can do, what is new and which of your edits clash. Needs --json', type: 'boolean'},
      {name: 'json', description: 'Print the preview as JSON (schema 1), for programs such as Pane', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm install @night-owls/night-shift'],
  },
  {
    name: 'subscribe',
    usage: 'agent-farm subscribe @PUBLISHER/PROFILE [--accept FINGERPRINT] [--preview --json]',
    group: 'plugins',
    description: 'Install a profile from the registry and keep it up to date. An update installs itself once it has been live for a day, unless it can do more or changes what it runs; then it waits for you. Your edits are kept.',
    flags: [
      {name: 'accept', description: 'Accept what this exact version can do, given its fingerprint; for when there is no terminal to ask in', type: 'string'},
      {name: 'preview', description: 'Install nothing; print what this version can do, what is new and which of your edits clash. Needs --json', type: 'boolean'},
      {name: 'json', description: 'Print the preview as JSON (schema 1), for programs such as Pane', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm subscribe @night-owls/night-shift'],
  },
  {
    name: 'update',
    usage: 'agent-farm update [@PUBLISHER/PROFILE] [--accept FINGERPRINT] [--merged] [--preview --json]',
    group: 'plugins',
    description: 'Update one profile from the registry, or all of them, keeping your edits. If you and the publisher changed the same file, nothing changes and the files are named.',
    flags: [
      {name: 'accept', description: 'Accept what this exact version can do, given its fingerprint; for when there is no terminal to ask in', type: 'string'},
      {name: 'merged', description: 'Finish an update whose clashing files were merged with the merge-my-profile-update skill', type: 'boolean'},
      {name: 'preview', description: 'Install nothing; print what this version can do, what is new and which of your edits clash. Needs --json', type: 'boolean'},
      {name: 'json', description: 'Print the preview as JSON (schema 1), for programs such as Pane', type: 'boolean'},
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm update'],
  },
  {
    name: 'pin',
    usage: 'agent-farm pin @PUBLISHER/PROFILE',
    group: 'plugins',
    description: 'Keep a profile from the registry at the version you have.',
    flags: [
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm pin @night-owls/night-shift'],
  },
  {
    name: 'unpin',
    usage: 'agent-farm unpin @PUBLISHER/PROFILE',
    group: 'plugins',
    description: 'Let a pinned profile be updated again.',
    flags: [
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm unpin @night-owls/night-shift'],
  },
  {
    name: 'remove',
    usage: 'agent-farm remove @PUBLISHER/PROFILE',
    group: 'plugins',
    description: 'Remove a profile that came from the registry. Files you edited are left in place and named.',
    flags: [
      {name: 'config-root', description: 'Configuration directory', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm remove @night-owls/night-shift'],
  },
  {
    name: 'publish',
    usage: 'agent-farm publish SOURCE --registry URL --notes TEXT [options]\n       agent-farm publish --pull @PUBLISHER/PROFILE@X.Y.Z --reason TEXT --registry URL',
    group: 'plugins',
    description: 'Publish a plugin folder to a profile registry as @publisher/<plugin name>. Checks it, stops while it holds private things, shows every file that would leave this computer, and uploads only after a yes. The release then waits for its second approval. --pull withdraws a version. See CONFIGURATION.md, Publishing.',
    flags: [
      {name: 'registry', description: 'Address of the registry; https, or http on this computer', type: 'string'},
      {name: 'notes', description: 'Change notes, shown with the version', type: 'string'},
      {name: 'publisher', description: 'Publisher to publish as; needed only when you belong to several', type: 'string'},
      {name: 'version', description: "Version to publish; defaults to plugin.yaml's when it is new, else the next patch. Written back to plugin.yaml after the upload", type: 'string'},
      {name: 'yes', description: 'Upload without a prompt, given the code printed for exactly these files, version and notes', type: 'string'},
      {name: 'pull', description: 'Withdraw this version instead of publishing', type: 'string'},
      {name: 'reason', description: 'With --pull: why, shown to the people who installed it', type: 'string'},
      {name: 'config-root', description: 'Configuration directory, which keeps the one-hour sign-in', type: 'string', default: '~/.config/agent-farm'},
    ],
    examples: ['agent-farm publish ./night-shift --registry http://127.0.0.1:8080 --notes "First release"'],
  },
  {
    name: 'help',
    usage: 'agent-farm help [COMMAND]',
    group: 'start',
    description: 'Show command reference. With a command name, show details for that command.',
    examples: [
      'agent-farm help',
      'agent-farm help run',
    ],
  },
  {
    name: 'version',
    usage: 'agent-farm version | agent-farm --version | agent-farm -v',
    group: 'start',
    description: 'Print the installed Agent Farm version.',
    examples: [
      'agent-farm version',
      'agent-farm --version',
      'agent-farm -v',
    ],
  },
];

export function findCommand(name: string): Command | undefined {
  return commands.find(c => c.name === name);
}

export const groupLabels: Record<string, string> = {
  start: 'Getting started',
  launch: 'Launch',
  inspect: 'Inspect',
  configure: 'Configure',
  plugins: 'Plugins',
};

export const groupOrder = ['start', 'launch', 'inspect', 'configure', 'plugins'];
