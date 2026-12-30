---
name: retro
description: Turn a repeated mistake into something that can't happen again. Use when the person asks for a retro or the same mistake has happened twice.
---

# Retro

Look at what happened: the PRs, the findings, what the person had to correct. Pick the one to three things that cost the most. Ignore one-offs.

For each, propose the highest fix on this list that works:

1. Change the design so the mistake isn't possible
2. A type, lint rule or CI check
3. A test
4. Delete or correct an instruction that caused it
5. One new sentence of instruction, only when nothing above works

Instructions should get shorter over time. When you add a sentence, look for one to remove: if taking it out wouldn't change what an agent does, it goes.

Give the person the proposals with what each would have prevented. Change nothing until they say yes.
