// @ts-check
/**
 * Metro 3D · 浏览器端核心回归（E1–E20）
 *
 * 断言对象一律是「可观测状态」：window.__diag()、DOM 文本/显隐、URL。
 * 不做实现细节断言（内部变量、three.js 对象结构），因此允许渲染层重构。
 *
 * 启动开销：单文件 2.7MB（Three.js + 数据内联），本机约 2–3s 完成模块执行，
 * 引入「开场俯冲」相机动画约 4.5s 才稳定。所有用例先走 boot() 等待：
 *   __diag 可用 → #loading.hide（引擎就绪）→ 关掉首次访问引导。
 */
const { test: base, expect } = require('playwright/test');

/** 每个用例都挂错误收集器；用例结束时统一断言为空（E11 的落地方式）。 */
const test = base.extend({
  errors: async ({ page }, use) => {
    /** @type {string[]} */
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + (e && e.message)));
    page.on('console', m => { if (m.type() === 'error') errors.push('console.error: ' + m.text()); });

    await use(errors);

    // 应用自带的错误环形缓冲（v2.2+）：被 try/catch 吞掉的错误也在里面
    const diagErrors = await page
      .evaluate(() => (typeof window.__diag === 'function' ? (window.__diag().errors || []) : []))
      .catch(() => []);
    for (const e of diagErrors) errors.push(`__diag().errors: ${e.kind} ${e.msg} @${e.src}`);

    // KNOWN-BUG 标注过的用例允许保留错误证据（fixme 时用例本身也不会执行到断言）
    expect(errors, 'E11 无静默崩溃：pageerror / console.error / __diag().errors 必须为空').toEqual([]);
  },
});

/* ------------------------------ helpers ------------------------------ */

/**
 * 打开页面直到「引擎就绪」，并关掉首次访问引导。
 * @param {import('playwright/test').Page} page
 * @param {string} query 追加在 baseURL 后的查询串（如 '?nation=1&year=1993'）
 */
async function boot(page, query = '') {
  // domcontentloaded 而非 load：单文件 2.7MB 的 load 事件要等内联脚本全部执行完，
  // 而 __diag/loading.hide 已经是被动就绪信号，等它比等 load 更快也更准。
  await page.goto(query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const el = document.getElementById('loading');
    return typeof window.__diag === 'function' && !!el && el.classList.contains('hide');
  }, null, { timeout: 25_000 });
  await dismissWelcome(page);
}

/**
 * 首次访问引导（#tour-card）会盖住全屏遮罩，挡住后续点击。
 * 有「开始探索」按钮就点它；布局异常时退回 evaluate 触发。
 * @param {import('playwright/test').Page} page
 */
async function dismissWelcome(page) {
  if (!(await page.locator('#tour-card.show').count())) return;
  const btn = page.getByRole('button', { name: /开始探索/ });
  if (await btn.count()) {
    try { await btn.first().click({ timeout: 4_000 }); }
    catch { await page.evaluate(() => { const b = document.getElementById('tour-start'); if (b) b.click(); }); }
  } else {
    await page.evaluate(() => { const b = document.getElementById('tour-start'); if (b) b.click(); });
  }
  await expect(page.locator('#tour-card')).not.toHaveClass(/show/);
}

/** @param {import('playwright/test').Page} page */
function diag(page) {
  return page.evaluate(() => window.__diag());
}

/** @param {import('playwright/test').Page} page */
function selectedCityText(page) {
  return page.evaluate(() => {
    const s = /** @type {HTMLSelectElement} */ (document.getElementById('sel-city'));
    return s.options[s.selectedIndex].textContent || '';
  });
}

/**
 * 星图里的城市星点只有在俯冲飞行结束后投影才有意义（飞行期间可能在视口外）。
 * 轮询 __nationScreen(id)，取「落在视口内、压在 canvas 上、且相机连续 4 次采样
 * （≈1.2s）静止、投影互差 ≤3px」的坐标。
 *
 * 为什么必须等相机静止：进入星图后是「开场俯冲 1.6s → 飞向星图机位 1.1s」两段
 * 缓出动画。缓出尾段相机只是沿视线推近，星点投影几乎不动（看着像静止），
 * 随后第二段动画把星点带走一百多像素，点击必然落空——只看像素差会误判
 * （CI run 51677860151 E7 就是这样超时的）。相机位姿才是可靠的静止判据。
 */
async function waitStableViewportPoint(page, cityId) {
  const STABLE = 4, TOL = 3, GAP = 400;   // 连续 4 次采样 ≈1.2s
  let last = null, run = 0, cam = null, camRun = 0;
  for (let i = 0; i < 40; i++) {          // 最多 ~16s
    const s = await page.evaluate(id => ({
      pt: window.__nationScreen(id),
      cam: (window.__diag().world || {}).cam || null,
      w: window.innerWidth, h: window.innerHeight,
    }), cityId);
    const pt = s.pt;
    const onCanvas = pt && await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return !!el && el.tagName === 'CANVAS';       // 被时间轴/面板盖住时点不到
    }, pt);
    if (s.cam && cam && Math.max(...s.cam.map((v, k) => Math.abs(v - cam[k]))) <= 1) camRun++;
    else camRun = 1;
    cam = s.cam;
    if (onCanvas && pt[0] > 0 && pt[0] < s.w && pt[1] > 0 && pt[1] < s.h) {
      if (last && Math.abs(pt[0] - last[0]) <= TOL && Math.abs(pt[1] - last[1]) <= TOL) {
        run++;
      } else {
        run = 1;
      }
      last = pt;
      if (run >= STABLE && camRun >= STABLE) return pt;
    } else {
      run = 0;
      last = null;
    }
    await page.waitForTimeout(GAP);
  }
  return null;
}

/* ------------------------------ E1–E12 ------------------------------ */

test('E1 启动：版本徽章 + 诊断钩子就绪 + 无异常', async ({ page }) => {
  await boot(page);

  await expect(page.locator('#app-ver')).toHaveText(/^v/);

  const d = await diag(page);
  expect(typeof d, '__diag() 应返回对象').toBe('object');
  expect(Object.keys(d)).toEqual(expect.arrayContaining(['reduce', 'autoRotate', 'renders']));
  expect(typeof d.renders).toBe('number');
  expect(d.renders, '启动后应已产生渲染帧').toBeGreaterThan(0);
});

test('E2 城市切换：下拉切换后统计行跟随新城市', async ({ page }) => {
  await boot(page);

  await page.selectOption('#sel-city', 'beijing');
  await expect(page.locator('#stat-line')).toContainText('北京');
  await expect(page.locator('#sel-city')).toHaveValue('beijing');

  const d = await diag(page);
  expect(d.nation, '切城后仍应处于城市模式').toBe(false);
});

test('E3 搜索：八达岭 → 下拉首项 → 信息卡显示埋深 102', async ({ page }) => {
  await boot(page);

  await page.fill('#st-search', '八达岭');
  const results = page.locator('#search-drop .sr');
  await expect(results.first()).toBeVisible();
  expect(await results.count()).toBeGreaterThanOrEqual(1);

  // 应用监听的是 mousedown（避免 blur 先后顺序问题），用真实事件派发
  await results.first().dispatchEvent('mousedown');

  await page.waitForFunction(() => {
    const card = document.getElementById('info-card');
    return !!card && card.classList.contains('show') && card.textContent.includes('102');
  }, null, { timeout: 5_000 });

  await expect(page.locator('#info-card')).toHaveClass(/show/);
  // 埋深必须出现在 #ic-depth（数值区），而不是只出现在 #ic-note 的说明文字里
  // ——note 本身就带「埋深 102 米」字样，只断言整卡含 102 无法证明数值渲染没坏。
  await expect(page.locator('#ic-depth')).toHaveText(/−102/);
  await expect(page.locator('#ic-name')).toHaveText(/八达岭/);
});

test('E4 深度之最：榜单首行为八达岭 -102m，点击跨城直达信息卡', async ({ page }) => {
  await boot(page);

  await page.click('#btn-deeptop');
  await expect(page.locator('#deeptop-panel')).toHaveClass(/show/);

  const rows = page.locator('#deeptop-list .dt-row');
  expect(await rows.count(), '深度榜单至少 10 行').toBeGreaterThanOrEqual(10);
  await expect(rows.first()).toContainText('八达岭');
  await expect(rows.first()).toContainText('-102');

  await rows.first().click();

  await page.waitForTimeout(2_500);          // 跨城飞行 + 信息卡（实测 ~0.2s 内完成）
  expect(await selectedCityText(page)).toContain('京张');
  await expect(page.locator('#info-card')).toHaveClass(/show/);
  await expect(page.locator('#info-card')).toContainText('八达岭');
});

test('E5 星图：进入后 diag.nation=true，时间轴控件与总统计就位，URL 带 nation=1', async ({ page }) => {
  await boot(page);

  await page.click('#btn-nation');

  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);
  await expect(page.locator('#nation-time')).toBeVisible();
  // toHaveText(/re/) 是「包含匹配」，必须加 ^$ 才能防止 "8180 站X" 之类的尾串污染通过
  await expect(page.locator('#nt-stat')).toHaveText(/^53 城 · 377 线 · 8180 站$/);
  expect(page.url()).toContain('nation=1');
});

test('E6 星图时间轴：滑杆到 1971 / 2010 时统计按建成年份收缩', async ({ page }) => {
  await boot(page);
  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);

  const setYear = (y) => page.locator('#nt-range').evaluate((el, year) => {
    const input = /** @type {HTMLInputElement} */ (el);
    input.value = String(year);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, y);

  await setYear(1971);
  await expect(page.locator('#nt-stat')).toHaveText(/^1 城 · 1 线 · 36 站$/);

  await setYear(2010);
  await expect(page.locator('#nt-stat')).toHaveText(/^17 城 · 67 线 · 1493 站$/);

  await expect.poll(async () => (await diag(page)).nationYear, { timeout: 5_000 }).toBe(2010);
});

test('E7 星图俯冲：点击上海星点 → 退出星图并切到上海', async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page);

  // 先切到北京：否则「上海」可能是启动默认值，断言就没有证明力
  await page.selectOption('#sel-city', 'beijing');
  await expect(page.locator('#stat-line')).toContainText('北京');

  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);

  // 星图默认带轨道漂移（autoRotateSpeed 0.25）：不冻结的话「连续 1.2s 稳定」永远
  // 达不到。应用行为是 canvas 上 pointerdown 即停止漂移，先发一个空 pointerdown 定格。
  await page.evaluate(() => document.getElementById('c')
    .dispatchEvent(new PointerEvent('pointerdown', { clientX: 2, clientY: 2, bubbles: true })));

  // 俯冲飞行结束后星点投影才落在视口内；等它稳定再点
  const point = await waitStableViewportPoint(page, 'shanghai');
  expect(point, '上海星点应稳定落在视口内（__nationScreen 返回有效坐标）').not.toBeNull();
  if (!point) return;

  const missBefore = await page.evaluate(() => window.__nationMiss || 0);
  await page.mouse.click(point[0], point[1]);

  // 落空会累加 __nationMiss（应用内诊断计数）——画面已定格，重测坐标再点一次即可
  if (await page.evaluate(m => (window.__nationMiss || 0) > m, missBefore)) {
    const retry = await waitStableViewportPoint(page, 'shanghai');
    if (retry) await page.mouse.click(retry[0], retry[1]);
  }

  // 俯冲 1.15s + 城市场景重建 + 开场扫入。CI 的软件 WebGL 比本机慢数倍，
  // 固定超时会偶发超时（2026-12-24 run 51674919619）→ 改用 poll 轮询可观测状态。
  await expect.poll(async () => (await diag(page)).nation, { timeout: 25_000 }).toBe(false);
  await expect.poll(async () => selectedCityText(page), { timeout: 10_000 }).toContain('上海');
});

test('E8 Esc：星图内按 Esc 退回城市模式并收起时间轴', async ({ page }) => {
  await boot(page);

  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);

  // 键盘处理器会跳过 INPUT/SELECT/TEXTAREA 目标，先让焦点回到 body
  await page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur(); });
  await page.keyboard.press('Escape');

  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(false);
  await expect(page.locator('#nation-time')).toBeHidden();
});

test('E9 深链：?nation=1&year=1993 直达星图并保留年份快照（P2-4）', async ({ page }) => {
  await boot(page, '?nation=1&year=1993');

  await page.waitForTimeout(8_000);          // 等深链进入稳定；v2.4 起不再自动播放，年份应停留

  expect((await diag(page)).nation, '深链应直接进入星图').toBe(true);
  await expect(page.locator('#nation-time'), '时间轴控件应显示').toBeVisible();
  // P2-4：分享某个历史年份应得到静态快照，而不是 1s 内被自动播放改写掉
  expect((await diag(page)).nationYear, '深链年份应保持不变（不被自动播放吞掉）').toBe(1993);
  expect(page.url(), 'URL 应保留 year=1993').toContain('year=1993');
  await expect(page.locator('#nt-year')).toHaveText('1993');
});

test('E10 渲染健康：城市模式下渲染帧持续增长且未被暂停', async ({ page }) => {
  await boot(page);

  const before = await diag(page);
  expect(before.paused, 'headless 前台页面不应处于暂停态').toBe(false);

  // 分 3 段采样：只比较首尾会把「中途卡死、末帧补一帧」也算通过。
  // 应用有「空闲降帧」（无动画时降到 6fps），但渲染循环绝不停止，所以每段都必须增长。
  const samples = [before.renders];
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(1_000);
    samples.push((await diag(page)).renders);
  }

  for (let i = 1; i < samples.length; i++) {
    expect(samples[i], `第 ${i} 段渲染帧应增长（采样 ${samples.join(' → ')}）`).toBeGreaterThan(samples[i - 1]);
  }
  expect((await diag(page)).paused).toBe(false);
});

test('E11 无静默崩溃：多步交互全程零 pageerror / console.error / __diag().errors', async ({ page, errors }) => {
  // 四段交互（切城/搜索/深埋榜/星图进出）各触发一次场景重建，合计必然超过单场景的 30s 预算。
  // 这是用例本身的广度决定的，不是应用慢——单段实测都在 3s 内。
  test.setTimeout(60_000);
  await boot(page);

  // 覆盖主要交互路径：切城 → 搜索 → 深度榜开合 → 星图进出
  await page.selectOption('#sel-city', 'chengdu');
  await page.locator('#stat-line').filter({ hasText: '成都' }).waitFor({ timeout: 8_000 });

  await page.fill('#st-search', '天府广场');
  await page.locator('#search-drop .sr').first().waitFor({ state: 'attached', timeout: 8_000 });
  await page.fill('#st-search', '');

  await page.click('#btn-deeptop');
  await page.locator('#deeptop-panel.show').waitFor({ timeout: 5_000 });
  await page.click('#dt-close');

  await page.evaluate(() => document.getElementById('btn-nation').click());
  await page.waitForFunction(() => window.__diag().nation === true, null, { timeout: 10_000 });
  await page.evaluate(() => { const a = document.activeElement; if (a && a.blur) a.blur(); });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__diag().nation === false, null, { timeout: 10_000 });

  expect(errors, '交互过程中不应出现任何错误').toEqual([]);
  expect((await diag(page)).errors, '__diag().errors 环形缓冲应为空').toEqual([]);
});

test('E13 开场俯冲：相机全程不回弹到原点，落点与线网尺度匹配（v2.6.0）', async ({ page }) => {
  await boot(page);

  // 旧版 bug：开场动画把相机甩到 (0,1,1) 再飞回，画面先贴地再拉远。
  // 采样 __diag().world.cam，全程距原点必须远大于 0（城市线网以原点附近为中心）。
  const dists = [];
  for (let i = 0; i < 12; i++) {
    const d = await page.evaluate(() => {
      const w = window.__diag().world;
      return w && w.cam ? Math.round(Math.hypot(w.cam[0], w.cam[1], w.cam[2])) : null;
    });
    if (d != null) dists.push(d);
    await page.waitForTimeout(150);
  }
  expect(dists.length, '应能读到相机位置').toBeGreaterThan(4);
  expect(Math.min(...dists), `相机不得贴地回弹（采样 ${dists.join(' → ')}）`).toBeGreaterThan(150);

  await page.waitForTimeout(1_500);
  const w = (await diag(page)).world;
  expect(w, '线网应就绪').toBeTruthy();
  const dist = Math.hypot(...w.cam);
  expect(dist, '落点距离应在 0.5~1.5 倍线网尺度之间').toBeGreaterThan(w.size * 0.5);
  expect(dist).toBeLessThan(w.size * 1.5);
});

test('E14 标签：屏幕恒定尺寸 + 贪心避让生效（v2.6.0）', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(2_500);   // 等开场俯冲结束、标签 LOD 稳定

  const s = await page.evaluate(() => window.__lblDbg || null);
  expect(s, '标签避让诊断钩子应可用').toBeTruthy();
  expect(s.cand, '总览应有一批候选标签').toBeGreaterThan(30);
  expect(s.placed, '同屏最多放置 140 个标签').toBeLessThanOrEqual(140);
  expect(s.hidden, '密集区域必须有标签让位').toBeGreaterThan(0);
  expect(s.placed + s.hidden, '候选数应等于放置数 + 让位数').toBe(s.cand);
});

test('E15 面板互斥：站点列表不压控制面板，深埋榜/分享打开时控制面板收起（v2.6.0）', async ({ page }) => {
  await boot(page);

  const rect = id => page.evaluate(i => {
    const el = document.getElementById(i);
    if (!el || getComputedStyle(el).display === 'none') return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, r: r.right, b: r.bottom };
  }, id);
  const overlap = (a, b) => (a && b) ? Math.max(0, Math.min(a.r, b.r) - Math.max(a.x, b.x)) *
                                    Math.max(0, Math.min(a.b, b.b) - Math.max(a.y, b.y)) : 0;

  await page.click('#btn-list-open');
  await expect(page.locator('#panel-list')).toBeVisible();
  const list = await rect('panel-list'), ctrl = await rect('panel-ctrl');
  expect(overlap(list, ctrl), '站点列表不得压住控制面板').toBe(0);

  await page.click('#btn-deeptop');
  await expect(page.locator('#deeptop-panel')).toBeVisible();
  // 桌面端深埋榜与控制面板并排显示，只要互不压盖即可（移动端是底部抽屉）
  const dt = await rect('deeptop-panel');
  expect(overlap(dt, await rect('panel-title')), '深埋榜不得压住标题面板').toBe(0);
  expect(overlap(dt, await rect('panel-ctrl')), '深埋榜不得压住控制面板').toBe(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('#deeptop-panel')).toBeHidden();

  await page.click('#btn-share');
  await expect(page.locator('#share-panel')).toBeVisible();
  await expect(page.locator('#panel-ctrl'), '分享面板打开时控制面板应让位').toBeHidden();
  const sp = await rect('share-panel');
  expect(overlap(sp, await rect('panel-title')), '分享面板不得压住标题面板').toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#share-panel')).toBeHidden();
});

test('E12 移动端冒烟：引导可关闭、无横向溢出、全国星图可进入', async ({ page }) => {
  await boot(page);

  // 引导层已关闭（boot 里按「开始探索」关掉）
  await expect(page.locator('#tour-card')).not.toHaveClass(/show/);

  // 横向溢出检查。注意 innerWidth 不能作为基准：
  // isMobile 下 Chromium 的布局视口会随内容变宽（body{min-width:520px} 时
  // innerWidth 也变成 520），于是 scrollWidth <= innerWidth 恒成立、断言失去意义。
  // 用 clientWidth（布局视口原始宽度，不受内容撑开影响）作为基准才真正有效。
  const overflow = () => page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    bsw: document.body.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));

  let m = await overflow();
  expect(m.sw, `document.scrollWidth ${m.sw} 不应超过布局视口 ${m.cw}`).toBeLessThanOrEqual(m.cw + 2);
  expect(m.bsw, `body.scrollWidth ${m.bsw} 不应超过布局视口 ${m.cw}`).toBeLessThanOrEqual(m.cw + 2);

  // 移动端「视图」面板默认收起，展开后 #btn-nation 才可点（应用既有设计）
  if (!(await page.locator('#btn-nation').isVisible())) {
    await page.click('#btn-ctrl-toggle');
  }
  await expect(page.locator('#btn-nation')).toBeVisible();

  m = await overflow();
  expect(m.sw, '展开控制面板后仍不应横向溢出').toBeLessThanOrEqual(m.cw + 2);

  await page.click('#btn-nation');
  await expect.poll(async () => (await diag(page)).nation, { timeout: 10_000 }).toBe(true);
  await expect(page.locator('#nation-time')).toBeVisible();
});

test('E16 移动端抽屉：选站后自动收起，信息卡可见，浮钮让位（v2.6.0）', async ({ page }) => {
  await boot(page);

  await page.click('#btn-list-toggle');
  await expect(page.locator('#panel-list')).toBeVisible();
  // 抽屉打开时，罗盘与「视图」浮钮会压住抽屉 → 必须隐藏（v2.6.0）
  await expect(page.locator('#compass')).toBeHidden();
  await expect(page.locator('#btn-ctrl-toggle')).toBeHidden();
  await expect(page.locator('body')).toHaveClass(/list-open/);

  await page.locator('#st-list .grp-head').first().click();
  await page.locator('#st-list .st-row').first().click();

  await expect(page.locator('#panel-list'), '选站后抽屉应自动收起').toBeHidden();
  await expect(page.locator('body')).not.toHaveClass(/list-open/);
  await expect(page.locator('#info-card')).toBeVisible();
  await expect(page.locator('#compass'), '抽屉收起后罗盘恢复').toBeVisible();

  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(m.sw, '选站后不应横向溢出').toBeLessThanOrEqual(m.cw + 2);
});

test('E17 视角深链：&cam 载入后地址栏保留原机位，用链接刷新后视角一致（v2.6.1）', async ({ page }) => {
  const WANT = [300, 200, 300];
  // rm=1 关掉自动旋转，相机保持不动，便于比对
  await boot(page, '?city=shanghai&cam=300,200,300,-18,-10,58&rm=1');
  await page.waitForTimeout(800);

  const q = await page.evaluate(() => location.search);
  expect(q, '启动期 syncUrl 不得把 &cam 覆写成原点').toContain('cam=300%2C200%2C300%2C-18%2C-10%2C58');

  const near = (a, b) => Math.abs(a - b) <= 15;
  const cam1 = (await diag(page)).world.cam;
  expect(near(cam1[0], WANT[0]) && near(cam1[1], WANT[1]) && near(cam1[2], WANT[2]),
    `相机应落在深链机位附近（实际 ${cam1}）`).toBe(true);

  // 用地址栏里的链接重新加载（等价于复制分享链接后再打开）
  await boot(page, q);
  await page.waitForTimeout(500);
  const cam2 = (await diag(page)).world.cam;
  expect(near(cam2[0], cam1[0]) && near(cam2[1], cam1[1]) && near(cam2[2], cam1[2]),
    `刷新后相机应与分享时一致（前 ${cam1} / 后 ${cam2}）`).toBe(true);
});

test('E18 GLB 导出：点击导出可下载非空 .glb（v2.6.1）', async ({ page }) => {
  test.setTimeout(60_000);
  const fs = require('fs');
  // 选小城（洛阳）缩短导出耗时；rm=1 让渲染静下来
  await boot(page, '?city=luoyang&rm=1');
  await page.waitForTimeout(800);

  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.click('#btn-glb'),
  ]);
  expect(dl.suggestedFilename(), '应下载 .glb 文件').toMatch(/^metro3d-luoyang-.*\.glb$/);
  const size = fs.statSync(await dl.path()).size;
  expect(size, 'GLB 不应为空文件').toBeGreaterThan(10_000);
});

test('E19 桥梁深链：?city=bridges&bridge=2 选中并聚焦青岛胶州湾大桥（v2.6.2）', async ({ page }) => {
  test.setTimeout(60_000);
  await boot(page, '?city=bridges&bridge=2&rm=1');

  // 深度修正前的 bug：开场 fitAll(true) 覆盖 focusBridge 的飞行，相机停在 11 桥总览
  const cam = (await diag(page)).world.cam;
  const dist = Math.hypot(...cam);
  // 青岛胶州湾大桥特写距原点约 8400；11 桥总览约 17000
  expect(dist, `深链应聚焦所选桥而非全国总览（cam=${cam}）`).toBeLessThan(12_000);
  expect(await page.evaluate(() => document.getElementById('sel-line').value)).toBe('bridge-2');
  expect(await page.evaluate(() => location.search)).toContain('bridge=2');
});

test('E20 标签避让：移动端上海 placed 不再塌缩到 2（v2.6.2）', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(3_000);
  const s = await page.evaluate(() => window.__lblDbg);
  // 修复前 390x844 上海 placed=2；碰撞盒改为屏幕像素后约 11
  expect(s.placed, `移动端应放下多个标签（实际 ${s.placed}/${s.cand}）`).toBeGreaterThan(5);
});
