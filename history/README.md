# Session history

The service that keeps an organization's Sessions: conversations, files and Agent
Farm's telemetry. Members read and search them, people and agents alike. Postgres holds
the facts, the messages and the search; a file store holds files and raw records.
It is separate from the [registry](../registry/README.md), with its own database and
bucket, because this data is private. Nothing is deployed yet.

[CONTRACT.md](CONTRACT.md) has every request, who sees what, and the limits.

## Run it on your computer

You need Postgres 14 or later. Use a database whose name ends in `_dev`, and made-up Sessions.

```sh
pnpm install --frozen-lockfile && pnpm --filter ./history build
cd history
createdb history_dev
export DATABASE_URL=postgres://127.0.0.1/history_dev FILE_STORE=../tmp/history
export GITHUB_CLIENT_ID=stand-in GITHUB_STAND_IN=http://127.0.0.1:8081

node dist/history/src/admin.js setup
ORG=$(node dist/history/src/admin.js add-organization "Acme Shop")   # its key
node dist/history/src/admin.js add-admin "$ORG" 101 mira-example
node ../registry/dev/fake-github.mjs &   # signs everyone in as account 101
node dist/history/src/server.js          # http://127.0.0.1:8090
```

`curl -d '{"device_code":"device-1"}' http://127.0.0.1:8090/v1/sign-in/token` then gives you a token.

`pnpm --filter ./history test` starts its own temporary Postgres. Set `PG_BIN` to the
folder holding `initdb` if it isn't found.

## Settings

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL` | Postgres address |
| `FILE_STORE` | A folder, or `gs://bucket` |
| `GITHUB_CLIENT_ID` | A GitHub OAuth app with device flow on |
| `GITHUB_STAND_IN` | A stand-in GitHub on this computer, for development; refused on Cloud Run |
| `PORT` | Defaults to 8090 |

## Organizations and people

There are no invites. The operator runs `node dist/history/src/admin.js` with:

| Command | What it does |
| --- | --- |
| `setup` | Creates the tables in an empty database |
| `list` | Prints every organization with its key, and every person with their id, GitHub number and organizations |
| `add-organization NAME` | Makes an organization and prints its key, which never changes |
| `rename-organization KEY NAME` | Changes the name people see |
| `add-member KEY GITHUB-ID LOGIN` | Adds a member |
| `add-admin KEY GITHUB-ID LOGIN` | The same, as an admin, who can delete any of its Sessions. `add-member` makes them a plain member again |
| `remove-member KEY GITHUB-ID` | Ends their access to it at once. Their Sessions stay |
| `end-sign-ins GITHUB-ID` | Signs a person out everywhere at once, for a lost computer |

People are added by GitHub's permanent account number, since a login can change hands. The service
gives each person an id of its own, and everything but the `accounts` table points at that.

## Before it goes online

- **Deleting for good** also needs the bucket's soft delete and object versioning off. Database
  backups still hold a deleted Session until they expire, so keep them for a short, stated time.
- **Size.** Each copy of the service opens up to 23 database connections: 10 for reading, 10
  for sending and 3 for searching. It takes in up to 256 MiB of bodies at once; full of 25 MiB files it
  peaked near 700 MB of memory in a trial, so give it at least 1 GB.
  A request to the bucket is given up after 15 seconds.
- **Rates** are counted in each copy of the service on its own. The sender's address is read
  as Cloud Run gives it, without a load balancer in front.
- **Logs** have one line of JSON for each sign-in, refused sign-in, deleted Session and, from `admin.js`, member change,
  with ids only. They never hold conversation text, file names, searches or tokens. An error is logged
  as its code and place, without its message. Postgres logs failed statements itself, and can
  quote their contents: set `log_min_error_statement` to `panic` and `log_error_verbosity` to `terse`.
