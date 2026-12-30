---
name: understand
description: Confirm that the person and a finished PR still agree, with a short page of ideas and questions they answer in their own words. Use before merging bigger or riskier work, or when the person asks to understand a PR.
---

# Understand

The plan agreed the intent. This confirms that what got built matches it, that it's still simple, and that the person knows what they're merging. It often turns up something to change, and that's a success. It should take them five to ten minutes.

## Make the page

Read the plan and the real diff, and trust the code over the description. **Bring the person choices, not bugs:** when the code breaks the plan or adds something nobody asked for, send it back to the builder first and make the page from the fixed PR. Then copy [assets/understand.html](assets/understand.html) next to the plan and fill in both tabs.

**Ideas**, 600 words at most:
- **In short:** what's true now that wasn't before.
- **Agreed and built:** each thing the plan promised, beside what the code does. Show every difference, including extras nobody asked for.
- **Picture:** how it works now, with the new parts marked.
- **The big ideas:** the three to five concepts that explain everything else. For each, what it is and why it matters.
- **Data changes:** each new or changed table and field, why it's needed, and what happens to existing records.
- **What could go wrong,** and how to undo it.

**Questions**, four to seven, each with its answer folded away. Ask what someone would need to know to own this: what happens to existing data, who can see it, what happens when it fails, why this way and not the simpler one. Include any place where the build made a choice the plan didn't. Include any case the plan left out that someone will meet in practice. No trivia, no code recall.

Leave out sections with nothing to say. Any screenshot or mock-up on it opens full screen with `gallery`. Open the page and look at it first.

## Let them talk

Open it for them and ask them to read the ideas, then answer all the questions in one go, in their own words, by voice if they like. They can open an answer whenever they want. Don't ask the questions one at a time.

## Read what they said

Voice transcripts are messy: read for meaning, not wording. Sort each answer:

- **Aligned.** Say nothing more about it.
- **Missed something that matters.** Explain it in two or three sentences. If several connect, the page explained it badly, so fix the page.
- **Expected something different from what was built.** This is the valuable one. Don't talk them out of it. Say what the code does, what they expected, and what changing it costs, and let them choose.
- **Wants it simpler.** Treat it the same way.

Reply with the verdict first: ready to merge, worth one more round, or the PR should change. Another round covers only what's still open, usually as one or two questions in chat. Skipped questions are fine unless one hides a real risk; then say which.

When the PR should change, update the plan first, send the builder that one change, and afterwards show only what's different. Never hold a merge over a missed answer: it's their call.
