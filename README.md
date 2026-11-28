# Codeforces Mobile · Reforged

给 Codeforces 重写一套移动端 UI：油猴脚本 + 浏览器插件两版，同一份源码。

Codeforces 的移动端不是「响应式」，而是把 885px 的桌面站用 `viewport: initial-scale=0.01` 加 JS 缩放硬塞进手机屏幕——390px 的屏上正文只有 6~7px，再叠 20 多个样式表、一堆 `!important` 和运行时注入的 `<style>`。这个项目不再打补丁，而是**把官方 CSS 全部摘掉，从零画一套界面**。

![截图总览](preview/banner.png)

## 安装

### 油猴（手机 Edge / Chrome / Safari 都行）

1. 浏览器装 Tampermonkey
2. 打开安装地址（油猴会直接弹安装页）：
   <https://raw.githubusercontent.com/idelzz/cf-mobile-reforged/main/cf-mobile-reforged.user.js>
   （或复制 [cf-mobile-reforged.user.js](cf-mobile-reforged.user.js) 全文，在 Tampermonkey 面板「+」里粘贴保存）
3. 打开 codeforces.com，左上角出现 ☰ 即生效

### 插件（Edge / Chrome 桌面版）

1. 解压 [cf-mobile-reforged-extension.zip](cf-mobile-reforged-extension.zip)（或 `extension/` 目录）到固定目录
2. `edge://extensions` → 打开「开发人员模式」→「加载解压缩的扩展」→ 选这个目录
3. 插件版把 CSS 写进 manifest（首帧前生效），并用 `declarativeNetRequest` 在网络层拦掉 15 个官方样式表，少 15 个请求、少约 150KB，页面到可用状态比油猴版更快

> Edge for Android 目前不支持加载本地扩展，手机请用油猴版。

## 特性

**框架**

- `@run-at document-start` 抢占首帧：删 `link[rel=stylesheet]`、删 `<style>`，并用 `MutationObserver` 拦住运行时再注入的样式（MathJax 的样式表要留，否则公式会渲染两遍）
- 直角 Google / Material 语言：`#1a73e8`、`#202124`、`#dadce0`，Material Tabs 下划线，卡片一律 1px 描边、0 圆角
- 自建顶栏（左侧是**原版 Codeforces logo**，`/images/codeforces-logo.png`，按原版比例显示：手机 24px / 桌面 28px 高，深色下用 `invert + hue-rotate` 去掉白底）+ 抽屉导航 + 回到顶部 FAB，顶栏下滑自动收起（不再压住正文）。导航高亮按「最具体的那条路径」判定（完全命中 > 别名 > 整段前缀），`/contests/with/<handle>` 只亮「我的比赛」，不会再连带点亮「比赛」
- 桌面端（≥1000px）回归**左 / 中 / 右**三栏：左侧常驻导航、中间正文、右侧官方侧栏。三栏**平铺**，各列不做粘性吸顶、也没有自己的滚动条，整页只留浏览器那一条大滚动条（原来鼠标停在侧栏上滚不动正文）；手机仍是抽屉 + 单栏
- 深色模式全量适配，跟随系统 / 手动切换并记忆
- 官方外壳节点（`#header` / `#footer` / `.side-bell` …）直接摘出 DOM：这些节点挂着 CF 自己的定时器，`side-bell` 的 opacity 就是被它反复改的

**页面**

| 页面 | 做了什么 |
| --- | --- |
| 题库 / 题单 | 100 题一页的表格重排成卡片，标签、难度色、通过人数、搜索框 |
| 题面 | 阅读工具栏：双语 / 仅原文 / 仅译文、沉浸模式、翻译（有道 / DeepL / DeepSeek）；末尾有**内联提交面板**（粘贴代码 → 直接交本题） |
| 榜单 | **回到原生表格**：一个 cell 都不增不删，列宽交给浏览器（表头与每一行天然对齐）；**表头与表体逐列同一套 `text-align` / 左右内边距**（名次、总分、题目列居中，选手列左对齐）；**不做冻结列**，横滑时整表一起走；缺 cell 的行只在尾部补空格；隐藏 Hacks 列、名字省略号；桌面 `table-layout:fixed` + 前三列定量宽，题目列均分剩余宽度；单击直达提交（原来是双击或 Ctrl+左键） |
| 比赛 | 二级导航超出换行平铺；题目列表的题号回到**左侧小方块**（34px 直角格，已通过=绿底、尝试未过=橙底），行左侧另有与提交记录同款的 3px 状态色条；比赛列表（`/contests`）与「我的比赛」（`/contests/with/<handle>`）在窄屏都是「一场一张卡」，不再横滑、右侧不再被裁 |
| 个人页 | hero 卡 + 数字条 + 自绘 rating 曲线 + 提交热力图 + 难度热力图（见下） |
| 提交记录 / 源码 | 深色也能看清的代码块，源码弹层从底部升起 |

**「我的比赛」不再右边被裁**
`/contests/with/<handle>` 是六列（Contest / Start time / Rank / Solved / Rating change / New rating），CF 在 `th` 上写死了 `22em / 12em` 这类内联宽度，合计 700px+，窄屏只能横滑 —— 而滑动条被我们藏了，New rating 永远看不见。

- 列的含义**按表头文案**认（`data-k="contest|start|rank|solved|delta|rating"`），不靠列序，CF 以后调顺序也不会错
- 窄屏：一场一张卡（名字 / 时间 / `#2 AC 5 +26 → 3408`），零横滑
- 桌面：清掉 `th` 的内联宽度、`table-layout:auto` + 名字列 40%，六列一屏放得下

**v3.0 修掉的三个跳转 / 对齐问题**

- **榜单「show unofficial」不再跳主页**：这个开关是 `<form action="">` 的 POST，空 action 在带 `<base>` 或移动 WebView 上会被解析成站点根 `/`；而且表单里那个 `<input name="action" value="toggleShowUnofficial">` 会遮蔽 `form.action` 这个 IDL 属性，任何 `form.action = ...` 的修正都会静默失效。现在显式 `setAttribute('action', 当前页绝对地址)`，并且不再搬动这个表单的 DOM 位置（搬动会让 CF 的 `change` 绑定和表单序列化踩空），label / 勾选框也压回正常基线、保证点得到。（v3.2 起提交本身也改成 fetch 接管，见下）
- **`/settings/*` 不再每次跳进就落在页面底部**：浏览器把上一次的滚动位置恢复到结构几乎一样的设置子页，叠加初始化时搬动 `#pageContent` / 侧栏触发的滚动锚定，看起来就像「自动跳到底」。现在 document-start 就把该 history entry 的 `history.scrollRestoration` 设为 `manual`、整站 `overflow-anchor:none`，并在初始化窗口内把滚动锁在起始位置（有真实输入立刻撒手），`load` 之后再兜一次。
- **`/settings/general` 头像格子不再向下偏移 + 被截断**：CF 给 `.title-photo` 定了固定高度 + `overflow:hidden`，内层用负 `top/left` 把大图摆正；官方 CSS 被剥离后，行内 `<img>` 坐在文字基线上（下方多一段 descender）就往下偏，再被固定框裁掉下缘。现在脚本 `rebaseAvatar()` 把**所有** `.title-photo`（含设置页）统一重建成单层 `background-size:cover` 的背景层，CSS 也做等价兜底：固定方框 + 内层位移归零 + 图片 `block` 填满居中裁切。个人页 hero 仍是同一个盒子的 112px 宽版。

**官方角落通知不再是「页面里的一块」**

CF 用 `jquery.jgrowl` 弹「提交成功 / 系统公告 / 比赛提醒」，定位写在被我们剥离的 `jquery.jgrowl.css` 里（`body > div.jGrowl { position: fixed }`），于是它掉进正文流。现在接管为：

- 固定在**左下 / 右下角**（按官方的 `bottom-left` / `bottom-right` 类分边），宽 `min(58vw, 236px)`
- 深色**半透明**（84%）+ 磨砂 `backdrop-filter`，压住底下的字但还能看出内容
- `pointer-events: none` —— 完全不影响点击和滚动，关闭键一并收掉
- 容器一律提到 `body` 直接子级（祖先有 `transform` 会让 `fixed` 退化成本地定位）

**题面末尾的提交面板**

滚到题面底部就能直接交题，不用再点进 Submit 页：

- 字段不靠猜：打开面板附近时抓一次官方 Submit 页（同源 `fetch`，带 cookie），把它的 `csrf_token` / `action` / `tabSize` 等 hidden 字段和语言列表原样搬过来，题号按当前题覆盖（`submittedProblemIndex`，题库路由自动换成 `submittedProblemCode`）
- 语言选最近一次用过的那个（记在本地），Ctrl / ⌘ + Enter 快捷提交
- 没登录 / 抓不到表单时会退化成「去官方提交页」的链接，不会白屏
- 提交地址锁定为按当前路由拼出的目标并写成绝对 URL（抗 `<base>`）：官方表单里有个 `<input name="action">` 会遮蔽 `form.action` 这个 IDL 属性，任何 `form.action = ...` 都静默失效，所以一律用 `setAttribute`

**代码文本框不会再「不见了」（v3.1）**

这个坑是类名撞车：题面「原文段落」和提交面板的 `<textarea>` 都叫 `.cfm-src`。于是

- 切到**仅翻译**模式（该偏好会被记住）时，`html[data-cfm-tr="only"] .cfm-src { display:none }` 连文本框一起抹掉，`height/width` 直接归零；
- 点**重新翻译** / 清缓存时，`$$('.cfm-src').forEach(n => n.classList.remove('cfm-src'))` 把文本框的类名剥掉，它立刻失去 200px 的 `min-height` 和等宽字体，缩成 44px 的一小条。

现在文本框改用独立类名 `cfm-code`，翻译侧所有 `.cfm-src` 选择器都限定在 `.problem-statement` 内，提交面板另加 `display:block !important` 兜底。三种翻译模式、沉浸模式、重新翻译、桌面与深色下都验证过文本框保持 200/260px 与 12.5px 等宽字体，题面翻译的模式切换本身不受影响。

**CF 表单提交改为 fetch 接管，跳主页从机制上不可能发生（v3.2）**

用 curl 对 CF 服务端做过对照实验：同一个 session、完整 cookie 的 POST 返回 `302 → 本页`；而 csrf/session 对不上号的 POST（页面开太久是最常见场景，手机上页面挂后台半小时再回来点很正常）直接 `302 Location: /` —— **用户看到的主页不是 bug 打错了地址，而是 CF 校验失败后主动踢回**。原生表单提交拦不住这个跳转，所以：

- `show unofficial` 与题面内联提交面板的 `submit` 事件全部拦截，改 `fetch` 发送（multipart 与官方一致）
- 提交前刷新 csrf：优先页面全局 `Codeforces.getCsrfToken()`（Codeforces Better 同款取法），拿不到就重新 GET 页面从 HTML 里抓
- 发完只看落点：落到本页（合法）→ `location.reload()` 让开关生效；落到站点根（校验失败）→ **留在原地**，就地提示「登录会话可能过期」；提交成功 → 跳到 CF 302 指定的提交记录页
- fetch 本身失败（断网）才退回原生提交，与官方行为一致

**官方角落通知消失后不再留下空占位（v3.2）**

jGrowl 收拢通知的动画改的是 inline `style`，而我们覆盖了通知的 padding 等样式 —— 内容没了、框还在，角落一直悬着一个空壳。现在给通知容器挂了个只盯 `style`/子节点的观察器：没有文本、inline opacity 已到 0 或高度不足 6px 的空壳直接移除；一个可见通知都不剩时整个容器藏起，下一条通知插入时自动恢复。

**个人页的图表是重写的，不是换皮**

官方那张 rating 图按桌面比例画（canvas 拉满 1000px），手机上压成一条平线、日期标签互相叠；贡献热力图横向溢出、格子挤到 2px。这里整块接管：

- 数据走 CF API（`user.rating` / `user.status`），图形自己算坐标画 SVG
- 折线按段位着色，横向按容器宽度重排，纵向留 1200/1400/…/2400 的段位参考线
- 手指按住 / 鼠标滑过任一点，报出那场比赛：赛事名、日期、rating、增减
- **提交热力图**（绿色，GitHub 那套色阶）：CSS Grid 排周 × 天，格子大小随宽度自适应，分档用「自己的提交分布」取分位，点某天给出当日提交 / 通过数
- **Rating-Based Heatmap**：格子颜色 = 当天通过的**最难题**的难度色，用的是段位色的**浅色版**（`--rks-*`：浅灰 / 浅绿 / 浅青 / 浅蓝 / 浅紫 / 浅橙 / 浅红，深色模式再降一档饱和），整片铺开是柔和的色块而不是一墙高饱和色；鼠标悬停或点按弹出当日过题清单（题名可点、带难度）
- 两张图都支持按年筛选（`choose year`：最近 12 个月 / 最近半年 / 2025 / 2024 …），选择会记住
- 官方那两张图（canvas + 内联色块）整块删除，不再留空标题壳：按「图的画法」识别 —— canvas / 稠密 svg / 年头下拉（`choose year`）/ 40+ 个底色方块 / 标题文案，最内层优先删，再把只剩标题的空壳一起清掉。个人页控制台里 `cfmClean()` 可以手动再清一次

## 翻译

题面顶部的阅读工具栏里选服务商：

| 服务商 | 需要的凭据 | 说明 |
| --- | --- | --- |
| 有道智云 | `appKey` + `appSecret` | v3 接口，签名在本地算（手写 SHA-256） |
| DeepL | Auth Key | 按结尾 `:fx` 自动选 `api-free` / `api` |
| DeepSeek（或任意 OpenAI 兼容网关） | API Key + Base URL + 模型名 | 批量 JSON 翻译，公式/代码用占位符保护，不参与翻译 |

翻译结果按段落哈希缓存，同一道题二次打开不再发请求。公式（MathJax）、`sup/sub`、图片、代码块都会被占位符保护，不会被翻译破坏。

## 目录结构

```
.build/                 源码分片（构建脚本把它们拼成两个产物）
  00-head.js            头部元信息、工具函数、CSS 剥离
  10-style.css          全站样式
  20-app.js             主题、页面识别、外壳、各页适配器（含个人页图表）
  30-translate.js       翻译子系统 + 启动编排
  build.mjs             构建：→ cf-mobile-reforged.user.js / extension/
extension/              插件产物（已被构建覆盖）
fixtures/               本地测试用的 CF 页面快照
preview/                截图
test-*.mjs              Playwright 回归
```

改代码只改 `.build/` 里的分片，然后：

```bash
node .build/build.mjs      # 生成 .user.js + extension/
node test-render.mjs       # 16 个页面/主题组合：溢出、遗留官方 CSS、MathJax
node test-interact.mjs     # 榜单吸附、导航换行、头像、抽屉、翻译弹层
node test-translate.mjs    # mock 三个服务商，校验签名与占位符
node test-v23.mjs          # 吸顶、吸附表头、深色源码、比赛进度
node test-profile.mjs      # 个人页图表、难度热力图、年度筛选、官方图清除、桌面三栏（平铺无内滚动）、头像回退
node test-v26.mjs          # 顶栏 logo、内联提交面板（真发 multipart 表单）、样例行不闪、右栏字号、标签暗色
node test-v28.mjs          # 角落通知、题号方块、头像完整显示、logo 尺寸、比赛列表不截断、榜单逐行对齐
node test-v29.mjs          # 左栏高亮唯一、榜单原生对齐（含短行/横滑吸附）、「我的比赛」六列不截断
node test-v30.mjs          # 50 条：榜单表头表体同对齐/无冻结列、show unofficial 不跳主页（含 <base> 场景）、设置页不跳页底、设置页头像不偏不裁（含深色）
node test-v31.mjs          # 88 条：三种翻译模式/沉浸模式/重新翻译/桌面深浅色下提交代码框始终可见，题面翻译切换不受影响，真发 multipart 提交
node test-v32.mjs          # 19 条：真实 CF 页面快照上验证 show unofficial 与提交面板的 fetch 接管（含被 CF 踢回主页场景）、通知空占位清理
node test-extension.mjs    # Edge 无头加载真扩展，验证 DNR 拦截
```

测试依赖 `playwright-core`（`npm i`），用本机 Chrome 跑，不需要下载浏览器。

## 已知限制

- 榜单在 ≤390px 下超长用户名会省略到 8.5em；题目特别多（≥9 题）时整表横滑，**不再有冻结列**（横滑时名次/选手列会一起移走，这是 v3.0 起刻意的取舍：sticky 列与自动列宽差半像素就会互相压边）
- `Custom Invocation` 这类超长 tab 在手机上仍会独占一行
- 比赛进度依赖 `contest.status`：未登录 / 未参加不显示
- 抽屉里的 rating / 头像缓存 6 小时，热力图数据缓存 12 小时
- 头像框统一 88px 直角方框 + `object-fit: cover` 居中裁切（个人页 hero 桌面 112px）；`.title-photo` 里的图片/背景层都被脚本重建成单层，不受 CF 原版负偏移的影响
- 热力图基于最近 10000 次提交，超过这个量的远古日期会是空的；更早的年份要看年份下拉里有没有对应数据
- 难度热力图依赖 `user.status` 里的 `problem.rating`，远古/未定级题目会显示成灰色
- 个人页图表需要 CF API 可达；取不到会给一行提示，不阻塞页面
- 内联提交依赖官方 Submit 页的表单结构；CF 改版后如果取不到字段，会退回官方提交页
- 题面样例里官方那个行号小气泡（`.testCaseMarker`）被隐藏了：它的定位样式写在页面内联 `<style>` 里、被剥离后会变成普通块级元素顶开高度，指针扫过就被反复插入/删除（疯狂闪烁）；高亮本身是行背景色，不受影响

## License

MIT
