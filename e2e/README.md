# Metro 3D · 浏览器端 E2E 回归套件

针对单文件 3D 应用（`index.html`：Three.js 内联 + `METRO_DATA` 内联，约 2.7 MB）的
真实浏览器端回归测试。断言只依赖**可观测状态**——`window.__diag()`、DOM 文本与显隐、URL——
不触摸内部变量或 three.js 对象结构，因此渲染层重构不会误伤用例。

## 用例分组

- `core.spec.js`（E1–E20）：功能回归，桌面 + 移动双项目。
- `v264.spec.js`（E21–E35）：v2.6.4 审计修复回归——星图单段俯冲、相机距离限制、桥梁特写/总览、深链校验、Esc 输入框关闭、矮视口/窄桌面/移动端布局、OTA 版本比较与白名单、英文模式、标签画布内存与标注可见。
- `visual.spec.js`（V1–V4）：**语义级视觉回归**——截图回传浏览器解码后统计颜色多样性，
  判断「城市/星图确实渲染出内容、浅色主题光晕不失效、移动端全图适配且控件不被遮挡」。
  刻意不做 PNG 字节哈希/逐像素 diff：WebGL 在 CI 软件渲染与本地 GPU 间抗锯齿差异大，
  字节级对比会制造大量假阳性。V1–V4 判定的是**语义可见性**，能抓住整屏空白/全白/全黑这类真实回归。
  运行：`npx playwright test visual.spec.js`

## 快速开始

```bash
cd e2e
npm ci                                  # 或 npm install
npx playwright install chromium         # 首次需要（CI 用 --with-deps）

npm test                                # 离线跑仓库自带的 index.html（file://）
npm run test:headed                     # 带界面调试
```

默认 `baseURL` 是仓库根目录 `index.html` 的 `file://` 绝对路径，**无需任何本地服务器**。

### 指向线上站点

```bash
# Git Bash / macOS / Linux
BASE=https://xn--888-vw3e05fxyzc07e.cn:9006/web/metro3d/ npx playwright test

# PowerShell
$env:BASE='https://xn--888-vw3e05fxyzc07e.cn:9006/web/metro3d/'; npx playwright test

# CMD
set BASE=https://xn--888-vw3e05fxyzc07e.cn:9006/web/metro3d/ && npx playwright test
```

线上站点启用了 Service Worker，第二次导航可能命中缓存；排查「线上像旧版」时，
在 DevTools 里 Unregister service worker 再测，或直接用离线模式验证当前代码。

### 只跑某些用例

```bash
npx playwright test -g "E5"             # 单条
npx playwright test --project=chromium  # 只跑桌面（E1–E11、E13–E15、E17–E19、E21–E35）
npx playwright test --project=mobile    # 只跑移动端（E12、E16、E20）
```

## 两个 project

| project | 视口 | 覆盖用例 |
|---|---|---|
| `chromium` | 1440×900 桌面 | E1–E11、E13–E15、E17–E19、E21–E35（核心功能 + v2.6.4 回归） |
| `mobile` | 390×844，`isMobile` + touch | E12、E16、E20（移动端冒烟） |

用例标题里带 `E12`/`E16`/`E20` 的只在 mobile 跑，其余只在 chromium 跑（配置里用 `grep` / `grepInvert` 切分）。

## 用例清单与守护目标

| 用例 | 操作 | 断言 | 守护什么 |
|---|---|---|---|
| **E1 启动** | 加载页面 | `#app-ver` 以 `v` 开头；`__diag()` 含 `reduce`/`autoRotate`/`renders` 且 `renders > 0`；无 pageerror | 引擎/数据内联没坏、诊断钩子契约没变 |
| **E2 城市切换** | `#sel-city` → `beijing` | `#stat-line` 含「北京」，下拉值同步；仍为城市模式 | 切城后线网统计真的重算，不残留上一城 |
| **E3 搜索** | 输入「八达岭」→ 点首个 `.sr` | 结果 ≥1；约 0.6s 后 `#info-card.show` 且含「102」 | 搜索索引、跨城飞行、信息卡埋深渲染 |
| **E4 深度之最** | 点 `#btn-deeptop` → 点首行 | 面板 `.show`，≥10 行；首行含「八达岭」「-102」；点击后城市切到「京张」且信息卡显示 | 全国深埋榜 TOP20 计算 + 跨城直达复用 `searchGo` |
| **E5 星图** | 点 `#btn-nation` | `__diag().nation === true`；`#nation-time.show`；`#nt-stat` 匹配 `53 城 · 377 线 · 8180 站`；URL 含 `nation=1` | 星图进入、总统计口径、深链写入 |
| **E6 星图时间轴** | 滑杆设 1971 / 2010 | 统计分别为 `1 城 · 1 线 · 36 站` / `17 城 · 67 线 · 1493 站`；`nationYear` 跟随 | 按建成年份分桶的 55 年生长史与真实统计口径 |
| **E7 星图俯冲** | 先进北京 → 进星图 → 点上海星点 | 约 3s 后 `nation === false`，下拉含「上海」 | 星点 raycast 命中、俯冲→重建→开场扫入一条龙、下拉与 `state.cityId` 同步 |
| **E8 Esc 退出** | 星图内按 Escape | `nation === false`，`#nation-time` 隐藏 | 键盘退出路径与控件收尾（不留残影） |
| **E9 深链** | `?nation=1&year=1993`，等 8s | `nation === true`，时间轴控件可见 | 深链进星图 + 自动播放到 2026 不被 `syncUrl` 抹掉 |
| **E10 渲染健康** | 城市模式等 3s | `renders` 增长，`paused === false` | 渲染循环没死（空闲降帧可以，但不能停帧或误判暂停） |
| **E11 无静默崩溃** | 切城 → 搜索 → 深埋榜开合 → 星图进出 | 本次会话 `pageerror` / `console.error` / `__diag().errors` 全为空 | try/catch 吞掉的异常也要留证据，防「界面正常但功能已死」 |
| **E12 移动端冒烟** | 移动视口加载 → 关引导 → 展开视图面板 → 进星图 | 无横向溢出（`scrollWidth ≤ innerWidth + 2`）；`#btn-nation` 可点；`nation === true` | 移动端布局溢出、面板折叠后仍能进星图 |
| **E13 开场俯冲** | 加载后 12 次采样 `world.cam` | 全程距原点 > 150；落点距离在 0.5–1.5 倍线网尺度之间 | 相机不得先甩到原点再飞回（v2.6.0 修复回归） |
| **E14 标签避让** | 俯冲结束读 `__lblDbg` | `cand > 30`；`placed ≤ 140`；`hidden > 0`；`placed + hidden === cand` | 标签屏幕恒定尺寸 + 贪心避让计数自洽 |
| **E15 面板互斥** | 开站点列表 → 开深埋榜 → Esc → 开分享 | 列表不压控制面板；深埋榜不压标题/控制面板；分享打开时控制面板隐藏；Esc 都能关 | 桌面面板层叠与让位规则 |
| **E16 移动端抽屉** | 移动视口开列表 → 选站 | 抽屉选中后自动收起；信息卡可见；罗盘/浮钮先隐藏后恢复；无横向溢出 | 移动端抽屉与浮钮避让 |
| **E17 视角深链** | 载入 `?cam=300,200,300,-18,-10,58&rm=1` → 用地址栏链接刷新 | URL 保留原始 `cam`（不被启动期 `syncUrl` 改写成原点）；刷新前后相机一致（±15） | `&cam` 分享链接不失真（v2.6.1 修复回归） |
| **E18 GLB 导出** | 洛阳模式点 `#btn-glb` | 触发下载 `metro3d-luoyang-*.glb`，文件 > 10 KB | `window.THREE` 导出表完整、GLTFExporter 可跑通（v2.6.1 修复回归） |
| **E19 桥梁深链** | `?city=bridges&bridge=2&rm=1` | 相机距原点 < 12000（特写约 8400，总览约 17000）；下拉 `bridge-2`；URL 保留 `bridge=2` | 开场动画不得覆盖桥梁聚焦飞行（v2.6.2 修复回归） |
| **E20 移动端标签** | 390x844 上海等 3s | `__lblDbg.placed > 5`（修复前为 2） | 标签碰撞盒按屏幕像素计算（v2.6.2 修复回归） |
| **E21 星图单段俯冲** | 北京 → 星图 → 点上海 | 采集中任一帧 `anim.intro && anim.flying` 即为失败 | `nationEnterCity` 不得在扫入结束后二次飞行（v2.6.4） |
| **E22 距离限制恢复** | 上海 → 星图 → Esc → 切台中 | `limits.min < 300` 且 `camDist < 400` | 退出星图/切小城市后 OrbitControls 限制按新城市更新（v2.6.4） |
| **E23 桥梁特写** | `?city=bridges&bridge=10&rm=1` | `camDist < 160`，`limits.min < 40` | 桥梁特写不被全国总览 `minDistance` 夹远（v2.6.4） |
| **E24 桥梁总览** | `?city=bridges` → 下拉选「全部大桥」 | URL 无 `bridge=`，`camDist > 5000` | 「全部大桥 · 全国总览」可用（v2.6.4） |
| **E25 输入框 Esc** | 对比面板聚焦 `#cmp-a` / 图层 `#lp-era` / 标注 `#anno-name` 按 Esc | 三个弹层都关闭，标注按钮不 `.on` | 面板内下拉/输入框的 Esc 关闭路径（v2.6.4） |
| **E26 非法 line 深链** | `?city=shanghai&line=nonexistent` | 下拉回 `__all__`，URL 不含非法 line | 深链线路归属校验（v2.6.4） |
| **E27 跨城 bridge 深链** | `?city=shanghai&bridge=2` 后切桥梁专题 | 下拉 `bridge-0`，URL 不含 `bridge=2` | `__initBridge` 粘滞修复（v2.6.4） |
| **E28 年份同步** | `?year=2010` 开关时间轴/拖 2015；星图滑 2010 后 Esc | URL 随开关写入/移除、退出星图不残留 | `year` 与城市时间轴/星图双向同步（v2.6.4） |
| **E29 矮视口滚动** | 1440×600 打开控制面板 | `scrollHeight > clientHeight`；滚到底「夜景」完整可见 | 桌面控制面板矮视口可滚动（v2.6.4） |
| **E30 移动端对比面板** | 390×844 打开对比 | 与标题面板交集面积为 0 | 移动端对比面板不压顶部选择/搜索（v2.6.4） |
| **E31 窄桌面罗盘** | 900×700 打开站点列表 | 分享按钮中心 `elementFromPoint` 为 `btn-share` | 861–1000px 罗盘避让不挡分享按钮（v2.6.4） |
| **E32 OTA 安全** | `__otaTest.cmp` / `resolveUrl` | `v2.7.0 > v2.6.10`；外域 URL 为 null；官方 Pages URL 通过 | 语义化版本比较 + `?ota=` 白名单（v2.6.4） |
| **E33 英文模式** | `locale: en-US` 启动并点巡航 | `lang=en`、标题英文、`View Controls`、按钮无中文 | 英文 UI 不回退中文（v2.6.4） |
| **E34 标签画布** | 上海等 1.5s 读 `labels.canvasMB` | `< 150MB`（修复前 ~200MB） | 标签画布按文字宽度裁剪（v2.6.4） |
| **E35 标注标签** | 预置 localStorage 标注后进上海 | `labels.annoVisible > 0` | 我的标注标签真正显示（v2.6.4） |

## 关于等待

单文件应用启动要跑约 2.7 MB 内联脚本（Three.js + 8180 站数据），本机冷启动 2–4s，
再叠加「开场俯冲」相机动画约 4.5s 才稳定。因此：

- `boot()` 等的是 **`__diag()` 可用 + `#loading.hide`**（应用自己就绪的信号），
  而不是固定 sleep；随后关掉首次访问引导（`#tour-card` 会盖住全屏遮罩挡点击）。
- 能用 `page.waitForFunction` 轮询状态的（info-card 出现、`nation` 翻转）就轮询，
  不用固定 sleep。
- 用例里保留的固定等待只有两处是**产品行为本身决定的**：
  E4 的 2.5s（跨城飞行 + 信息卡）与 E9 的 8s（`year=1993` 深链自动播放到 2026 约 6s）。
- 星图俯冲（E7）不能直接拿 `__nationScreen()` 的第一次读数就点：进入星图后是
  「开场俯冲 1.6s → 飞向星图机位 1.1s」两段缓出动画，尾段相机只是沿视线推近、
  星点投影几乎不动，只看像素差会被误判成静止（随后星点被带走一百多像素 → 点空）。
  `waitStableViewportPoint()` 因此同时要求**相机连续 4 次采样静止**、投影互差 ≤ 3px、
  且坐标压在 canvas 上（不被时间轴面板挡住）才返回。用例开头还会发一个空
  `pointerdown` 冻结星图轨道漂移，否则永远达不到稳定窗口。

## 已知缺陷（如需登记，用这套写法）

如果用例暴露了应用的真实缺陷，**不要改应用**，用下面写法让套件保持绿色并留下证据：

```js
test('E13 xxx', async ({ page }) => {
  // KNOWN-BUG: 描述 + 实际 vs 期望
  test.fixme(true, 'KNOWN-BUG: ...');
  ...
});
```

## CI

`.github/workflows/ci.yml` 的 `e2e` job：跑完 4 项静态检查（`data/build.py --check`、
`data/check_data.py`、`data/check_html.py`、`data/check_errors.py`）之后，`npm ci` + `playwright install --with-deps
chromium` + `npx playwright test`。失败时上传 `e2e/test-results` 作为 artifact。