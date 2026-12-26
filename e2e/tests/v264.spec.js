// @ts-check
/**
 * Metro 3D · v2.6.4 回归测试（E21–E35）
 *
 * 覆盖本轮审计修复：星图俯冲单段、相机距离限制、桥梁特写/总览、非法深链、
 * Esc 面板关闭（含输入框焦点）、时间轴 URL 同步、矮视口滚动、移动端对比面板、
 * 窄桌面罗盘、OTA 版本比较/白名单、英文模式一致性、标签画布内存、标注标签可见。
 */
const { test: base, expect } = require('playwright/test');

const test = base.extend({
  errors: async ({ page }, use) => {
    /** @type {string[]} */
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + (e && e.message)));
    page.on('console', m => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });
    await use(errors);
    const diagErrors = await page.evaluate(() => (typeof window.__diag === 'function' ? (window.__diag().errors || []) : [])).catch(() => []);
    for (const e of diagErrors) errors.push(`__diag().errors: ${e.kind} ${e.msg} @${e.src}`);
    expect(errors, 'E11 无静默崩溃：pageerror / console.error / __diag().errors 必须为空').toEqual([]);
  },
});

async function boot(page, query = '') {
  await page.goto(query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return typeof window.__diag === 'function' && !!el && el.classList.contains('hide');
  }, null, { timeout: 30_000 });
  if (await page.locator('#tour-card.show').count()) {
    await page.evaluate(() => { const b = document.getElementById('tour-start'); if (b) b.click(); });
  }
}
const diag = page => page.evaluate(() => window.__diag());

async function waitStableViewportPoint(page, cityId) {
  const STABLE = 4, TOL = 3, GAP = 400;
  let last = null, run = 0, cam = null, camRun = 0;
  for (let i = 0; i < 40; i++) {
    const s = await page.evaluate(id => ({
      pt: window.__nationScreen(id),
      cam: (window.__diag().world || {}).cam || null,
      w: window.innerWidth, h: window.innerHeight,
    }), cityId);
    if (s.cam && cam && Math.max(...s.cam.map((v, k) => Math.abs(v - cam[k]))) <= 1) camRun++; else camRun = 1;
    cam = s.cam;
    const pt = s.pt;
    const onCanvas = pt && await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return !!el && el.tagName === 'CANVAS';
    }, pt);
    if (onCanvas && pt[0] > 0 && pt[0] < s.w && pt[1] > 0 && pt[1] < s.h) {
      if (last && Math.abs(pt[0] - last[0]) <= TOL && Math.abs(pt[1] - last[1]) <= TOL) run++; else run = 1;
      last = pt;
      if (run >= STABLE && camRun >= STABLE) return pt;
    } else { run = 0; last = null; }
    await page.waitForTimeout(GAP);
  }
  return null;
}

test('E21 星图俯冲单段：intro 期间不得残留 flyTo 二次飞行（v2.6.4）', async ({ page }) => {
  test.setTimeout(90_000);
  await boot(page);
  await page.selectOption('#sel-city', 'beijing');
  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => document.getElementById('c').dispatchEvent(new PointerEvent('pointerdown', { clientX: 2, clientY: 2, bubbles: true })));
  const pt = await waitStableViewportPoint(page, 'shanghai');
  expect(pt, '上海星点应稳定可点').not.toBeNull();
  if (!pt) return;
  await page.mouse.click(pt[0], pt[1]);
  // 采样动画期状态：任何一帧同时 intro=true 且 flying=true 都说明「扫入结束后还要再飞一次」
  let bad = false, sawIntro = false;
  for (let i = 0; i < 60; i++) {
    const d = await diag(page);
    if (d.anim && d.anim.intro){ sawIntro = true; if (d.anim.flying) bad = true; }
    if (!d.nation && i > 4) break;
    await page.waitForTimeout(150);
  }
  expect(sawIntro || (await diag(page)).reduce, '应观察到城市开场扫入（或 reduce-motion 直接落位）').toBe(true);
  expect(bad, 'intro 播放期间不应残留 state.flyTo（否则结束时二次飞行）').toBe(false);
  await expect.poll(async () => (await diag(page)).nation, { timeout: 25_000 }).toBe(false);
});

test('E22 退出星图后距离限制恢复城市尺度（v2.6.4）', async ({ page }) => {
  await boot(page, '?city=shanghai&rm=1');
  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(false);
  await page.selectOption('#sel-city', 'taizhong');
  await expect.poll(async () => (await diag(page)).world && (await diag(page)).world.size, { timeout: 10_000 }).toBeGreaterThan(0);
  // 旧 bug：星图 minDistance≈714 残留，台中相机被弹到 714 且滚轮无法拉近
  await expect.poll(async () => (await diag(page)).limits.min, { timeout: 10_000 }).toBeLessThan(300);
  const d = await diag(page);
  expect(d.camDist, `台中机位距离应回到城市尺度（camDist=${d.camDist}, min=${d.limits.min}）`).toBeLessThan(400);
});

test('E23 桥梁特写不被总览 minDistance 夹远（v2.6.4）', async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page, '?city=bridges&bridge=10&rm=1');   // 10 = 矮寨大桥（期望特写距离 ~60）
  await expect.poll(async () => (await diag(page)).camDist, { timeout: 15_000 }).toBeLessThan(160);
  const d = await diag(page);
  expect(d.limits.min, '桥梁特写 minDistance 应按桥尺度放宽').toBeLessThan(40);
});

test('E24 「全部大桥 · 全国总览」可用（v2.6.4）', async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page, '?city=bridges&rm=1');
  await page.selectOption('#sel-line', '__all__');
  await expect.poll(async () => page.evaluate(() => location.search), { timeout: 10_000 }).not.toContain('bridge=');
  const d = await diag(page);
  expect(d.camDist, '全国总览应大幅拉远').toBeGreaterThan(5000);
  expect(await page.evaluate(() => document.getElementById('sel-line').value)).toBe('__all__');
});

test('E25 Esc 可在输入框/下拉内关闭弹层（v2.6.4）', async ({ page }) => {
  await boot(page);
  await page.click('#btn-compare');
  await expect(page.locator('#cmp-panel')).toBeVisible();
  await page.locator('#cmp-a').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#cmp-panel')).toBeHidden();

  await page.click('#btn-layers');
  await expect(page.locator('#layer-panel')).toBeVisible();
  await page.locator('#lp-era').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#layer-panel')).toBeHidden();

  await page.click('#btn-annotate');
  await expect(page.locator('#anno-card')).toBeVisible();
  await page.locator('#anno-name').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#anno-card')).toBeHidden();
  await expect(page.locator('#btn-annotate')).not.toHaveClass(/\bon\b/);
});

test('E26 非法 line 深链回退全网总览（v2.6.4）', async ({ page }) => {
  await boot(page, '?city=shanghai&line=nonexistent&rm=1');
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => document.getElementById('sel-line').value)).toBe('__all__');
  expect(await page.evaluate(() => location.search)).not.toContain('line=nonexistent');
  await expect(page.locator('#stat-line')).toContainText('上海');
});

test('E27 跨城 bridge 深链不粘滞（v2.6.4）', async ({ page }) => {
  await boot(page, '?city=shanghai&bridge=2&rm=1');
  await page.selectOption('#sel-city', 'bridges');
  await expect.poll(async () => page.evaluate(() => document.getElementById('sel-line').value), { timeout: 10_000 }).toBe('bridge-0');
  expect(await page.evaluate(() => location.search)).not.toContain('bridge=2');
});

test('E28 年份与城市时间轴/星图退出双向同步（v2.6.4）', async ({ page }) => {
  await boot(page, '?city=shanghai&year=2010&rm=1');
  await page.waitForTimeout(700);
  await page.click('#btn-timeline');           // 关闭时间轴 → URL 应移除 year
  await expect.poll(async () => page.evaluate(() => location.search), { timeout: 8_000 }).not.toContain('year=');
  await page.click('#btn-timeline');           // 重新开启
  await page.evaluate(() => { const s = document.getElementById('tl-slider'); s.value = '2015'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect.poll(async () => page.evaluate(() => location.search), { timeout: 8_000 }).toContain('year=2015');
  // 星图滑年份后退出：城市时间轴关闭时必须清掉泄漏的 year
  await page.click('#btn-timeline');           // 关闭城市时间轴
  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);
  await page.evaluate(() => { const r = document.getElementById('nt-range'); r.value = '2010'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(false);
  await expect.poll(async () => page.evaluate(() => location.search), { timeout: 8_000 }).not.toContain('year=');
});

test.describe('E29 矮视口控制面板', () => {
  test.use({ viewport: { width: 1440, height: 600 } });
  test('E29 矮视口下控制面板可滚动到底（v2.6.4）', async ({ page }) => {
    await boot(page);
    const m = await page.evaluate(() => {
      const p = document.getElementById('panel-ctrl');
      return { sh: p.scrollHeight, ch: p.clientHeight, maxH: getComputedStyle(p).maxHeight };
    });
    expect(m.sh, '内容应超出可视高度').toBeGreaterThan(m.ch);
    expect(m.ch, '面板高度应被 max-height 限制').toBeLessThanOrEqual(574);
    await page.evaluate(() => { const p = document.getElementById('panel-ctrl'); p.scrollTop = p.scrollHeight; });
    const r = await page.evaluate(() => {
      const b = document.getElementById('btn-night').getBoundingClientRect();
      return { bottom: b.bottom, ih: innerHeight };
    });
    expect(r.bottom, '滚到底后「夜景」按钮应完整可见').toBeLessThanOrEqual(r.ih + 1);
  });
});

test.describe('E30 移动端对比面板', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  test('E30 移动端对比面板不压顶部标题与搜索（v2.6.4）', async ({ page }) => {
    await boot(page);
    await page.click('#btn-ctrl-toggle');
    await page.click('#btn-compare');
    await expect(page.locator('#cmp-panel')).toBeVisible();
    const o = await page.evaluate(() => {
      const a = document.getElementById('cmp-panel').getBoundingClientRect();
      const b = document.getElementById('panel-title').getBoundingClientRect();
      const inter = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) *
                    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      return { inter, top: a.top, titleBottom: b.bottom };
    });
    expect(o.inter, `对比面板不得与标题面板重叠（top=${o.top}, titleBottom=${o.titleBottom}）`).toBe(0);
  });
});

test.describe('E31 窄桌面罗盘', () => {
  test.use({ viewport: { width: 900, height: 700 } });
  test('E31 窄桌面打开站点列表后分享按钮仍可点击（v2.6.4）', async ({ page }) => {
    await boot(page);
    await page.click('#btn-list-open');
    await expect(page.locator('#panel-list')).toBeVisible();
    const hit = await page.evaluate(() => {
      const b = document.getElementById('btn-share').getBoundingClientRect();
      const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return el ? (el.id || el.closest('button') && el.closest('button').id || el.tagName) : null;
    });
    expect(hit, '分享按钮中心不应被罗盘遮挡').toBe('btn-share');
  });
});

test('E32 OTA 版本比较与清单白名单（v2.6.4）', async ({ page }) => {
  await boot(page);
  const r = await page.evaluate(() => ({
    up: window.__otaTest.cmp('v2.7.0', 'v2.6.10'),
    up2: window.__otaTest.cmp('v2.6.10', 'v2.6.9'),
    eq: window.__otaTest.cmp('v2.6.4', 'v2.6.4'),
    evil: window.__otaTest.resolveUrl('https://evil.example/x.js'),
    ok: window.__otaTest.resolveUrl('https://dexuan.github.io/metro3d/ota-manifest.js'),
    // CSP 修复：清单改为 fetch 文本解析，两种格式都要能解析
    json: window.__otaTest.parse('{"version":"v9.9.9","hash":"abc"}'),
    js: window.__otaTest.parse('/* c */\nwindow.__OTA_MANIFEST = {"version":"v9.9.9"};\n'),
    bad: window.__otaTest.parse('not a manifest at all'),
  }));
  expect(r.up, 'v2.7.0 应大于 v2.6.10').toBe(1);
  expect(r.up2, 'v2.6.10 应大于 v2.6.9').toBe(1);
  expect(r.eq).toBe(0);
  expect(r.evil, '非白名单外域清单应被拒绝').toBeNull();
  expect(r.ok, '官方 Pages 清单应被允许').not.toBeNull();
  expect(r.json && r.json.version, '纯 JSON 清单应可解析').toBe('v9.9.9');
  expect(r.js && r.js.version, 'window.__OTA_MANIFEST 赋值格式应可解析').toBe('v9.9.9');
  expect(r.bad, '非清单文本应解析为 null').toBeNull();
});

test.describe('E33 英文模式', () => {
  test.use({ locale: 'en-US' });
  test('E33 英文模式：lang/title/面板标题/按钮状态不回退中文（v2.6.4）', async ({ page }) => {
    await boot(page);
    const m = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      title: document.title,
      h2: (document.getElementById('panel-ctrl').querySelector('h2') || {}).textContent || '',
    }));
    expect(m.lang).toBe('en');
    expect(m.title).toContain('China Metro');
    expect(m.h2).toContain('View Controls');
    await page.click('#btn-cruise');
    await expect.poll(async () => page.evaluate(() => document.getElementById('btn-cruise').textContent), { timeout: 8_000 }).toContain('Stop cruise');
    const txt = await page.evaluate(() => document.getElementById('btn-cruise').textContent);
    expect(/[一-龥]/.test(txt), '英文模式下按钮不应回退中文').toBe(false);
  });
});

test('E34 标签画布内存按文字宽度裁剪（v2.6.4）', async ({ page }) => {
  await boot(page, '?city=shanghai&rm=1');
  await page.waitForTimeout(1500);
  const d = await diag(page);
  expect(d.labels.total, '上海应有大量标签').toBeGreaterThan(300);
  // 修复前上海标签画布约 200MB；裁剪后应显著下降
  expect(d.labels.canvasMB, `标签画布内存应 < 150MB（实际 ${d.labels.canvasMB}MB）`).toBeLessThan(150);
});

test('E35 我的标注标签可见（v2.6.4）', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('metro3d-annotations', JSON.stringify([
      { id: 'e2e-1', cityId: 'shanghai', name: 'E2E 标注', lng: 121.47, lat: 31.23 },
    ])); } catch (e) { /* ignore */ }
  });
  await boot(page, '?city=shanghai&rm=1');
  await expect.poll(async () => (await diag(page)).labels.annoVisible, { timeout: 10_000 }).toBeGreaterThan(0);
});
