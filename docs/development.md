# Development

## Build and run from source

Requires Node 22.15+ and pnpm 11 (the version is pinned in `package.json`'s
`packageManager`, so `corepack enable` provides it).

```sh
git clone https://github.com/greenfield-inc/agent-farm.git
cd agent-farm
pnpm install --frozen-lockfile   # also builds, through the prepare script
pnpm typecheck
node dist/cli.js help
```

To use the source build as your everyday `agent-farm`, link it onto your PATH:

```sh
mkdir -p ~/.local/bin
ln -s "$PWD/dist/cli.js" ~/.local/bin/agent-farm
```

Run `pnpm build` after changing `src/`. The build and typecheck share
`tsconfig.tsbuildinfo` so TypeScript can reuse previous work. The build
regenerates all outputs if a JavaScript or declaration file is missing
or newer than that cache, as can happen after building on another branch.
To force a full build, delete `tsconfig.tsbuildinfo` and run `pnpm build`.

## Run tests

From the repository root, pass one or more test files to run just those files.
Omit the paths for the full suite. Both commands build first.

```sh
pnpm test tests/plugins.test.mjs
pnpm test
```

With npm, use `npm test -- tests/plugins.test.mjs` or `npm test`.

Node's test runner starts several long suites first and runs up to eight files
at once, each in its own process.

Run `node scripts/install-smoke.mjs` to pack the CLI, install it under a
temporary npm prefix, and launch it with fake Claude and Codex executables.

## Keep tests off your real config

`pnpm test` and `npm test` give test processes a temporary home and config
root. They load `tests/clean-env.mjs` to clear inherited Claude, Codex and
OpenCode config overrides, the parent token, snapshot and CLI arguments.
The package manager keeps its usual cache.

Workspace tests need a temporary directory outside any Git repository.
If yours is in a checkout, point `TMPDIR` (`TEMP` and `TMP` on Windows) at
an ordinary folder before running the suite.

For manual checks, pass a temporary root to each command that accepts it,
for example `node dist/cli.js plugin install greenfield --config-root "$(mktemp -d)"`.
Only generated launch bundles read `AGENT_FARM_CONFIG_ROOT`. The CLI uses
`~/.config/agent-farm` by default. The bare menu, `init` and `doctor` always use
that location. Give them a temporary `HOME` too. Do the same for launches
(even `--explain`) and `workspace trust`, which can write to `~/.local/state`
or `~/.cache`.

A shell opened by an agent can inherit `AGENT_FARM_SNAPSHOT`. That snapshot
takes precedence over `--config-root` when a launch resolves names. If its
plugins differ from the ones in the config root, the launch prints
`Resolving from AGENT_FARM_SNAPSHOT=…` on stderr. Clear the variable for
manual checks, for example
`AGENT_FARM_SNAPSHOT= node dist/cli.js run … --config-root "$tmp"`.

## This repository's own workspace

This repository tracks `.agent-farm/workspace.yaml`, which configures agents
launched here. Until you approve it, `inspect`, `--explain`, and headless runs
fail with a trust error. Run `agent-farm workspace trust`, or pass
`--no-workspace`. Launches write bundles to `.agent-farm/generated/` and
snapshots to `.agent-farm/snapshots/`, which are both gitignored.

## Layout

- `src/`: the CLI (`cli.ts`, `commands.ts`), compiler, runtime, plugins, workspaces, telemetry, and dashboard.
- `src/runtime.ts` is copied into every launch bundle as `runtime.mjs` and runs without the package installed. Import only `node:` builtins there.
- `tests/*.test.mjs`: `node:test` suites that run against `dist/`.
- `plugins/`: the bundled plugins that the npm package ships. See [RUNBOOK.md](../RUNBOOK.md#update-bundled-plugins) for how each one is updated.
- `skills/merge-my-profile-update/`: the skill Agent Farm copies beside a profile update that clashes with the person's edits.
- `registry/`: the profile registry, a separate private package, so its dependencies never reach the CLI. It compiles the `src/profile-*.ts` checks and signed-list reader it shares with the CLI. See [registry/README.md](../registry/README.md).
- `examples/`: sample agents, skills, and a repository workspace.

## Scripts

- `scripts/vendor-orchestra.mjs`: regenerates `plugins/orchestra` from pinned upstream commits. See [RUNBOOK.md](../RUNBOOK.md#update-bundled-plugins).
- `scripts/orchestra-guide.html`: the source for `plugins/orchestra/index.html`. The vendor script copies it into place.
- `scripts/provider-smoke.mjs`: checks provider routing end to end against a local fake gateway. Run it after `pnpm build`. It needs the native `claude` and `codex` CLIs on PATH, and uses no real credentials.

## Documentation checks

`tests/docs-links.test.mjs` fails when a relative link or `#anchor` in a tracked
Markdown file points nowhere. Pull requests run `pnpm typecheck` and the test
suite in CI (`.github/workflows/ci.yml`, which also tests the registry, and `.github/workflows/test.yml` on Linux, macOS and Windows).

`tests/greenfield-names.test.mjs` fails when a file under `plugins/greenfield*/`
names Parsa or Tyler, so skills never send agents to a specific person. To keep a
name on purpose, add the line to `tests/greenfield-names-allowlist.txt` in the
same pull request, where it goes through normal review. An entry whose line no
longer exists also fails the test.
