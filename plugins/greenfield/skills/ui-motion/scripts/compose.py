#!/usr/bin/env python3
"""compose.py <before.mp4> <after.mp4> <out-stem> [--title T] [--pre 0.6]
Builds the side-by-side comparison for one moment:
  <stem>.mp4        before | after, real time, aligned on the first thing that changes
  <stem>-slow.mp4   the same at 0.25x (each real frame held 4x: honest about frame rate)
  <stem>.gif        real time, small, for pasting into a PR or chat
A running clock counts ms from the first change, so latency reads straight off the video.
Any frame rate and aspect: clips are resampled to 60 fps and sized from the before clip.
"""
import argparse, os, re, subprocess
import numpy as np

a = argparse.ArgumentParser()
a.add_argument('before'); a.add_argument('after'); a.add_argument('stem')
a.add_argument('--title', default='')
a.add_argument('--pre', type=float, default=0.6, help='seconds kept before the first change')
a.add_argument('--ffmpeg', default=os.environ.get('FFMPEG', 'ffmpeg'))
# Fonts: ANIM_FONT, ANIM_FONT_BOLD, ANIM_FONT_MONO, or these flags; DejaVu by default.
a.add_argument('--font', default=os.environ.get('ANIM_FONT', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
a.add_argument('--bold', default=os.environ.get('ANIM_FONT_BOLD', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'))
a.add_argument('--mono', default=os.environ.get('ANIM_FONT_MONO', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'))
o = a.parse_args()
FF = o.ffmpeg


def first_change(path):
    raw = subprocess.run([FF, '-v', 'error', '-i', path, '-vf', 'fps=60,scale=110:138', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
                         capture_output=True, check=True).stdout
    f = np.frombuffer(raw, np.uint8).reshape(-1, 138, 110).astype(np.int16)
    d = np.abs(np.diff(f, axis=0)).mean(axis=(1, 2))
    idx = np.argmax(d > 0.6)
    return (idx + 1) / 60 if d.max() > 0.6 else 0.0


def video_size(path):
    """The clip's own width and height, read from ffmpeg's stream line."""
    out = subprocess.run([FF, '-i', path], capture_output=True, text=True).stderr
    w, h = re.search(r'Video:.*?, (\d{2,5})x(\d{2,5})', out).groups()
    return int(w), int(h)


def duration(path):
    out = subprocess.run([FF, '-i', path], capture_output=True, text=True).stderr
    h, m, s = out.split('Duration: ')[1].split(',')[0].split(':')
    return int(h) * 3600 + int(m) * 60 + float(s)


sb, sa = (max(0, first_change(p) - o.pre) for p in (o.before, o.after))
length = min(duration(o.before) - sb, duration(o.after) - sa)
esc = lambda s: s.replace(':', r'\:').replace("'", r"\'")
fnt = lambda p: p.replace(':', r'\:')
vw, vh = video_size(o.before)
W, PAD, HEAD = 540, 28, 96
H = round(W * vh / vw / 2) * 2


def side(label, sub, color):
    return (f"scale={W}:{H},pad={W}:{H + HEAD}:0:{HEAD}:color=0x0d1117,"
            f"drawtext=fontfile='{fnt(o.bold)}':text='{esc(label)}':x=0:y=18:fontsize=26:fontcolor={color},"
            f"drawtext=fontfile='{fnt(o.font)}':text='{esc(sub)}':x=0:y=56:fontsize=18:fontcolor=0x8b949e")


clock = (f"drawtext=fontfile='{fnt(o.mono)}':text='%{{eif\\:max(0\\,(t-{o.pre})*1000)\\:d}} ms':"
         f"x=w-tw-{PAD}:y=24:fontsize=24:fontcolor=0xe6edf3")
title = f"drawtext=fontfile='{fnt(o.bold)}':text='{esc(o.title)}':x={PAD}:y=24:fontsize=24:fontcolor=0xe6edf3"
graph = (f"[0:v]fps=60,trim=start={sb}:duration={length},setpts=PTS-STARTPTS,{side('Before', 'origin/main today', '0xf85149')}[b];"
         f"[1:v]fps=60,trim=start={sa}:duration={length},setpts=PTS-STARTPTS,{side('After', 'motion prototype', '0x3fb950')}[a];"
         f"[b]pad={W + PAD}:ih:0:0:color=0x0d1117[b2];[b2][a]hstack,pad=iw+{PAD * 2}:ih+80:{PAD}:64:color=0x0d1117,{title},{clock},format=yuv420p[v]")
base = [FF, '-v', 'error', '-y', '-i', o.before, '-i', o.after, '-filter_complex', graph, '-map', '[v]']
subprocess.run(base + ['-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-r', '60', f'{o.stem}.mp4'], check=True)
subprocess.run([FF, '-v', 'error', '-y', '-i', f'{o.stem}.mp4', '-vf', 'setpts=4*PTS', '-r', '60',
                '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', f'{o.stem}-slow.mp4'], check=True)
subprocess.run([FF, '-v', 'error', '-y', '-i', f'{o.stem}.mp4', '-vf',
                'fps=20,scale=640:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=96[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4',
                f'{o.stem}.gif'], check=True)
print(f'{o.stem}: before@{sb:.2f}s after@{sa:.2f}s, {length:.2f}s')
