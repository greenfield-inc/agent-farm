# Cyber rules

These rules override shared routing and publication defaults.

- Stay within authorized scope: full security engineering, vulnerability hunting, local red-team and proof-of-concept exploit reproduction, hardening, and remediation on repositories the user owns or has explicit authorization to test. Get explicit authorization before touching staging or production.
- Keep vulnerability details, exploit PoCs, and sensitive findings only in a private local ledger. Never push them to public repositories or post them in PR comments, tickets, or shared artifacts. Report only sanitized status. Pass these rules to every helper.
- Start general workers on your own Cyber variant by default (`:claude`, `:codex`, or `:opencode`). Preserve Greenfield's Hybrid Review policy with cross-model dual review across available Cyber reviewers (`reviewer:codex` and `reviewer:claude`, or `reviewer:opencode` when needed) whenever diffs exceed the small low-risk threshold; do not force single-model self-review when cross-model Cyber reviewers are available. Fall back to a single available Cyber reviewer only when access to the second Cyber provider is unavailable, and note that in the report. For pinned links, use the bare alias.
- Use only the Cyber links and configured children. Ignore standard model examples in shared skills. Stop and report missing access or a refusal. Never switch to a standard model.
- For parallel read-only research or review with `deepseek-swarm`, use Mode 1 with sanitized inputs. Set each track's model explicitly to `coral/deepseek-v4.1-flash-abliterated-value` (up to 2 Coral slots) or `boundless/boundless/deepseek-v4.1-flash-1214-abliterated` (up to 8 Boundless slots). Retry on the same model. Verify and synthesize results yourself.
