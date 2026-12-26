# -*- coding: utf-8 -*-
"""
中国城市地铁与超级桥梁 · 三维立体视图 —— 数据质量自检
https://github.com/DeXuan/metro3d

MIT License - Copyright (c) 2026 DeXuan

检查项：线路重名 / 线内站名重复 / 坐标越界 / 深度与高度异常 / opened 年份。
有问题时以非零码退出（CI 用）。
"""
import io, json, os, sys

# Windows 控制台默认 GBK，无法编码 ✓ 等符号 → 替换而非崩溃（检查逻辑不变）
try:
    sys.stdout.reconfigure(errors='replace')
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
d = json.load(io.open(os.path.join(ROOT, 'data', 'metro_all.json'), encoding='utf-8'))

issues = []
for c in d['cities']:
    names = [l['name'] for l in c.get('lines', [])]
    if len(names) != len(set(names)):
        issues.append(f"{c['name']}: 线路重名")
    for l in c.get('lines', []):
        sn = [s['name'] for s in l['stations']]
        if len(sn) != len(set(sn)):
            issues.append(f"{c['name']}/{l['name']}: 线内站名重复")
        # v2.2.0：先做类型守卫再比较——历史上 '2019' 字符串会让本行 TypeError 崩溃，
        # 校验器自身崩溃比数据缺陷更糟（CI 会误报为脚本错误而非数据错误）
        _op = l.get('opened')
        if _op is not None and (not isinstance(_op, int) or isinstance(_op, bool)):
            issues.append(f"{c['name']}/{l['name']}: opened 必须是整数（实际 {type(_op).__name__} {_op!r}）")
        elif _op is not None and not (1900 <= _op <= 2030):
            issues.append(f"{c['name']}/{l['name']}: opened 年份异常 {_op}")
        for s in l['stations']:
            if not (73 < s['lng'] < 136 and 3 < s['lat'] < 54):
                issues.append(f"{c['name']}/{s['name']}: 坐标越界")
            if s['type'] == 'underground' and not (5 <= (s.get('depth') or 0) <= 45):
                # 例外：公开资料实测的深埋站（如京张高铁八达岭长城站 102 米——
                # 世界最深高铁站），需 depthSource 标注来源方可放行
                ds_ok = isinstance(s.get('depthSource'), str) and s.get('depthSource').strip()
                if not ds_ok:
                    issues.append(f"{c['name']}/{s['name']}: 深度异常 {s.get('depth')}（>45m 需 depthSource 标注公开资料来源）")
            if s['type'] == 'elevated' and not (3 <= (s.get('height') or 0) <= 40):
                issues.append(f"{c['name']}/{s['name']}: 高度异常 {s.get('height')}")
            ds = s.get('depthSource')
            if ds is not None and not (isinstance(ds, str) and ds.strip()):
                issues.append(f"{c['name']}/{s['name']}: depthSource 需为非空字符串（URL 或文字说明）")

    # ---- 扩展字段：airports / railways / tombs / terrain / lakes ----
    for air in c.get('airports', []):
        if not (73 < air.get('lng', 0) < 136 and 3 < air.get('lat', 0) < 54):
            issues.append(f"{c['name']}/{air.get('name')}: 机场坐标越界")
        if not air.get('iata') or not air.get('note'):
            issues.append(f"{c['name']}/{air.get('name')}: 机场缺 iata/note")
    for r in c.get('railways', []):
        if not r.get('name') or len(r.get('points') or []) < 2:
            issues.append(f"{c['name']}: 铁路走廊缺 name/points")
            continue
        for x, y in r['points']:
            if not (73 < x < 136 and 3 < y < 54):
                issues.append(f"{c['name']}/{r['name']}: 走廊点越界"); break
        if r.get('year') and not (1900 <= r['year'] <= 2040):
            issues.append(f"{c['name']}/{r['name']}: year 异常 {r['year']}")
        if r.get('status') == 'building' and not r.get('year'):
            issues.append(f"{c['name']}/{r['name']}: 在建线路需标注预计开通年份")
    t = c.get('tombs')
    if t:
        for it in t.get('items', []):
            if not (73 < it.get('lng', 0) < 136 and 3 < it.get('lat', 0) < 54):
                issues.append(f"{c['name']}/{it.get('name')}: 墓葬坐标越界")
            if not it.get('era') or not it.get('intro'):
                issues.append(f"{c['name']}/{it.get('name')}: 墓葬缺 era/intro")
            if it.get('role') not in ('帝王', '名人'):
                issues.append(f"{c['name']}/{it.get('name')}: 墓葬 role 异常")
    for tr in [c['terrain']] if c.get('terrain') else []:
        for pk in tr.get('peaks') or []:
            if len(pk) != 4: issues.append(f"{c['name']}/{tr.get('name')}: peaks 字段数异常")
    for lk in c.get('lakes', []):
        if len(lk.get('points') or []) < 3:
            issues.append(f"{c['name']}/{lk.get('name')}: 湖泊点数不足")
    if c.get('climate') not in (None, 'snow'):
        issues.append(f"{c['name']}: climate 取值异常 {c.get('climate')}")

# ---- v2.2.0 类型 schema 校验 ----
# 背景：历史上 opened 曾被写成字符串 '2019'，导致 check_data 自身比较时
# TypeError 崩溃、应用侧排序也异常。这里对关键字段做显式类型/枚举断言，
# 让数据问题在 CI 阶段暴露，而不是运行时。
CHANNEL_LIKE = {'id', 'name', 'color', 'from', 'to'}
STATION_TYPES = {'underground', 'elevated', 'ground'}
for c in d['cities']:
    if not isinstance(c.get('id'), str) or not c['id'].strip():
        issues.append(f"{c.get('name', '?')}: city.id 必须是非空字符串")
    if c.get('kind') not in (None, 'bridges'):
        issues.append(f"{c.get('name', '?')}: city.kind 取值异常 {c.get('kind')!r}")
    for key in ('lines', 'bridges'):
        v = c.get(key)
        if v is not None and not isinstance(v, list):
            issues.append(f"{c.get('name', '?')}: {key} 必须是数组（实际 {type(v).__name__}）")
    for li, l in enumerate(c.get('lines') or []):
        where = f"{c.get('name', '?')}/line[{li}]"
        if not isinstance(l.get('id'), str) or not l['id'].strip():
            issues.append(f"{where}: 线路 id 必须是非空字符串")
        if not isinstance(l.get('name'), str) or not l['name'].strip():
            issues.append(f"{where}: 线路 name 必须是非空字符串")
        col = l.get('color')
        if not isinstance(col, str) or not (col.startswith('#') and len(col) in (4, 7)):
            issues.append(f"{where}: color 必须是 #hex（实际 {col!r}）")
        if 'opened' in l and l['opened'] is not None:
            if not isinstance(l['opened'], int) or isinstance(l['opened'], bool):
                issues.append(f"{where}: opened 必须是整数（实际 {type(l['opened']).__name__} {l['opened']!r}）")
            elif not (1900 <= l['opened'] <= 2030):
                issues.append(f"{where}: opened 年份超出范围 {l['opened']}")
        if 'lengthKm' in l and not isinstance(l.get('lengthKm'), (int, float)):
            issues.append(f"{where}: lengthKm 必须是数字（实际 {type(l.get('lengthKm')).__name__}）")
        sts = l.get('stations')
        if not isinstance(sts, list) or not sts:
            issues.append(f"{where}: stations 必须是非空数组")
            continue
        for si, st in enumerate(sts):
            sw = f"{where}/st[{si}] {st.get('name', '?')}"
            if not isinstance(st.get('name'), str) or not st['name'].strip():
                issues.append(f"{sw}: 站名必须是非空字符串")
            if st.get('type') not in STATION_TYPES:
                issues.append(f"{sw}: type 必须是 {sorted(STATION_TYPES)} 之一（实际 {st.get('type')!r}）")
            for axis in ('lng', 'lat'):
                val = st.get(axis)
                if not isinstance(val, (int, float)) or isinstance(val, bool):
                    issues.append(f"{sw}: {axis} 必须是数字（实际 {type(val).__name__}）")
            if st.get('depth') is not None and not isinstance(st['depth'], (int, float)):
                issues.append(f"{sw}: depth 必须是数字（实际 {type(st.get('depth')).__name__}）")
            if st.get('height') is not None and not isinstance(st['height'], (int, float)):
                issues.append(f"{sw}: height 必须是数字（实际 {type(st.get('height')).__name__}）")
            tr = st.get('transfer')
            if tr is not None and not isinstance(tr, list):
                issues.append(f"{sw}: transfer 必须是数组（实际 {type(tr).__name__}）")
    # 桥梁字段
    for bi, b in enumerate(c.get('bridges') or []):
        bw = f"{c.get('name', '?')}/bridge[{bi}]"
        if not isinstance(b.get('name'), str) or not b['name'].strip():
            issues.append(f"{bw}: 桥名必须是非空字符串")
        if not isinstance(b.get('points'), list) or len(b['points']) < 2:
            issues.append(f"{bw}: points 至少 2 个点")
        if b.get('year') is not None and not isinstance(b.get('year'), int):
            issues.append(f"{bw}: year 必须是整数（实际 {type(b.get('year')).__name__}）")

# ---- v2.6.4 补充校验：起终点 / 环线闭合 / 越江相邻站 / 地标 / 河流 / 桥梁坐标 ----
import math

def _km(a, b):
    dx = (a['lng'] - b['lng']) * 111.32 * math.cos(a['lat'] * math.pi / 180)
    dy = (a['lat'] - b['lat']) * 110.54
    return math.hypot(dx, dy)

def _coord_ok(o):
    return 73 < (o.get('lng') or 0) < 136 and 3 < (o.get('lat') or 0) < 54

for c in d['cities']:
    where = c.get('name', '?')
    by_id = {l['id']: l for l in (c.get('lines') or [])}
    by_name = {l['name']: l for l in (c.get('lines') or [])}
    for l in (c.get('lines') or []):
        sts = l.get('stations') or []
        if not sts: continue
        st_names = {s['name'] for s in sts}
        if not l.get('loop'):
            if l.get('from') != sts[0]['name'] or l.get('to') != sts[-1]['name']:
                issues.append(f"{where}/{l.get('id')}: from/to({l.get('from')}/{l.get('to')}) 与首末站({sts[0]['name']}/{sts[-1]['name']}) 不一致")
            # 官方环线首末站相邻（<2.5km）且名称含「环线」时必须标 loop，否则管线渲染留缺口
            if _km(sts[0], sts[-1]) < 2.5 and ('环' in (l.get('name') or '') or '环' in (l.get('from') or '')):
                issues.append(f"{where}/{l.get('id')}({l.get('name')}): 环线首末站仅 {_km(sts[0], sts[-1]):.2f} km 但未标 loop=true")
        else:
            if _km(sts[0], sts[-1]) > 8:
                issues.append(f"{where}/{l.get('id')}: loop=true 但首末站相距 {_km(sts[0], sts[-1]):.1f} km（疑似误标）")
    # 越江记录：line/from/to 必须是同一条线的相邻站对
    r = c.get('river')
    if r is not None:
        if not isinstance(r, dict) or not isinstance(r.get('points'), list) or len(r['points']) < 2:
            issues.append(f"{where}: river.points 点数不足")
        else:
            for p in r['points']:
                if not isinstance(p, list) or len(p) != 2 or not (73 < p[0] < 136 and 3 < p[1] < 54):
                    issues.append(f"{where}: river.points 存在越界点 {p}"); break
            wm = r.get('widthM')
            if wm is not None and (not isinstance(wm, (int, float)) or not (10 <= wm <= 10000)):
                issues.append(f"{where}: river.widthM 异常 {wm}")
        for cr in (r.get('crossings') or []):
            ln = by_id.get(cr.get('line')) or by_name.get(cr.get('line'))
            if not ln:
                # 跨线共桥标注（如 S3 与高铁共桥）允许按跨城/线路名解析不到时不报线路错误，只校验 from/to 站点在城内存在
                all_st_names = {s['name'] for x in (c.get('lines') or []) for s in x['stations']}
                if cr.get('from') not in all_st_names or cr.get('to') not in all_st_names:
                    issues.append(f"{where}: 越江 {cr.get('label', cr.get('from'))} from/to 不在本城站点中")
            else:
                names = [s['name'] for s in ln['stations']]
                i1 = names.index(cr['from']) if cr.get('from') in names else -1
                i2 = names.index(cr['to']) if cr.get('to') in names else -1
                if i1 < 0 or i2 < 0 or abs(i1 - i2) != 1:
                    issues.append(f"{where}/{cr.get('line')}: 越江站对 {cr.get('from')}—{cr.get('to')} 不是相邻站")
    for lm in (c.get('landmarks') or []):
        if not _coord_ok(lm):
            issues.append(f"{where}/{lm.get('name')}: 地标坐标越界")
        h = lm.get('h')
        if not isinstance(h, (int, float)) or not (2 <= h <= 1000):
            issues.append(f"{where}/{lm.get('name')}: 地标高度 h 异常 {h}")
        if not isinstance(lm.get('type'), str) or not lm.get('type'):
            issues.append(f"{where}/{lm.get('name')}: 地标 type 缺失")
    for b in (c.get('bridges') or []):
        if isinstance(b.get('points'), list):
            for pt in b['points']:
                if not isinstance(pt, list) or len(pt) != 2 or not (73 < pt[0] < 136 and 3 < pt[1] < 54):
                    issues.append(f"{where}/{b.get('name')}: 桥梁 points 越界 {pt}"); break
        if not isinstance(b.get('deckH'), (int, float)) or b.get('deckH', 0) <= 0:
            issues.append(f"{where}/{b.get('name')}: 桥面高度 deckH 异常 {b.get('deckH')}")

metro = [c for c in d['cities'] if c.get('kind') != 'bridges']
print('数据自检：城市 %d / 线路 %d / 站点 %d / 桥梁 %d 座' % (
    len(metro),
    sum(len(c.get('lines', [])) for c in metro),
    sum(len(l['stations']) for c in metro for l in c.get('lines', [])),
    sum(len(c.get('bridges', [])) for c in d['cities'] if c.get('kind') == 'bridges')))
if issues:
    print('发现问题 %d 处：' % len(issues))
    for i in issues[:30]:
        print('  -', i)
    sys.exit(1)
print('未发现问题 ✓')
