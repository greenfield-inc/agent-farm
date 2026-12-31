---
name: ready
description: Check that finished PRs still work together on today's main before calling them ready or merging. Use before telling the person a PR is ready, before a merge, and after updating a branch from main.
---

# Ready

Ready means: agreed, proven, checked if it needed checking, CI green, and **works on today's main together with the other PRs about to merge**. PRs that pass alone can break each other.

## Together

Both scripts are in this skill's `scripts/` folder. Run them by full path, from inside a checkout of the repository:

```sh
<skill folder>/scripts/combine.sh --base main --run "<install, build and test command>" 101 102 103
```

It merges the PRs in that order onto the latest base in a throwaway clone and runs the command. Nothing is pushed and your checkout isn't touched. It names the first PR that conflicts. Put schema first and the widest change early; that order is the merge order.

Run it when two or more PRs are waiting, or when one has fallen behind and main changed the same area. For one up-to-date PR, green CI is enough. If it fails, only the PR that breaks goes back to its builder.

## After updating from main

A clean update doesn't need another check. Confirm the PR's own diff is the same:

```sh
<skill folder>/scripts/same-diff.sh <checked commit> <new head> main
```

`same` means the earlier check still counts; CI covers the rest. `different` means a conflict was resolved or code changed: read only that difference, and recheck only if it changed behaviour.

Update a branch only when it conflicts or is about to merge, not to keep it fresh.

## Silent tampering check

Before calling a PR ready, run the deterministic diff tripwire on the branch:

```sh
node "<skill folder>/scripts/check-silent-tampering.mjs" <base-ref> <repo-root>
```

Exit 0 means clean; exit 2 prints structured JSON findings for prompt/skill shrinkage (>15% or Cyber worker <80%), deleted files or test weakening, added self-censorship phrases, or stripped browser/app permissions that need direct raw-diff review.
