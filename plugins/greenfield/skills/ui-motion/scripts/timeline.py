#!/usr/bin/env python3
"""timeline.py: when did each part of the screen change, in ms.

Reads any clip (resampled to 60 fps), splits the frame into named regions and prints,
for each region, the spans in which it was changing ("moving") and the frames
where it jumped. Use it to measure input latency (touch dot appears -> target
responds), how long a transition really runs, and whether a change was a cut
(one frame) or motion (many frames).

  timeline.py clip.mp4 --region "row=30,790,640,930" --region "right=680,300,1760,1700"
  (x0,y0,x1,y1 in device px)  [--ffmpeg path] [--scale 0.25] [--thresh 1.5]
Device size: --size, else $SIZE, else <clip>.size (capture.sh writes it), else the clip's own size.
"""
import argparse, os, re, subprocess, sys
import numpy as np

a = argparse.ArgumentParser()
a.add_argument('clip')
a.add_argument('--region', action='append', default=[])
a.add_argument('--ffmpeg', default='ffmpeg')
a.add_argument('--size', default=os.environ.get('SIZE'), help='screen size the --region boxes are in, WxH; default: <clip>.size, else the clip\'s own size')
a.add_argument('--scale', type=float, default=0.25)
a.add_argument('--thresh', type=float, default=1.2, help='mean abs diff (0-255) that counts as change')
o = a.parse_args()

if not o.size and os.path.exists(o.clip + '.size'):
    o.size = open(o.clip + '.size').read().strip()
if o.size:
    W, H = map(int, o.size.split('x'))
else:
    W, H = map(int, re.search(r'Video:.*?, (\d{2,5})x(\d{2,5})', subprocess.run([o.ffmpeg, '-i', o.clip], capture_output=True, text=True).stderr).groups())
w, h = int(W * o.scale) // 2 * 2, int(H * o.scale) // 2 * 2
raw = subprocess.run([o.ffmpeg, '-v', 'error', '-i', o.clip, '-vf', f'fps=60,scale={w}:{h}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
                     capture_output=True, check=True).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, h, w).astype(np.int16)
n = len(frames)
ms = lambda i: round(i * 1000 / 60)

regions = {'screen': (0, 0, W, H)}
for r in o.region:
    name, box = r.split('=')
    regions[name] = tuple(int(v) for v in box.split(','))

print(f'{n} frames, {ms(n)} ms')
for name, (x0, y0, x1, y1) in regions.items():
    sx0, sy0, sx1, sy1 = [int(v * o.scale) for v in (x0, y0, x1, y1)]
    crop = frames[:, sy0:sy1, sx0:sx1]
    d = np.abs(np.diff(crop, axis=0)).mean(axis=(1, 2))
    moving = d > o.thresh
    spans, i = [], 0
    while i < len(moving):
        if moving[i]:
            j = i
            while j + 1 < len(moving) and (moving[j + 1] or (j + 2 < len(moving) and moving[j + 2])):
                j += 1
            spans.append((i + 1, j + 1, float(d[i:j + 1].max())))
            i = j + 1
        else:
            i += 1
    desc = ', '.join(f'{ms(s)}–{ms(e)}ms ({e - s + 1}f, peak {p:.0f})' for s, e, p in spans) or 'no change'
    print(f'{name:>10}: {desc}')
