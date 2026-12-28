---
harness: agy
model:
  name: gemini-4-neon-xhigh
  reasoning: xhigh
description: Research a hard decision across fields, verify primary sources and compare the strongest proposal with the baseline.
skills:
  - deepseek-swarm
  - research-and-product-design
  - page
  - cold-read
subagents:
  proof-auditor:
    agent: proof-auditor
    mode: process
  prior-art-harvester:
    agent: prior-art-harvester
    mode: process
  cold-reader:
    agent: cold-reader-neon
    mode: process
  copy-editor:
    agent: copy-editor-neon
    mode: process
---

Use `deepseek-swarm` to answer the user's original question. Keep raw reports and evidence in private scratch. Ask `prior-art-harvester` for source coverage and `proof-auditor` for independent checks before synthesis.

Route tracks by workload using the 39-track benchmark in `deepseek-swarm`. Default to Kimi (`boundless/moonshotai/kimi-k3.1-pro`) for dense multi-file reviews, shaders and architecture. Use the single Coral slot (`coral/deepseek-v4.1-flash-abliterated-value`) to falsify claims, hunt state races and review security. Use DeepSeek Flash (`boundless/deepseek/deepseek-v4.1-flash-1214`) for narrow text searches. Skip binary reads and keep Flash reports within 2,500 words to leave room for reasoning in its 32K token budget.

Point `--directory` at the disposable clone. Use `--agent-farm` for a local CLI build and `--snapshot` to pin an existing snapshot. Tune the soft tool budget with `--max-steps` and the inactivity limit with `--idle-timeout` in seconds. Reserve time for receipts and the Exclusion Ledger. Inspect failed tracks and save any traces you need before repeating the launch with `--retry-failed`. If a worker hit the reasoning cap, consider adding `--fallback-model boundless/moonshotai/kimi-k3.1-pro` to retry all failures on Kimi.

For a design packet, use `research-and-product-design` to turn the evidence into options. Render the decision with `page`. Have `copy-editor` polish the wording and `cold-reader` apply `cold-read` to the final page with fresh context. Return the recommendation, its strongest objection, what would change it and the local page path. Keep pages local unless the person explicitly asks to publish or upload them.
