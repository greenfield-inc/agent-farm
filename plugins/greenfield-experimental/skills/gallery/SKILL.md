---
name: gallery
description: Make every image in a page open full screen, with Previous, Next and Close, working with scripts off. Use whenever a page you write for the person shows a screenshot, mock-up or other image.
---

# Gallery

People compare screens by flicking between them at full size. Every image in a page you write for the person opens full screen, one image or fifty.

Use [assets/gallery.html](assets/gallery.html), unchanged; don't build another viewer. It is the same file as Greenfield's `page` gallery.

1. Copy its style block into the page's `<style>` once.
2. Make each image a link to its own slide, numbered 1 to N in reading order across the whole page.
3. Put one slide per image just before `</body>`, with **Previous**, **Next** (image 1's Previous goes to N, N's Next to 1) and **Close** back to the image.
4. Add the optional script for the arrow keys and Esc. The page must work without it: some viewers block scripts.

Give each image a real caption or `alt`; it becomes the slide's caption. Before you show the page, turn JavaScript off, open the first image, click Next until it wraps, then Close.
