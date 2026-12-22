# Profile registry

The service behind `agent-farm publish`: Postgres for data, a file store for the
profiles, and a separate signer for the list of pulled versions. Nothing is
deployed yet. [Publishing](../CONFIGURATION.md#publishing) covers the command.

## Run it on your computer

You need Postgres. Use a database whose name ends in `_dev`.

```sh
pnpm install --frozen-lockfile && pnpm --filter ./registry build
cd registry
createdb registry_dev
export DATABASE_URL=postgres://127.0.0.1/registry_dev
export FILE_STORE=../tmp/registry/files PULLED_STORE=../tmp/registry/pulled
export GITHUB_CLIENT_ID=stand-in GITHUB_STAND_IN=http://127.0.0.1:8081

node dist/registry/src/admin.js setup
node dist/registry/src/admin.js add-member night-owls 101 mira-example
node dev/fake-github.mjs &              # signs everyone in as account 101
node dist/registry/src/server.js        # http://127.0.0.1:8080
```

A checked release stays `waiting`. The passkey approval that makes one live comes
next; until then only `node dev/make-live.mjs @night-owls/night-shift 1.0.0` can.
It is left out of the container image, and refuses a Cloud Run environment, a
database on another computer, and one whose name doesn't end in `_dev`. The
service itself has no request or setting that makes a version live.

`pnpm --filter ./registry test` starts its own temporary Postgres. Set `PG_BIN`
to the folder holding `initdb` if it isn't found.

## Settings

| Variable | Used by | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | all | Postgres address |
| `FILE_STORE` | service | Profile files: a folder, or `gs://bucket` |
| `PULLED_STORE` | service, signer | The signed list: a folder, or `gs://bucket` |
| `GITHUB_CLIENT_ID` | service | The GitHub OAuth app, with device flow on. It needs no client secret |
| `GITHUB_STAND_IN` | service | A stand-in GitHub on this computer, for development; refused on Cloud Run |
| `SIGNING_KEY` | signer | A P-256 key file, for local use only, or `projects/…/cryptoKeyVersions/N` in Google's key service |
| `PORT` | service | Defaults to 8080 |

`admin.js` also has `remove-member PUBLISHER GITHUB-ID`, which takes effect at
once, and `add-admin GITHUB-ID LOGIN` and `remove-admin GITHUB-ID`; an admin can
pull any version. People are added by GitHub's permanent account number, since a
login can change hands.

## Requests

All under `/v1`. Send `Authorization: Bearer TOKEN` where a sign-in is needed.

| Request | Answer |
| --- | --- |
| `POST sign-in`, then `POST sign-in/token` with `device_code` | A GitHub code to enter; then 202 while waiting, or a one-hour token |
| `GET me` | The signed-in person and their publishers |
| `GET search?q=&offset=` | Up to 50 live profiles |
| `GET profiles/@publisher/name` | A profile and its versions |
| `GET profiles/@publisher/name/versions/1.2.0` | One version: files, powers, flags, notes |
| `GET …/versions/1.2.0/download` | The package. Its SHA-256 is the version's fingerprint |
| `POST profiles/@publisher/name/versions` | Publish `{notes, package}`; members only |
| `POST …/versions/1.2.0/pull` | Pull with a `reason`; members and admins |
| `GET pulled` | The signed list of pulled versions |

Only the publisher's members and admins see a version that was never live.

## What protects it

- **Uploads.** A package is a JSON list of paths and contents, so it can't hold a
  link or a compressed bomb. The service repeats every check the command made, in
  a thread with a time and memory limit, and never runs, builds or installs
  anything in it. Risky patterns, such as a download piped into a shell, are
  recorded as flags for the approver. A file whose hooks or commands can't be read
  for certain is refused. There is no malware scanner.
- **Versions.** Files are named by their fingerprint and never overwritten, and a
  database trigger refuses changes to a stored version. A stored file that no
  longer matches its fingerprint isn't served.
- **Sign-in.** The service reads the GitHub account once and discards GitHub's
  token. GitHub says whether two-factor is on for the account, but not which
  method, or whether it was used for this sign-in.
- **The pulled list.** `node dist/registry/src/signer.js` (add `--first` the very
  first time) signs the list with a key the service never has. A version it has
  signed stays on the list whatever the database says later. This holds only if,
  once deployed, the signer runs under its own identity, that identity alone can
  use the key and write `PULLED_STORE`, and the service can only read that store.
  Readers check the signature and refuse a list older than the last they saw
  (`src/pulled.ts`).

Requests aren't rate-limited yet. Add that before the service goes online.
