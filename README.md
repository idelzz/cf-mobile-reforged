# Codeforces Mobile · Reforged

**把 Codeforces 的移动端从零重画一遍。** 油猴脚本 + 浏览器扩展，同一份源码，当前版本 **v3.3.4**。

[安装](#安装) · [特性](#特性) · [截图](#截图) · [开发](#开发) · [更新日志](#更新日志)

[Greasy Fork](https://greasyfork.org/scripts/607920) · [GitHub Release v3.3.2](https://github.com/idelzz/cf-mobile-reforged/releases/tag/v3.3.4) · [油猴直装](https://raw.githubusercontent.com/idelzz/cf-mobile-reforged/main/cf-mobile-reforged.user.js) · [扩展 zip](https://github.com/idelzz/cf-mobile-reforged/releases/download/v3.3.4/cf-mobile-reforged-extension.zip)

![Codeforces Mobile · Reforged 截图总览](preview/banner.png)

Codeforces 的移动端不是响应式：它把 885px 的桌面站用 `viewport: initial-scale=0.01` 加 JS 缩放硬塞进手机屏幕，390px 屏上正文只有 6~7px；再叠 20 多个样式表、一堆 `!important` 和运行时注入的 `<style>`。这个项目不打补丁，而是**摘掉全部官方 CSS，从零画一套移动优先的界面**，桌面端则回到左 / 中 / 右三栏。

## 安装

### 油猴（手机 Edge / Chrome / Safari，推荐）

1. 安装 [Tampermonkey](https://www.tampermonkey.net/)。
2. 打开 **[Greasy Fork 安装页](https://greasyfork.org/scripts/607920)**，点「安装此脚本」。
   备用：直接打开 GitHub 的
   <https://raw.githubusercontent.com/idelzz/cf-mobile-reforged/main/cf-mobile-reforged.user.js>，
   或复制 [cf-mobile-reforged.user.js](cf-mobile-reforged.user.js) 全文，在 Tampermonkey 面板「+」里粘贴保存。
3. 打开 codeforces.com，左上角出现 ☰ 即生效。

### 浏览器扩展（Edge / Chrome 桌面版）

1. 解压 [cf-mobile-reforged-extension.zip](cf-mobile-reforged-extension.zip)（或直接用 `extension/` 目录）到固定位置。
2. `edge://extensions` 或 `chrome://extensions` → 打开「开发人员模式」→「加载解压缩的扩展」→ 选这个目录。
3. 扩展把 CSS 写进 manifest（首帧前生效），并用 `declarativeNetRequest` 在网络层拦掉 15 个官方样式表；页面到可用状态比油猴版更快。

> Edge for Android 目前不支持加载本地扩展，手机请用油猴版。

### 从源码构建

```bash
npm install
node .build/build.mjs   # 生成 cf-mobile-reforged.user.js + extension/
```

## 特性

| 页面 | 做了什么 |
| --- | --- |
| **题库 / 题单** | 100 题一页的表格重排成卡片；标签、难度色、通过人数、搜索框；窄屏不再横滑 |
| **题面** | 阅读工具栏：原文 / 双语 / 译文、沉浸模式、翻译；末尾有**内联提交面板**，粘贴代码直接交本题 |
| **榜单** | 回到原生表格，表头与表体逐列同一套对齐和 padding；取消冻结列，横滑时整表一起走；单击题目格直达提交 |
| **比赛** | 二级导航自动换行；题号回到左侧 34px 直角格（已通过绿、尝试未过橙），行首有状态色条；比赛列表 / 我的比赛窄屏一场一张卡 |
| **个人页** | hero 卡 + 数字条 + 自绘 rating 曲线 + 提交热力图 + 难度热力图，均支持按年筛选、悬停/点按查看当天过题 |
| **提交记录 / 源码** | 深色也能看清的代码块；源码弹层从底部升起 |

**框架**

- `document-start` 抢占首帧：剥离官方样式，并用 `MutationObserver` 拦住运行时注入的 `<style>`（保留 MathJax / 编辑器 / Turnstile 自己的样式）。
- 直角 Google / Material 语言：`#1a73e8`、`#202124`、`#dadce0`；Material Tabs 下划线；卡片 1px 描边、0 圆角。
- 自建顶栏（原版 Codeforces logo）+ 抽屉导航 + 回到顶部 FAB；导航按「最具体路径」高亮。
- 桌面端（≥1000px）左 / 中 / 右三栏**平铺**：整页只有一条浏览器滚动条，不做各列独立滚动。
- 深色模式全量适配，跟随系统或手动切换并记忆。

### 提交与 Cloudflare（v3.3 重点）

CF 现在把提交 / 登录放在 Cloudflare managed challenge 后面。v3.3 修掉了三个会让提交失败或“刷新后还是没切换”的问题：

- **先认页再接管**：有 `X-Csrf-Token` / `#pageContent` / `#body` 才是真正的 CF 页面；认出 Cloudflare 挑战页就整个脚本静默退出，绝不移除验证组件或注入自绘 UI。
- **题号字段按路由发**：题库 / acmsguru 用 `submittedProblemCode`（如 `1900A` / `100`），比赛 / gym / 小组用 `submittedProblemIndex`（如 `A`）。
- **内联提交**用隐藏 iframe 里的原生 form POST，并带上 `csrf_token` / `_tta` / `action`；遇到 Turnstile 时不硬发，改为把代码 / 题号 / 语言带入官方提交页。
- **show unofficial** 用顶层原生 POST（和 CF 自己点一样），提交前把目标状态写进 `sessionStorage`，刷新后读真实勾选状态对账：没生效就从新页面自动重试一次；第一次被 302 回主页会回到榜单再对账；两次都不行才就地提示。不会再出现「刷新了一下但状态没变，也没有解释」。

### 翻译

题面顶部工具栏里选择服务商：

| 服务商 | 需要的凭据 | 说明 |
| --- | --- | --- |
| 有道智云 | `appKey` + `appSecret` | v3 接口，签名在本地算（手写 SHA-256） |
| DeepL | Auth Key | 按结尾 `:fx` 自动选 `api-free` / `api` |
| DeepSeek / 任意 OpenAI 兼容网关 | API Key + Base URL + 模型名 | 批量 JSON 翻译，公式 / 代码用占位符保护 |

翻译结果按段落哈希缓存，同一题二次打开不再请求。公式（MathJax）、`sup/sub`、图片、代码块都会被占位符保护，不会被翻译破坏。

## 截图

上图一张拼图覆盖：题库、题面、内联提交、榜单、深色题面、比赛题目、桌面三栏。单独截图不再逐张维护，避免 README 被几十张历史图片淹没。

## 开发

```
.build/                 源码分片（构建脚本把它们拼成两个产物）
  00-head.js            头部元信息、工具函数、CSS 剥离、Cloudflare 认页
  10-style.css          全站样式
  20-app.js             主题、页面识别、外壳、各页适配器、提交逻辑
  30-translate.js       翻译子系统 + 启动编排
  build.mjs             构建 → cf-mobile-reforged.user.js / extension/
extension/              扩展产物（已被构建覆盖）
fixtures/               本地测试用的 CF 页面快照
preview/banner.png      发布用截图拼图
tools/                  重新生成截图 / 拼图的脚本
test-*.mjs              Playwright 回归
```

改代码只改 `.build/` 里的分片，然后构建、跑回归：

```bash
node .build/build.mjs
node test-v33.mjs       # 提交三连 + Cloudflare 挑战页 + show unofficial 对账
node test-v31.mjs       # 三种翻译模式 / 沉浸模式 / 提交代码框始终可见
node test-v30.mjs       # 榜单对齐 / show unofficial / 设置页滚动与头像
node test-extension.mjs # 真实加载扩展，验证 DNR 拦截与挑战页不被接管
```

<details>
<summary>全部回归脚本</summary>

```bash
node test-render.mjs       # 页面/主题渲染：溢出、遗留官方 CSS、MathJax
node test-interact.mjs     # 榜单点击、导航换行、头像、抽屉、翻译弹层
node test-translate.mjs    # mock 三个翻译服务商，校验签名与占位符
node test-v23.mjs          # 吸顶、表头、深色源码、比赛进度
node test-profile.mjs      # 个人页图表、热力图、年度筛选、桌面三栏
node test-v26.mjs          # logo、内联提交面板、样例行、右栏字号
node test-v28.mjs          # 角落通知、题号格、头像、比赛列表
node test-v29.mjs          # 左栏高亮、榜单原生对齐、我的比赛六列
node test-v30.mjs          # 50 条：榜单对齐 / show unofficial / 设置页
node test-v31.mjs          # 88 条：翻译模式 + 提交代码框
node test-v32.mjs          # 19 条：榜单开关 / 提交面板 / 通知空壳
node test-v33.mjs          # 67 条：挑战页、题号字段、Turnstile、Ace、开关对账
node test-extension.mjs    # Edge 无头加载真扩展
```

测试依赖 `playwright-core`，默认调用本机 Chrome，不需要额外下载浏览器。

</details>

## 已知限制

- 榜单在 ≤390px 下超长用户名会省略到 8.5em；题目 ≥9 题时整表横滑，**没有冻结列**（sticky 列与自动列宽容易压边，这是刻意取舍）。
- `Custom Invocation` 这类超长 tab 在手机上仍会独占一行。
- 比赛进度依赖 `contest.status`：未登录 / 未参加不显示。
- 抽屉 rating / 头像缓存 6 小时，热力图缓存 12 小时。
- 热力图基于最近 10000 次提交；更早的年份取决于接口是否返回。
- 难度热力图依赖 `user.status` 里的 `problem.rating`，远古 / 未定级题目显示为灰色。
- 个人页图表需要 CF API 可达；取不到会给一行提示，不阻塞页面。
- 内联提交依赖官方 Submit 页结构；CF 改版 / 抓到 Turnstile 时统一退到「已带入代码的官方提交页」。

## 更新日志

- **v3.3.4**：修复新版提交页 `.testResultBoxPrototype` 测试详情模板露出 `Time: ? ms / Verdict: ? / Participant's output ?`；`.tests-placeholder` 内不再提前包裹/加复制按钮。
- **v3.3.3**：补充 `@license MIT`，让 Greasy Fork 更新版本时能通过许可证校验（功能同 v3.3.2）。
- **v3.3.2**：修复 status 页面查看代码时测试详情模板的 `Time: ? ms / Input ? / 复制` 占位块直接露出；不再提前增强 CF 的隐藏测试模板与克隆体，避免重复复制按钮。
- **v3.3.1**：show unofficial 改为顶层原生 POST + 刷新后对账重试；修复隐藏 iframe 无法取消勾选、失败也刷新、302 回主页后不恢复的问题。已发布到 [Greasy Fork](https://greasyfork.org/scripts/607920) 与 [GitHub Releases](https://github.com/idelzz/cf-mobile-reforged/releases/tag/v3.3.4)。
- **v3.3.0**：Cloudflare 挑战页不再被接管；题库题号字段修正；Turnstile 提交改为带入官方页；提交页不再搬 DOM、不再重载 Turnstile；Ace / CodeMirror 同步修复。
- **v3.2.0**：CF 表单提交改 fetch 接管（已被 v3.3 替代）、csrf 自愈、通知空占位清理。
- 更早版本见 [Releases](https://github.com/idelzz/cf-mobile-reforged/releases)。

## License

MIT
