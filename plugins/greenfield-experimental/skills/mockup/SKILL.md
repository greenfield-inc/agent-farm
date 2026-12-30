---
name: mockup
description: Show what a screen will look like, exact to the real product, before it's planned or built. Use for a new screen, a changed layout or flow, or "mock this up" and "what would this look like?"
---

# Mock-up

The person should be able to mistake the mock-up for the finished app. That's how they catch what they don't want while it's still cheap to change.

## Match the product first

1. Run the app and capture the real screens the change touches, at the size people use them. If you can't reach one, rebuild it from code and say so.
2. Rebuild the screen as a standalone HTML page from the product's own styles, components, icons and fonts. Import or copy them; don't approximate.
3. **Before designing anything,** compare your rebuild with the real screenshot at the same size, side by side or overlaid. Fix spacing, type, colour and icons until you can't tell them apart. Everything after this inherits the match.

For a brand-new product, agree on two or three reference screens instead.

## Design

- **Round one: three different ideas** for the screen that matters most, not three shades of one. Change only what's in scope. Use realistic made-up data, including a long name and a full list.
- Show them on one page from [assets/options.html](assets/options.html): the current screen, then each option, its idea in a line, what it costs to build, and your recommendation. Every image opens full screen, so they can flick between options: the template carries `gallery` for two images; add a slide for each one you add.
- **Round two: the one they picked,** refined, with only the states that change the design: empty, error, no access, phone. Skip states that look as you'd expect. Make it clickable if the question is how it feels.
- Stop as soon as they approve. Most work needs two rounds.

Look at every image at full size before you show it. Check for clipped text, wrong labels and anything you changed by accident. Open the page the way the person will.

## Approval

A favourite steers the next round; only "approved" is final. Save the final screens in `approved/` with a line on anything that's only illustration. They become the plan's "After" picture and what the finished screen is compared against.
