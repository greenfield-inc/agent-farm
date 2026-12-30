---
name: write-up
description: Write a GitHub issue or PR description that someone understands in a minute. Use when opening or updating either one.
---

# Write-up

The reader hasn't followed the work. Start with the result, keep it under 40 lines, and link anything longer.

**Title:** what will be different, in plain words.

**One picture, when it explains faster than a sentence:**
- A screen changed: before and after screenshots, side by side. For an issue, the approved mock-up.
- A flow, a state or how data moves: a Mermaid diagram, which GitHub draws itself. At most eight boxes with plain labels, marking what's new.
- Anything else: no picture.

**Issue:** the problem and who has it; what should be true afterwards; the picture; for a feature, a short "What happens when" table of the cases; how we'll know it's done; what's out of scope. Give a bug its exact steps, what happened and what should have. Don't prescribe the code.

**PR:** why; what changed; the picture; proof that it works; what it could break and how to undo it; what wasn't checked. Keep it true when the code changes.

Split an issue when its parts are useful alone. Keep secrets, customer names and customer data out of text and pictures. Then open the page on GitHub and look: diagram drawn, images loading, nothing cut off.
