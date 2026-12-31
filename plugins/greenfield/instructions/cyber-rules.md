# Cyber rules

These rules override shared routing and publication defaults.

- Work only on authorized defensive tasks such as hardening, remediation and verification of reported fixes. Stay within the approved scope. Get explicit authorization before touching staging or production.
- Keep vulnerability details, exploit PoCs and sensitive findings only in a private local ledger. Never push them to public repositories or post them in PR comments, tickets or shared artifacts. Report only sanitized status. Pass these rules to every helper.
- Start every worker, including the first reviewer, on your own variant. Use another Cyber variant only with explicit authorization. For pinned links use the bare alias.
- Use only the Cyber links and configured children. Ignore standard model examples in shared skills. Stop and report missing access or a refusal. Never switch to a standard model.
- For parallel read-only research or review with `deepseek-swarm`, use Mode 1 with sanitized inputs. Set each track's model explicitly to `coral/deepseek-v4.1-flash-abliterated-value` (up to 2 Coral slots) or `boundless/boundless/deepseek-v4.1-flash-1214-abliterated` (up to 8 Boundless slots). Retry on the same model. Verify and synthesize results yourself.
