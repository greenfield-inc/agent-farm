---
name: prove
description: Show that a change works by running the real thing. Use before calling a change finished, or when checking someone else's.
---

# Prove

Run the thing the way its user or caller would, and look at the result. Types, lint and unit tests passing is not proof that it works.

1. **Find the way in.** Use the repository's own run or verify instructions if it has them. If working out how to run it took real effort, write the steps down where the repository keeps them, as part of the change.
2. **Do what was agreed.** Each "we'll know it works when" item, or the fixed bug's original steps. UI: open the real screen, take a screenshot and look at it. If there's an approved design, put the two side by side at the same size and fix or report every difference. Screenshots you put on a page open full screen with `gallery`. API or job: call it and read the stored result. Performance: measure before and after.
3. **Do the likely break.** One or two: wrong person, empty or old data, failure halfway.
4. **Keep the evidence short:** the command or steps, what you saw, the commit.

Match effort to the change. A wording change needs a look; a permission change needs the forbidden person to be refused.

Use test data, accounts and environments. Never send to real people or write to production to prove something. Close what you opened.

If you can't run it, say so and what would be needed. "Not checked" is a fine answer; a guess reported as a pass is not.
