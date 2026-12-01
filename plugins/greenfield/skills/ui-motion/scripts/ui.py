#!/usr/bin/env python3
"""ui.py: find on-screen elements by testID or text, so gesture scripts never hard-code
coordinates that move when the layout does.

  ui.py dump                      list every element with an id or text and its bounds
  ui.py find <testID|text>        print "x y" (centre) of the first match, exit 1 if absent
  ui.py bounds <testID|text>      print "x0 y0 x1 y1"

React Native exposes testID as the Android view's resource-id (without a package prefix).
Env: ADB, SERIAL or ANDROID_SERIAL (default: the only attached device)
"""
import os, re, subprocess, sys

ADB = os.environ['ADB']
SERIAL = os.environ.get('SERIAL') or os.environ.get('ANDROID_SERIAL') or next(
    l.split()[0] for l in subprocess.run([ADB, 'devices'], capture_output=True, text=True).stdout.splitlines()[1:] if l.endswith('device'))


def nodes():
    xml = subprocess.run([ADB, '-s', SERIAL, 'shell', 'uiautomator dump /data/local/tmp/ui.xml >/dev/null && cat /data/local/tmp/ui.xml'],
                         capture_output=True, text=True, encoding='utf-8', errors='replace').stdout
    for m in re.finditer(r'<node [^>]*>', xml):
        n = m.group(0)
        get = lambda k: (re.search(rf'{k}="([^"]*)"', n) or [None, ''])[1]
        b = list(map(int, re.findall(r'\d+', get('bounds'))))
        if len(b) == 4:
            yield get('resource-id'), get('text'), get('content-desc'), b


def match(key):
    for rid, text, desc, b in nodes():
        if key in (rid, rid.split('/')[-1], text, desc):
            return b
    return None


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'dump':
        for rid, text, desc, b in nodes():
            if rid or text or desc:
                print(rid.split('/')[-1] or '-', repr(text or desc)[:50], b)
    else:
        b = match(sys.argv[2])
        if not b:
            sys.exit(1)
        print(*(b if cmd == 'bounds' else [(b[0] + b[2]) // 2, (b[1] + b[3]) // 2]))
