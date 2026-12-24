# -*- coding: utf-8 -*-
"""
中国城市地铁与超级桥梁 · 三维立体视图 —— HTML/资源结构体检
https://github.com/DeXuan/metro3d

MIT License - Copyright (c) 2026 DeXuan

检查项：重复 id / JS 孤儿引用 / 未定义 CSS 变量 / 必需 meta / PWA 资源 /
版本徽章与 CHANGELOG 同步 / 无障碍（按钮标签、reduced-motion）。
有问题以非零码退出（CI 用）。
"""
import io, os, re, sys, collections

# Windows 控制台默认 GBK，无法编码 ✓ 等符号 → 替换而非崩溃（检查逻辑不变）
try:
    sys.stdout.reconfigure(errors='replace')
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HTML = os.path.join(ROOT, 'index.html')
issues = []

h = io.open(HTML, encoding='utf-8').read()
a = re.findall(r'<script type="module">(.*?)</script>', h, re.S)[1]

# ---- 1. 重复 id ----
ids = re.findall(r'id="([^"]+)"', h)
dup = [k for k, v in collections.Counter(ids).items() if v > 1]
if dup: issues.append(f'重复 id: {dup}')

# ---- 2. JS 孤儿引用 ----
refs = set(re.findall(r"\$\('([\w-]+)'\)", a)) | set(re.findall(r'getElementById\([\'"]([\w-]+)[\'"]\)', a))
dynamic = {'tomb-card','tc-name','tc-era','tc-chips','tc-intro','tc-close','tomb-canvas','perf-toast',
           'train-card','tcn-line','tcn-name','tcn-dir','tcn-seg','tcn-pos','tcn-fill','tcn-close','ota-banner','ota-ver','ota-sub','ota-go','ota-x'}
orph = sorted(r for r in refs if r not in set(ids) and r not in dynamic)
if orph: issues.append(f'JS 孤儿引用: {orph}')

# ---- 3. CSS 变量 ----
defined = set(re.findall(r'--([\w-]+)\s*:', h))
used = set(re.findall(r'var\(--([\w-]+)[,)]', h))
miss = sorted(u for u in used if u not in defined)
if miss: issues.append(f'未定义 CSS 变量: {miss}')

# ---- 4. 必需 meta ----
for key, pat in {
    'og:title': r'property="og:title"', 'og:image(绝对)': r'property="og:image"\s+content="https?://',
    'og:url': r'property="og:url"', 'twitter:card': r'name="twitter:card"',
    'theme-color': r'name="theme-color"', 'manifest': r'rel="manifest"', 'favicon': r'rel="icon"',
    'html lang': r'<html[^>]+lang=',
}.items():
    if not re.search(pat, h): issues.append(f'缺 meta: {key}')

# ---- 4b. 品牌/SEO 与「门户补丁层」污染 ----
for key, pat in {
    'og:site_name': r'property="og:site_name"', 'canonical': r'rel="canonical"',
    'JSON-LD': r'type="application/ld\+json"', 'color-scheme': r'name="color-scheme"',
}.items():
    if not re.search(pat, h): issues.append(f'缺 meta: {key}')
inj = [k for k in ['v2themelayer', 'v2darkfix', 'v2wcag', 'v2newtab',
                   'patch_subpages_theme', '/*v2theme*/'] if k in h]
if inj: issues.append(f'检测到门户注入补丁残留: {inj}')
tc = len(re.findall(r'name="theme-color"', h))
if tc > 1: issues.append(f'theme-color 重复 {tc} 处')

# ---- 5. PWA 资源 ----
for f in ['manifest.json', 'sw.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png']:
    if not os.path.exists(os.path.join(ROOT, f)): issues.append(f'缺 PWA 资源: {f}')
mf = io.open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8').read()
if 'maskable' not in mf: issues.append('manifest 缺 maskable 图标')

# ---- 6. 版本徽章 vs CHANGELOG ----
cl = io.open(os.path.join(ROOT, 'CHANGELOG.md'), encoding='utf-8').read()
mv = re.search(r'^## \[(\d+\.\d+\.\d+)\]', cl, re.M)
mb = re.search(r'id="app-ver"[^>]*>([^<]+)<', h)
if mv and mb and mb.group(1) != 'v' + mv.group(1):
    issues.append(f"版本徽章 {mb.group(1)} ≠ CHANGELOG v{mv.group(1)}（运行 python data/build.py 同步）")

# ---- 6b. OTA 发布清单一致性 ----
import json, hashlib
for f in ['version.json', 'ota-manifest.js']:
    if not os.path.exists(os.path.join(ROOT, f)):
        issues.append(f'缺 OTA 清单: {f}（运行 python data/build.py）')
if os.path.exists(os.path.join(ROOT, 'version.json')):
    try:
        vj = json.load(io.open(os.path.join(ROOT, 'version.json'), encoding='utf-8'))
        if mv and vj.get('version') != 'v' + mv.group(1):
            issues.append(f"version.json 版本 {vj.get('version')} ≠ CHANGELOG v{mv.group(1)}")
        real = hashlib.md5(h.encode('utf-8')).hexdigest()
        if vj.get('hash') != real:
            issues.append('version.json hash 与 index.html 不一致（清单过期，运行 python data/build.py）')
    except Exception as e:
        issues.append('version.json 解析失败: %s' % e)

# ---- 7. 无障碍 ----
if 'prefers-reduced-motion' not in h: issues.append('未支持 prefers-reduced-motion')
icon_only = []
for m in re.finditer(r'<button([^>]*)>([^<]*)</button>', h):
    attrs, text = m.group(1), m.group(2).strip()
    sym_only = bool(text) and not re.search(r'[0-9A-Za-z一-鿿]', text)
    if len(text) <= 2 and sym_only and 'title=' not in attrs and 'aria-label=' not in attrs:
        icon_only.append(text)
if icon_only: issues.append(f'图标按钮缺 aria-label: {icon_only}')

print(f'[check_html] index.html {os.path.getsize(HTML)//1024} KB · 检查项 9 类')
if issues:
    print('发现问题 %d 处：' % len(issues))
    for i in issues: print('  -', i)
    sys.exit(1)
print('未发现问题 ✓')