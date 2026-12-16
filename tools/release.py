#!/usr/bin/env python3
"""Yeni sürüm çıkar: python3 tools/release.py 1.2.0 "yenilik 1" "yenilik 2" ...
index.html (APP_VERSION), sw.js (VER) ve version.json dosyalarını birlikte günceller."""
import json, re, sys, datetime, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) < 3: sys.exit(__doc__)
ver, notes = sys.argv[1], sys.argv[2:]
assert re.fullmatch(r'\d+\.\d+\.\d+', ver), 'sürüm 1.2.3 biçiminde olmalı'
def sub(path, pat, rep):
    s = (root/path).read_text(encoding='utf-8'); n, c = re.subn(pat, rep, s, count=1); assert c == 1, path
    (root/path).write_text(n, encoding='utf-8')
sub('index.html', r"const APP_VERSION = '[^']+';", f"const APP_VERSION = '{ver}';")
sub('sw.js', r"const VER = '[^']+';", f"const VER = '{ver}';")
(root/'version.json').write_text(json.dumps({'version': ver, 'date': datetime.date.today().isoformat(), 'notes': notes}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('Sürüm', ver, 'hazır. Şimdi: git add -A && git commit && git push')
