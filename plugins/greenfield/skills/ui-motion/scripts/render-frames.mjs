#!/usr/bin/env node
// render-frames.mjs <page-url> <out.mp4> [--speed 0.25] [--fps 60] [--hold 1.0]
// Records a page that exposes window.render(t) and window.DURATION, frame by frame:
// for each output frame it calls render(t) and screenshots, so the clip never drops a
// frame and slow motion is rendered at full frame density, not stretched.
// Env: PLAYWRIGHT_CORE (module path), CHROME (headless shell binary), FFMPEG
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE);
const [url, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? Number(rest[i + 1]) : d; };
const speed = opt('speed', 1), fps = opt('fps', 60), hold = opt('hold', 1.0);

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--force-color-profile=srgb', '--font-render-hinting=none'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await page.goto(url + (url.includes('?') ? '&' : '?') + 'static=1');
await page.evaluate(() => document.fonts.ready);
const duration = await page.evaluate(() => window.DURATION);
const frames = Math.round(((duration + hold) / speed) * fps);

const ff = spawn(process.env.FFMPEG, ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
  '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', out], { stdio: ['pipe', 'inherit', 'inherit'] });
for (let i = 0; i < frames; i++) {
  const t = Math.min(duration + hold, (i / fps) * speed);
  await page.evaluate((tt) => window.render(tt), t);
  ff.stdin.write(await page.screenshot({ type: 'jpeg', quality: 92 }));
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
await browser.close();
console.log(out, frames, 'frames');
