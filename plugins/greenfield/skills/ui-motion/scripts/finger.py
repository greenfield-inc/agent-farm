#!/usr/bin/env python3
"""finger.py: drive a real Android touch screen with human-shaped gestures.

`adb input swipe` moves at constant speed and lifts with no fling, so it cannot
show momentum, flicks, interruption or holds. This streams raw multitouch
(protocol B) events into the emulator's touch device over one persistent adb
pipe, timed on the host at ~120 Hz, so the app sees a real finger: velocity,
acceleration, pauses and releases mid-motion.

Needs `adb root` and evpipe.c (beside this file) built with the NDK and pushed to
/data/local/tmp/evpipe: it writes whole events, where a raw `cat` can split one and the
kernel rejects the write. See ../references/capture.md.

Script format (JSON list), coordinates in device pixels, times in ms:
  {"wait": 400}
  {"down": [x, y]}                          finger touches
  {"move": [x, y], "ms": 300, "ease": "out"} glide to a point (linear|in|out|inout)
  {"flick": [dx, dy], "ms": 120}            fast throw ending at full speed (release follows)
  {"hold": 250}                             finger stays still, pressed
  {"up": true}
  {"tap": [x, y]}                           down, 70 ms, up
  {"run": ["adb", "shell", "wm", "size", "840x2208"]}   a host command mid-script
"""
import json, math, os, re, struct, subprocess, sys, time

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
SYN_REPORT, BTN_TOUCH = 0, 330
ABS_MT_SLOT, ABS_MT_POSITION_X, ABS_MT_POSITION_Y, ABS_MT_TRACKING_ID = 0x2F, 0x35, 0x36, 0x39
ABS_MT_TOUCH_MAJOR, ABS_MT_PRESSURE, ABS_MT_TOOL_TYPE = 0x30, 0x3A, 0x37
BTN_TOOL_RUBBER, BTN_STYLUS = 0x141, 0x14B
HZ = 120
# A slot of its own: a windowed emulator feeds the same touch device from its window, and a contact
# it leaves on slot 0 makes Android drop ours.
SLOT = 7


def ev(t, c, v):
    return struct.pack('<qqHHi', 0, 0, t, c, v)


class Finger:
    def __init__(self, adb, serial, device, width, height, axis_max=32767):
        self.w, self.h, self.max = width, height, axis_max
        self.cmd = [adb, '-s', serial, 'shell', '-T', f'/data/local/tmp/evpipe {device}']
        # A live pipe and a warm standby. adb over WSL interop occasionally drops a shell's
        # stdin mid-gesture; the standby takes the next frame with no visible stall.
        self.p = self._open()
        self.spare = self._open()
        self.x = self.y = 0.0
        self.down_ = False
        self.track = 100

    def _open(self):
        p = subprocess.Popen(self.cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
        # Wait for evpipe's "ready": until the adb shell is up, writes queue and arrive in one burst,
        # which would replay a whole gesture in a few milliseconds.
        line = p.stdout.readline()
        if b'ready' not in line:
            raise RuntimeError(f'evpipe did not start: {line!r}')
        return p

    def _send(self, *events):
        data = b''.join(events) + ev(EV_SYN, SYN_REPORT, 0)
        for _ in range(3):
            try:
                self.p.stdin.write(data)
                return
            except (BrokenPipeError, OSError):
                self.p, self.spare = self.spare, self._open()
        raise RuntimeError('touch pipe kept failing')

    def _pos(self, x, y):
        self.x, self.y = x, y
        return (ev(EV_ABS, ABS_MT_POSITION_X, round(x / self.w * self.max)),
                ev(EV_ABS, ABS_MT_POSITION_Y, round(y / self.h * self.max)))

    def down(self, x, y):
        self.track += 1
        # Pressure and contact size matter: a device that reports a pressure axis
        # treats a zero-pressure contact as a hovering finger, never a press.
        # Say it is a finger, and lift any stylus or eraser button the emulator's own window left down:
        # with one held, Android treats the contact as a pen and apps ignore it, though the dot still draws.
        self._send(ev(EV_KEY, BTN_TOOL_RUBBER, 0), ev(EV_KEY, BTN_STYLUS, 0),
                   ev(EV_ABS, ABS_MT_SLOT, SLOT), ev(EV_ABS, ABS_MT_TRACKING_ID, self.track),
                   ev(EV_ABS, ABS_MT_TOOL_TYPE, 0),
                   ev(EV_ABS, ABS_MT_TOUCH_MAJOR, 8), ev(EV_ABS, ABS_MT_PRESSURE, 512),
                   *self._pos(x, y), ev(EV_KEY, BTN_TOUCH, 1))
        self.down_ = True

    def up(self):
        self._send(ev(EV_ABS, ABS_MT_SLOT, SLOT), ev(EV_ABS, ABS_MT_PRESSURE, 0),
                   ev(EV_ABS, ABS_MT_TRACKING_ID, -1), ev(EV_KEY, BTN_TOUCH, 0))
        self.down_ = False

    def glide(self, x1, y1, ms, ease='linear'):
        x0, y0 = self.x, self.y
        f = {'linear': lambda t: t,
             'in': lambda t: t * t * t,
             'out': lambda t: 1 - (1 - t) ** 3,
             'inout': lambda t: 3 * t * t - 2 * t * t * t}[ease]
        n = max(1, round(ms / 1000 * HZ))
        start = time.perf_counter()
        for i in range(1, n + 1):
            k = f(i / n)
            self._send(*self._pos(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k))
            sleep_until(start + i / HZ)

    def close(self):
        for p in (self.p, self.spare):
            try:
                p.stdin.close()
                p.wait(timeout=10)
            except Exception:
                p.kill()


def sleep_until(t):
    while True:
        d = t - time.perf_counter()
        if d <= 0:
            return
        time.sleep(min(d, 0.002) if d < 0.004 else d - 0.002)


def run(script, f):
    for step in script:
        if 'wait' in step:
            time.sleep(step['wait'] / 1000)
        elif 'hold' in step:
            time.sleep(step['hold'] / 1000)
        elif 'down' in step:
            f.down(*step['down'])
        elif 'move' in step:
            f.glide(*step['move'], step.get('ms', 250), step.get('ease', 'inout'))
        elif 'flick' in step:
            dx, dy = step['flick']
            f.glide(f.x + dx, f.y + dy, step.get('ms', 110), 'in')
        elif 'up' in step:
            f.up()
        elif 'tap' in step:
            f.down(*step['tap']); time.sleep(0.07); f.up()
        elif 'run' in step:
            # A host command mid-script, e.g. ["adb", "emu", "fold"].
            subprocess.run(step['run'], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def default_serial(adb):
    """SERIAL or ANDROID_SERIAL, else the only attached device."""
    env = os.environ.get('SERIAL') or os.environ.get('ANDROID_SERIAL')
    if env:
        return env
    rows = [l.split()[0] for l in subprocess.run([adb, 'devices'], capture_output=True, text=True).stdout.splitlines()[1:] if l.endswith('device')]
    if len(rows) != 1:
        sys.exit(f'finger.py: {len(rows)} devices attached; pass --serial')
    return rows[0]


def screen_size(adb, serial):
    """The size apps lay out for: an override (wm size WxH, a simulated fold) wins over the panel."""
    out = subprocess.run([adb, '-s', serial, 'shell', 'wm', 'size'], capture_output=True, text=True).stdout
    sizes = dict(re.findall(r'(\w+) size: (\d+x\d+)', out))
    return sizes.get('Override') or sizes['Physical']


def touch_device(adb, serial):
    """The input device that reports multitouch positions."""
    out = subprocess.run([adb, '-s', serial, 'shell', 'getevent', '-pl'], capture_output=True, text=True).stdout
    for block in out.split('add device')[1:]:
        if 'ABS_MT_POSITION_X' in block:
            return re.search(r'(/dev/input/event\d+)', block).group(1)
    sys.exit('finger.py: no multitouch device found; pass --device')


if __name__ == '__main__':
    import argparse
    a = argparse.ArgumentParser()
    a.add_argument('script')
    a.add_argument('--adb', required=True)
    a.add_argument('--serial', help='default: SERIAL, ANDROID_SERIAL, or the only attached device')
    a.add_argument('--device', help='default: the device that reports multitouch')
    a.add_argument('--size', help='screen size in px, WxH; default: from wm size')
    o = a.parse_args()
    serial = o.serial or default_serial(o.adb)
    w, h = map(int, (o.size or screen_size(o.adb, serial)).split('x'))
    f = Finger(o.adb, serial, o.device or touch_device(o.adb, serial), w, h)
    try:
        run(json.load(open(o.script)), f)
    finally:
        if f.down_:
            f.up()
        f.close()
