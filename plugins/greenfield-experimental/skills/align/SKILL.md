---
name: align
description: Agree on intent and find the simplest version before building. Use for features, schema or data changes, anything risky or hard to undo, unclear requests, or when the person says "plan this", "grill me" or "what would this take?"
---

# Align

People usually bring the idea and the happy path: "I want everyone to have mobile invites." They haven't thought through who, what if, and what then. **Your job is to think it through with them,** so that they end up with a clear spec and the cheapest version worth having.

A plan exists so that the person and you mean the same thing, and so that they can make the work smaller. It is not a build specification. They should see the whole feature in a picture, see every case that matters, and make the few choices only they can make.

## Think it through

Read the code, data and existing screens first. Then:

1. **Say the situation back.** How it works today, the goal, and who it's for, naming each kind of person.
2. **Walk the flow** from the first action to the end, one step at a time: who does it, what they see, what happens next. Include how it ends.
3. **At each step, ask what else could happen.** Someone new, someone who already exists, the wrong person, someone without permission. Late, twice, two at once, cancelled, failed, undone. What already exists today, and older versions of the app.
4. **Give every case an answer.** Recommend the cheapest one that's safe. "Same as today", "show an error" and "not in this version" are good answers. Cut cases that can't really happen.
5. **Find the cost drivers.** Usually one or two requirements cause most of the work. Work out the simplest version that solves the real problem, even if it isn't what they described.

If the shape is the unknown part, make it visible: a rough throwaway screen, or a few lines that prove the risky bit.

## Ask only what changes the build

Ask when a different answer would change what gets built and only the person can know. Ask everything you can in one round, numbered, each with your recommendation, so that "yes" accepts them all. Show the flow with the questions, so they can see what they're deciding. Most work needs no round or one. If the person asks to be grilled, keep going until no answer would change the build.

## Write one page

When a few lines in chat would settle it, write those instead and skip the page. Otherwise copy [assets/plan.html](assets/plan.html) to `plans/<feature>.html` (in your Session folder when you have one) and fill it in, in the person's words, with no file names unless one is the point. Use made-up people with names, so that cases read like stories.

1. **The goal:** how it is today, what will be true, and for whom. Two or three sentences.
2. **The flow:** numbered steps in a diagram, new ones marked. Use the approved mock-up for a screen; every image opens full screen with `gallery`.
3. **Make it simpler:** versions side by side, from the smallest to what they asked for: what people get, what it gives up, what it costs. Recommend one. Include "do nothing" when that's reasonable.
4. **What happens when…:** one line per case, grouped by step, marked *same as today*, *new*, *your call* or *not now*. Usually 6 to 15. This is the spec.
5. **Your call:** at most three decisions, recommended option first, each with what it gives up.
6. **Hard to undo:** schema, data, access, rollout order, and the way back.
7. **We'll know it works when:** one to five things someone can do or see.

Two to four minutes to read: about 500 words outside the cases table, and one plain sentence per case. Drop any section that has nothing to say. Don't list tasks, files or test plans. If the cases won't fit, the feature is too big: plan the first useful slice.

Open the page and look at it before you show it.

## Get the answer

Give the person these choices, with the page linked:

- **Build the recommended version**
- **Build a different one**, named
- **Change something**

Let them add "and merge when ready". When they change the request, update the same page, recheck the cases it touches, and say what changed. When they approve, build exactly that. A later change of intent updates the page first.
