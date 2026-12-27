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
| `READ_CONNECTIONS`, `SEND_CONNECTIONS`, `SEARCH_CONNECTIONS` | The most database connections one copy opens for each. Default to 8, 8 and 3 |
| `PORT` | Defaults to 8090 |

## Organizations and people

There are no invites. The operator runs `node dist/history/src/admin.js` with:

| Command | What it does |
| --- | --- |
| `setup [SERVICE-ROLE]` | Creates the tables in an empty database. With a role, also gives it only the rights the service needs, and creates it (without a password) if it doesn't exist |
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

- **Identities.** The service runs as its own identity, with rights to its bucket and as the smaller database role from
  `setup` only. `admin.js` runs under a second one that owns the tables, which only the operator may use. Neither has a
  password or key file where the host can do without.
- **Reach.** The service checks sign-ins itself, so anyone may reach it, over HTTPS only and without a load balancer in
  front: the sender's address is read as Cloud Run gives it, and rates are counted in each copy on its own. The database
  has a private address only, and the bucket refuses public access.
- **Size.** Two copies open up to 38 database connections, which fits a database that allows 50. More copies need a
  larger one or lower settings; while a new version starts, the old copies count too. A copy takes in up to 256 MiB of
  bodies at once and holds each file being read in memory: give it 2 GB, and at most 20 requests at once. Allow a request
  300 seconds. A request to the bucket is given up after 15 seconds.
- **Deleting for good** needs the bucket's soft delete, object versioning and retention rules off. Database backups
  still hold a deleted Session until they expire, so keep them for a short, stated time (7 days, say). After restoring
  one, delete again what was deleted since.
- **Logs** have one line of JSON for each sign-in, refused sign-in, deleted Session and, from `admin.js`, member change,
  with ids only. They never hold conversation text, file names, searches or tokens. An error is logged
  as its code and place, without its message. Postgres logs failed statements itself, and can
  quote their contents: set `log_min_error_statement` to `panic`, `log_error_verbosity` to `terse` and `log_statement`
  to `none`. Log reads of the bucket and changes to rights, and have an alert for any other identity using the bucket or
  the database.
- **Spending.** Set the most copies, a budget and alerts on the bucket's and the database's size: the service has no
  limit on what an organization stores.
- **Updates.** Pin the base image, scan and rebuild it monthly, and take Postgres's minor versions automatically.
