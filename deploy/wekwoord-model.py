#!/usr/bin/env python3
"""Makes public/robot/wekwoord/model.tar.gz: the speech model with which the robot page hears "hey Jefke" on the phone itself.
Without this file everything works, but only a tap wakes him. Usage: python3 deploy/wekwoord-model.py
Model: vosk-model-small-nl-0.22 (alphacephei.com), Apache License 2.0. Changed: the language model is replaced by an empty one
with only the words from wake-worker.js, because the page brings its own short word list (saves 22 MB)."""
import io, json, os, re, struct, tarfile, urllib.request, zipfile
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'robot', 'wekwoord')
URL, NAME = 'https://alphacephei.com/vosk/models/vosk-model-small-nl-0.22.zip', 'vosk-model-small-nl-0.22/'
MAGIC = struct.pack('<i', 2125658996)   # start of the word table in an OpenFst file

def table(d):
    p = d.find(MAGIC) + 4
    p += 4 + struct.unpack_from('<i', d, p)[0]
    count, words = struct.unpack_from('<q', d, p + 8)[0], {}; p += 16
    for _ in range(count):
        n = struct.unpack_from('<i', d, p)[0]; w = d[p + 4:p + 4 + n].decode('utf8', 'replace'); p += 4 + n
        words[w] = struct.unpack_from('<q', d, p)[0]; p += 8
    return words

def small(d):
    js = open(os.path.join(HERE, 'wake-worker.js'), encoding='utf8').read()
    want = {w for t in re.findall(r"'([^']*)'", re.search(r'GRAMMAR = \[(.*?)\];', js)[1]) for w in t.split()} | {'<eps>', '#0', '<s>', '</s>'}
    have = table(d); keep = sorted((w for w in want if w in have), key=have.get)
    print('not in the model:', sorted(want - set(keep)))
    s = lambda b: struct.pack('<i', len(b)) + b
    words = MAGIC + s(b'words') + struct.pack('<qq', have[keep[-1]] + 1, len(keep)) + b''.join(s(w.encode()) + struct.pack('<q', have[w]) for w in keep)
    return struct.pack('<i', 2125659606) + s(b'vector') + s(b'standard') + struct.pack('<iiQqqq', 2, 2, 3, 0, 1, 0) + words + struct.pack('<fq', 0, 0)

z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(URL).read()))
out = os.path.join(HERE, 'model.tar.gz')
with tarfile.open(out + '.new', 'w:gz') as t:
    for n in sorted(z.namelist()):
        i = tarfile.TarInfo('model/' + n[len(NAME):].rstrip('/'))
        if n.endswith('/'): i.type, i.mode = tarfile.DIRTYPE, 0o755; t.addfile(i); continue
        if n.endswith('README'): continue
        b = z.read(n)
        if n.endswith('Gr.fst'): b = small(b)
        i.size = len(b); t.addfile(i, io.BytesIO(b))
os.replace(out + '.new', out); print(out, os.path.getsize(out))
