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

Rebuild with `pnpm build` after changing `src/`.

## Keep tests off your real config

Every CLI command reads and writes `~/.config/agent-farm` unless you pass
`--config-root DIR`. The CLI ignores the `AGENT_FARM_CONFIG_ROOT` environment
variable; only generated launch bundles read it. The bare `agent-farm` menu,
`init`, and `doctor` have no `--config-root` option and always use
`$HOME/.config/agent-farm`. Tests also create `.codex`, `.local`, and `.cache`
under `HOME`, and some inherit the whole environment, so an exported
`AGENT_FARM_CONFIG_ROOT` or `CODEX_HOME` in your shell can change their results.

A shell an agent launch started (a Pane tab, a launch link) also inherits
`AGENT_FARM_SNAPSHOT`, and an inherited snapshot wins over `--config-root` when a
launch resolves names, so a manual check would run the parent's plugin version.
When the inherited snapshot's plugins differ from those installed in that config
root, the launch prints `Resolving from AGENT_FARM_SNAPSHOT=…` on stderr. Run
manual checks with `AGENT_FARM_SNAPSHOT=` (empty), for example
`AGENT_FARM_SNAPSHOT= node dist/cli.js run … --config-root "$tmp"`.

Run the suite against scratch directories:

```sh
pnpm build
env -u CODEX_HOME -u AGENT_FARM_NATIVE_CODEX_HOME \
  HOME="$(mktemp -d)" AGENT_FARM_CONFIG_ROOT="$(mktemp -d)" \
  node --import ./tests/clean-env.mjs --test tests/*.test.mjs
```

`tests/clean-env.mjs` drops the `AGENT_FARM_PARENT`, `AGENT_FARM_SNAPSHOT` and
`AGENT_FARM_CLI` a shell inherits from an agent launch (a Pane tab, a launch
link), so the suite runs the same inside one.

`pnpm test` runs the same tests after a build, using your real `HOME`. Don't
combine `pnpm test` with a temporary `HOME`: pnpm then looks for its store and
cache in the new `HOME` and tries to reinstall.

For manual checks, pass a temporary root to every command, for example
`node dist/cli.js plugin install greenfield --config-root "$(mktemp -d)"`.
Launches (even `--explain`), `workspace trust`, the bare menu, `init`, and
`doctor` can also create telemetry, trust, or cache directories under `~/.local/state`
and `~/.cache`, so set `HOME` to a temporary directory for those too.

## This repository's own workspace

This repository tracks `.agent-farm/workspace.yaml`, which configures agents
launched here. Until you approve it, `inspect`, `--explain`, and headless runs
fail with a trust error. Run `agent-farm workspace trust`, or pass
`--no-workspace`. Launches write bundles to `.agent-farm/generated/` and
snapshots to `.agent-farm/snapshots/`, which are both gitignored.

## Layout

- `src/`: the CLI (`cli.ts`, `commands.ts`), compiler, runtime, plugins, workspaces, telemetry, Session history (`history*.ts`), and dashboard.
- `src/runtime.ts` is copied into every launch bundle as `runtime.mjs` and runs without the package installed. Import only `node:` builtins there.
- `tests/*.test.mjs`: `node:test` suites that run against `dist/`.
- `plugins/`: the bundled plugins that the npm package ships. See [RUNBOOK.md](../RUNBOOK.md#update-bundled-plugins) for how each one is updated.
- `skills/merge-my-profile-update/`: the skill Agent Farm copies beside a profile update that clashes with the person's edits.
- `registry/`: the profile registry, a separate private package, so its dependencies never reach the CLI. It compiles the `src/profile-*.ts` checks and signed-list reader it shares with the CLI. See [registry/README.md](../registry/README.md).
- `history/`: the Session history service, another separate private package. It compiles the sign-in, database and file store code of `registry/src/`. See [history/README.md](../history/README.md).
- `examples/`: sample agents, skills, and a repository workspace.

## Scripts

- `scripts/vendor-orchestra.mjs`: regenerates `plugins/orchestra` from pinned upstream commits. See [RUNBOOK.md](../RUNBOOK.md#update-bundled-plugins).
- `scripts/orchestra-guide.html`: the source for `plugins/orchestra/index.html`. The vendor script copies it into place.
- `scripts/provider-smoke.mjs`: checks provider routing end to end against a local fake gateway. Run it after `pnpm build`. It needs the native `claude` and `codex` CLIs on PATH, and uses no real credentials.

## Documentation checks

`tests/docs-links.test.mjs` fails when a relative link or `#anchor` in a tracked
Markdown file points nowhere. Pull requests run `pnpm typecheck` and the test
suite in CI (`.github/workflows/ci.yml`, which also tests the registry and the Session history, and `.github/workflows/test.yml` on Linux, macOS and Windows).

`tests/greenfield-names.test.mjs` fails when a file under `plugins/greenfield*/`
names Parsa or Tyler, so skills never send agents to a specific person. To keep a
name on purpose, add the line to `tests/greenfield-names-allowlist.txt` in the
same pull request, where it goes through normal review. An entry whose line no
longer exists also fails the test.
