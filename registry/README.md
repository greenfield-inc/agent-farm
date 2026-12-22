# Profile registry

The service behind `agent-farm publish`: Postgres for data, a file store for the
profiles, the website where people browse profiles and publishers approve releases with a
passkey, and a separate signer for the list of pulled versions. Nothing is
deployed yet. [Publishing](../CONFIGURATION.md#publishing) covers the command.

## Run it on your computer

You need Postgres. Use a database whose name ends in `_dev`.

```sh
pnpm install --frozen-lockfile && pnpm --filter ./registry build
cd registry
createdb registry_dev
export DATABASE_URL=postgres://127.0.0.1/registry_dev
export FILE_STORE=../tmp/registry/files PULLED_STORE=../tmp/registry/pulled
export GITHUB_CLIENT_ID=stand-in GITHUB_CLIENT_SECRET=stand-in GITHUB_STAND_IN=http://127.0.0.1:8081
export PUBLIC_URL=http://localhost:8080

node dist/registry/src/admin.js setup
node dist/registry/src/admin.js add-member night-owls 101 mira-example
node dev/fake-github.mjs &              # signs everyone in as account 101
node dist/registry/src/server.js        # http://localhost:8080
```

Publish with `--registry http://localhost:8080`. A checked release stays `waiting`
until you open the page the command prints and approve it with a passkey. Use
`localhost`, not `127.0.0.1`: a passkey can't belong to a number. The tests use a
passkey in software (`tests/passkey.mjs`).

`pnpm --filter ./registry test` starts its own temporary Postgres. Set `PG_BIN`
to the folder holding `initdb` if it isn't found.

## Settings

| Variable | Used by | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | all | Postgres address |
| `FILE_STORE` | service | Profile files: a folder, or `gs://bucket` |
| `PULLED_STORE` | service, signer | The signed list: a folder, or `gs://bucket` |
| `GITHUB_CLIENT_ID` | service | The GitHub OAuth app, with device flow on and `PUBLIC_URL/signed-in` as its callback address |
| `GITHUB_CLIENT_SECRET` | service | That app's secret. GitHub asks for it when a browser signs in |
| `PUBLIC_URL` | service | The one address people open, such as `https://gallery.example.com`. Passkeys belong to its host name, so changing that means everyone sets theirs up again |
| `GITHUB_STAND_IN` | service | A stand-in GitHub on this computer, for development; refused on Cloud Run |
| `SIGNING_KEY` | signer | A P-256 key file, for local use only, or `projects/…/cryptoKeyVersions/N` in Google's key service |
| `PORT` | service | Defaults to 8080 |

`admin.js` also has `remove-member PUBLISHER GITHUB-ID`, which takes effect at
once, and `add-admin GITHUB-ID LOGIN` and `remove-admin GITHUB-ID`; an admin can
pull any version. `reset-passkeys GITHUB-ID` is for a member who lost every
passkey: it deletes them and ends that person's sign-ins, so they set up a first
one again. The website can't do this. `feature @PUBLISHER/NAME` and `verify PUBLISHER`
set the Featured and Verified labels, and `unfeature` and `unverify` take them
away. Verified tells people that the Agent Farm team reads every release of that
publisher before it goes out; nothing enforces that. People are added by GitHub's permanent account number, since a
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

## The gallery

Anyone can read these pages, without signing in and without JavaScript:

| Page | What it shows |
| --- | --- |
| `/` | Featured, popular and new profiles |
| `/profiles?q=&show=&page=` | All profiles, or a search of names and descriptions. `show` is `featured`, `popular` or `new` |
| `/@publisher/name` | What a profile is and can do, its versions and change notes, and the commands to install it |
| `/@publisher` | A publisher's profiles |

- Only versions that have been live are shown. A pulled one stays listed, marked,
  with its reason.
- Install counts come from the `installs` table, rounded down. Under 25 the count is
  hidden and the profile isn't listed as popular. Nothing fills that table yet, so
  for now no counts or popular profiles appear.
- The pages set no cookies and the service stores nothing about visitors. Cloud Run
  logs every request's address and IP by default, searches included, so turn that
  off when deploying.

## Approving a release

These pages are for a browser and are not under `/v1`:

| Page | What it does |
| --- | --- |
| `/approve/@publisher/name/1.2.0` | Shows a release to the publisher's members, with every power and flag and what is new since the live version. Approve it with a passkey, or refuse it |
| `/passkeys` | Set up a passkey, add a spare, or remove one |

- Any member may approve, including the one who published. An admin who isn't a
  member can't.
- The first passkey needs only a GitHub sign-in. Adding or removing one after that
  needs a passkey you already have, and the last one can't be removed.
- The highest live version is what people get. Approving one below it doesn't change
  that, and the page says so.
- Refusing needs no passkey and can't be undone. A refused version has the status
  `pulled`, with "Refused before release" as its reason. Publish a higher version.
- Pulling a live version is `agent-farm publish --pull`, which never needs a passkey.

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
- **Approval.** Only a passkey's answer makes a version live. What an answer does is
  stored with the question: one sign-in, one version and its fingerprint. A question
  lasts five minutes and is deleted by the first answer, right or wrong. The passkey
  must have been used at `PUBLIC_URL`, by a person their device recognised.
  Membership is read again as the version goes live. Passkeys are checked with
  Node's own crypto (`src/passkeys.ts`).
- **The pages.** A profile's text is shown only as text and always in a box or cover, apart from the
  page's own words. Hidden characters, and lookalike letters inside a word in Latin
  letters, are written out as their codes, and a website that mixes alphabets is
  marked. The pages load nothing from other sites, can't be framed, and accept
  changes only from their own address.
- **History.** Publishing, approving, refusing, pulling, and adding, removing or
  resetting a passkey are each recorded with the person and time.
- **Sign-in.** The command holds a token and the browser a cookie that scripts
  can't read; each lasts an hour and neither works in place of the other, so a
  stolen token can't open the pages or set up a passkey. The service reads the
  GitHub account once and discards GitHub's token. GitHub says whether
  two-factor is on for the account, but not which method, or whether it was used
  for this sign-in.
- **The pulled list.** `node dist/registry/src/signer.js` (add `--first` the very
  first time) signs the list with a key the service never has. A version it has
  signed stays on the list whatever the database says later. This holds only if,
  once deployed, the signer runs under its own identity, that identity alone can
  use the key and write `PULLED_STORE`, and the service can only read that store.
  Run the signer at least once a day, even with nothing new to pull: computers warn,
  and stop updating by themselves, when the newest list is over 3 days old. People put
  the public half of the key in [their settings](../CONFIGURATION.md#profiles-from-a-registry);
  for a key file, `openssl ec -in key.pem -pubout` prints it.
  Readers check the signature and refuse a list older than the last they saw
  (`../src/profile-pulled.ts`).

Requests aren't rate-limited yet. Add that before the service goes online.
