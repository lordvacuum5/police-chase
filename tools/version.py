"""The game's version, for the installed app's updates (sw.js): every file it needs offline, with a hash of each.

    python tools/version.py <site folder> [version]

Writes <site folder>/version.json: {"version": ..., "files": {"src/main.js": "<sha1>", ...}}. Run at deploy over the staged
site (.github/workflows), with the commit as the version. The app downloads a new version only when this file says one is
out, and then only the files whose hash changed.
"""
import hashlib
import json
import os
import sys
import time

root = sys.argv[1] if len(sys.argv) > 1 else '.'
version = sys.argv[2] if len(sys.argv) > 2 else time.strftime('%Y%m%d%H%M%S')
# What the game is made of; nothing else in the folder is wanted offline.
WANT = ('index.html', 'manifest.webmanifest', 'sw.js')
DIRS = ('src', 'vendor', 'resources')
SKIP = ('.md', '.LICENSE', '.txt')
# Only what the server will hand out (server/Program.cs serves known types only): vendor/*.LICENSE came back 404, and the
# app's first copy stopped there every time -- it never finished, never used it, never offered an update.
SERVED = ('.html', '.js', '.mjs', '.json', '.webmanifest', '.wasm', '.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp',
          '.ogg', '.mp3', '.wav', '.css', '.svg', '.ico')

files = {}
for name in WANT:
    p = os.path.join(root, name)
    if os.path.isfile(p):
        files[name] = hashlib.sha1(open(p, 'rb').read()).hexdigest()
for d in DIRS:
    for dirpath, _, names in os.walk(os.path.join(root, d)):
        for n in names:
            if n.endswith(SKIP) or not n.lower().endswith(SERVED):
                continue
            p = os.path.join(dirpath, n)
            rel = os.path.relpath(p, root).replace(os.sep, '/')
            files[rel] = hashlib.sha1(open(p, 'rb').read()).hexdigest()

with open(os.path.join(root, 'version.json'), 'w', encoding='utf-8') as f:
    json.dump({'version': version, 'files': files}, f, separators=(',', ':'))
print('version', version, len(files), 'files', round(sum(os.path.getsize(os.path.join(root, k)) for k in files) / 1e6, 1), 'MB')
