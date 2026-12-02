#!/usr/bin/env python3
"""compose_n.py <out-stem> --title T clip1:Label1:Sub1 clip2:Label2:Sub2 ...
Side-by-side of any number of options (design choices rather than before/after), each aligned on
its first change, with the same running clock, a 0.25x version and a GIF. See compose.py.
"""
import re, argparse, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

a = argparse.ArgumentParser()
a.add_argument('stem'); a.add_argument('clips', nargs='+')
a.add_argument('--title', default='')
a.add_argument('--pre', type=float, default=0.6)
a.add_argument('--width', type=int, default=420)
o = a.parse_args()
FF = os.environ.get('FFMPEG', 'ffmpeg')
import numpy as np


def first_change(path):
    raw = subprocess.run([FF, '-v', 'error', '-i', path, '-vf', 'fps=60,scale=110:138', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True, check=True).stdout
    f = np.frombuffer(raw, np.uint8).reshape(-1, 138, 110).astype(np.int16)
    d = np.abs(np.diff(f, axis=0)).mean(axis=(1, 2))
    return (np.argmax(d > 0.6) + 1) / 60 if d.max() > 0.6 else 0.0


def video_size(path):
    """The clip's own width and height, read from ffmpeg's stream line."""
    out = subprocess.run([FF, '-i', path], capture_output=True, text=True).stderr
    w, h = re.search(r'Video:.*?, (\d{2,5})x(\d{2,5})', out).groups()
    return int(w), int(h)


def duration(path):
    out = subprocess.run([FF, '-i', path], capture_output=True, text=True).stderr
    h, m, s = out.split('Duration: ')[1].split(',')[0].split(':')
    return int(h) * 3600 + int(m) * 60 + float(s)


items = [c.split(':', 2) for c in o.clips]
starts = [max(0, first_change(p) - o.pre) for p, _, _ in items]
length = min(duration(p) - s for (p, _, _), s in zip(items, starts))
esc = lambda s: s.replace(':', r'\:').replace("'", r"\'")
# Fonts as in compose.py: ANIM_FONT, ANIM_FONT_BOLD, ANIM_FONT_MONO, DejaVu by default.
font = os.environ.get('ANIM_FONT', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
bold = os.environ.get('ANIM_FONT_BOLD', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
mono = os.environ.get('ANIM_FONT_MONO', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf')
vw, vh = video_size(items[0][0])
W = o.width; H = round(W * vh / vw / 2) * 2; HEAD = 90; PAD = 24
colors = ['0xf85149', '0x58a6ff', '0x3fb950', '0xd29922']
parts, inputs = [], []
for i, ((path, label, sub), s) in enumerate(zip(items, starts)):
    inputs += ['-i', path]
    parts.append(f"[{i}:v]fps=60,trim=start={s}:duration={length},setpts=PTS-STARTPTS,scale={W}:{H},pad={W + (PAD if i < len(items) - 1 else 0)}:{H + HEAD}:0:{HEAD}:color=0x0d1117,"
                 f"drawtext=fontfile='{bold}':text='{esc(label)}':x=0:y=14:fontsize=24:fontcolor={colors[i % 4]},"
                 f"drawtext=fontfile='{font}':text='{esc(sub)}':x=0:y=52:fontsize=17:fontcolor=0x8b949e[v{i}]")
stack = ''.join(f'[v{i}]' for i in range(len(items))) + f'hstack=inputs={len(items)}'
graph = ';'.join(parts) + f';{stack},pad=iw+{PAD * 2}:ih+76:{PAD}:60:color=0x0d1117,' \
    f"drawtext=fontfile='{bold}':text='{esc(o.title)}':x={PAD}:y=20:fontsize=24:fontcolor=0xe6edf3," \
    f"drawtext=fontfile='{mono}':text='%{{eif\\:max(0\\,(t-{o.pre})*1000)\\:d}} ms':x=w-tw-{PAD}:y=20:fontsize=22:fontcolor=0xe6edf3,format=yuv420p[v]"
subprocess.run([FF, '-v', 'error', '-y', *inputs, '-filter_complex', graph, '-map', '[v]', '-c:v', 'libx264', '-crf', '17', '-r', '60', f'{o.stem}.mp4'], check=True)
subprocess.run([FF, '-v', 'error', '-y', '-i', f'{o.stem}.mp4', '-vf', 'setpts=4*PTS', '-r', '60', '-c:v', 'libx264', '-crf', '17', f'{o.stem}-slow.mp4'], check=True)
subprocess.run([FF, '-v', 'error', '-y', '-i', f'{o.stem}.mp4', '-vf', 'fps=20,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', f'{o.stem}.gif'], check=True)
print(o.stem, f'{length:.2f}s', [round(s, 2) for s in starts])
