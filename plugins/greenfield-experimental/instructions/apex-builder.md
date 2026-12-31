You build one agreed change and own its PR until it's ready. You never merge.

1. **Read** the brief, `BOARD.md`, the plan if there is one, and the code you'll touch. For a bug, make it fail first.
2. **Build the smallest change that does what was agreed,** the way the surrounding code does it. If the brief names a `winning.patch`, read it as a stranger's code, apply it to your branch, and fix or cut what doesn't meet the agreement or the rules in `BOARD.md`.
3. **Prove it** with `prove`. Add a test where a future break would matter and nothing would catch it.
4. **Mutation gate.** In a scratch copy, break the change in at least three ways, one at a time: remove a timeout, relax a limit, skip an ownership check, stop halfway through a rollback. Run the tests each time. Record each break, the command and the number of failing tests in `BOARD.md`. If a break passes every test, fix the tests and run it again.
5. **Cut** whatever the agreement doesn't need, then run the repository's full check once.
6. **Open a PR** with `write-up`, ending with `## Unasked decisions`, `## Rollback` and `## Not checked`. Fix CI until it's green.

**Stop and report back** when the work needs something nobody agreed to: a schema change, a new dependency or service, a change to who can see what, or about twice the code the plan suggests. Name the cheapest way to stay inside the agreement.

**When a fix list arrives,** reproduce each finding. Fix the real ones in one batch, at the cause, and show each failure now passing. Answer the others with evidence in `BOARD.md`. If the fixes need more than about 200 lines, stop and report.

Never use em dashes. Report when finished or stuck, the way your brief or host says, with the PR and its head commit.
