# Bundles and destinations

Every piece of work has one bundle: a folder holding all the pages written for a person. What a bundle is never changes. Where it is published can.

## The bundle

```
<root>/<slug>/
  index.html           the brief. It is the hub, so opening the folder lands on it
  options.html
  decisions.html
  cover-sheet.html
  trace.html           conversation viewer, present in every bundle
  explainers/<topic>.html
  mockups/<screen>-v<n>-<option>.html     or .png
  evidence/            screenshots and recordings
  bundle.json
```

- `<slug>` is a short kebab-case name for the work, the same one used for the branch.
- Link between documents with relative links only (`options.html#decision-1`, `explainers/queue.html`). A bundle must work unchanged when it is opened from disk, zipped, copied, or published somewhere else.
- Every brief and plan cover sheet has a visible **Contents & related files** navigation near the top:
  - Section anchor links, and a table of every other existing bundle file, including supporting evidence and `bundle.json`, each with its linked filename or title and its purpose. For a large evidence collection, link an evidence index that lists each file.
  - Update it, and the document list in `bundle.json`, as files are added. Check local targets and anchors before publishing.
  - Link only files that already exist. If there are none yet, say so.
  - Each related document links back to `index.html`.
  - The brief is the bundle's front page and stays the planner's document. In an orchestrated Session the item's page, which the orchestrator's renderer generates, links the brief and cover sheet and carries the findings file, the post-mortem (if any) and the trace once the PR's review loop closes; the orchestrator adds nothing to the brief.
- An explainer written before any brief exists gets its own bundle, and is moved in and linked when the brief appears.
- Every bundle includes `trace.html`. Link it from the hub and the cover-sheet contents, and list it in `bundle.json`. A post-mortem, when one is written, lives in the PR's own artifact and is linked from the item page in an orchestrated Session, or from the hub when a standalone implementer writes it ([post-mortem.md](post-mortem.md)). Create other documents only when needed. Until a trace is captured, `trace.html` says plainly that capture is pending or unavailable.
- `cover-sheet.html` is the single implementation handoff, read by the person and by agents. It includes package outcomes and validation criteria, and links the approved design. When the input is a legacy plan, bring every decision, requirement, approach, schema implication, risk, and check that needs user review into the HTML cover sheet, so the reader can understand and approve the plan from that page alone. Legacy files can stay as supporting evidence; status and evidence keep their paths and revisions for verification.

`bundle.json` is how a later session, or an orchestrator, finds and updates the same bundle instead of making a second one:

```json
{
  "slug": "scheduled-texts",
  "title": "Scheduled texts",
  "status": "draft | ready for options | ready for plan | approved | in build | done",
  "documents": ["index.html", "options.html", "explainers/sending-pipeline.html"],
  "destination": "local",
  "published": { "kind": null, "id": null, "url": null },
  "updated": "<ISO 8601 time>"
}
```

## Where it goes

A finished bundle is a local folder. `<root>` is the first of these that applies:

1. A path the person gives in this conversation, or in a `docs` line in the launch context
2. The Session folder your starting message names, under an orchestrator
3. `tmp/greenfield/` in the project you were started in. Check that `tmp/` is git-ignored, and never commit a bundle unless the person asks for it to live in the repository.

## Publishing somewhere else

Publish a copy only when the person asks to keep or share it. A destination named in `docs`, the workspace instructions or the repository's conventions says where a copy goes, not that one is wanted. Use the place the person names, else the `docs` line, else the workspace instructions, and record it as `destination` in `bundle.json`. The local bundle stays the working copy.

Upload only the pages the person named, with the images they show, and later update only those. The whole bundle goes only when they asked for the whole bundle. A page added later, such as a trace, a post-mortem or evidence, stays local unless the request covers it; a trace also goes when the workspace instructions say to publish traces. Leave links to pages that stay local as they are, and tell the person which ones those are.

1. Build or update the bundle locally first.
2. Publish it with the tools this session has for that destination, following that destination's own skill or documentation. Keep the folder structure and the relative links. One piece of work maps to one container there (one workspace, one folder, one page tree).
3. If `bundle.json` already has a `published.id`, update that same container. Never create a second one. If you are unsure whether an earlier publish succeeded, look before retrying.
4. Private by default. Never widen who can see it unless the person asks.
5. Read back what you published, then record its `kind`, `id`, and `url` in `bundle.json`.
6. If the destination cannot hold several linked files, publish the first named page with the other named pages' content reachable from it as best the destination allows, and say what was lost.
7. If the tools are missing or publishing fails, say so plainly, keep working from the local bundle, and give its path. Never claim something was published that was not.

Give the person the published link when there is one, and the local path otherwise.

## Session telemetry in the same artifact

When the workspace or person requests telemetry evidence, use the workspace's
collection and export instructions. Include only sessions associated with this
work and their relevant descendants.
Keep the evidence under `evidence/telemetry/`, preserve its provenance and
completeness metadata in `bundle.json`, and when the person asked for the whole bundle, include it with the
other files in the same container. The export command writes the telemetry record
in `bundle.json`; never write it by hand. In an orchestrated Session the
orchestrator exports its workers' telemetry after they exit; workers do not
export their own.

Collection, export commands, provider configuration, and destination-specific
upload procedures come from the project's workspace instructions.
Conversation content requires explicit authorization; even metadata can contain
private paths or tool arguments. Preserve the artifact's audience.

A running session's evidence is a live snapshot, so the orchestrator
exports each worker after it finishes, and updates the published copy if the person asked for the whole bundle. Distinguish local export from successful upload,
verify any published evidence, and report incomplete snapshots or failures plainly.

## Post-mortem

A post-mortem is written only when something went wrong, after the PR's review loop closes, by the orchestrator (or by a standalone implementer), following [post-mortem.md](post-mortem.md). It lives in the PR's own artifact; the item page links it in an orchestrated Session, and the brief's Contents & related files link it when a standalone implementer writes it. Label a blocked or failed ending as blocked or failed.

## Conversation viewer

Every bundle contains a `trace.html` that reads locally, built with `session-trace`. Lead with the user messages and agent replies in order, with clear roles and readable formatting. Tool calls start collapsed and expand independently, so opening a conversation leaves its tool details closed. Keep worker threads separate and easy to reach. Link the viewer prominently from the hub, plan, and post-mortem.

Include only the sessions explicitly identified for this task and its descendants. Respect conversation-capture authorization and the destination's audience: an explicit request for a conversation viewer authorizes that scope only, and unrelated history or public sharing needs its own authorization. If capture is unauthorized or unavailable, include an honest status page and ask for any permission that is required. Record omissions, redactions, missing workers, and whether the snapshot is final. Never substitute a made-up transcript or internal reasoning for the messages users saw.
