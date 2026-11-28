Codeforces Mobile · Reforged（插件版 v3.3.4）
==============================================

一、安装（Edge / Chrome 桌面版，解压后加载）
  1. 把本文件夹解压到固定位置（不要删，浏览器是直接读这个目录的）
  2. 打开 edge://extensions 或 chrome://extensions
  3. 打开右下/左上的「开发人员模式」
  4. 点「加载解压缩的扩展」→ 选择本文件夹（含 manifest.json 的那一层）
  5. 打开 https://codeforces.com ，左上角出现 ☰ 即安装成功

  手机端：Edge for Android 目前不支持加载本地扩展，手机请用同目录的
  cf-mobile-reforged.user.js（Tampermonkey）。

二、这个版本比油猴版快在哪
  · manifest 里注册的 style.css 在首帧之前就生效，不用等 JS 跑起来
  · rules.json 用 declarativeNetRequest 在**网络层**拦掉 15 个官方样式表
    （style / ttypography / problem-statement / second-level-menu / roundbox /
     datatable / table-form / topic / community / sidebar-menu / facebox /
     colorbox / jgrowl / clear / mobile）——少 15 个请求、少约 150KB
  · 只拦「纯样式」的文件；prettify / markitup / autocomplete / datepick 这些
    编辑器用的样式表刻意放行，避免提交页和博客编辑器被搞坏
  · Cloudflare 的「正在进行安全验证」页不会被接管：脚本先认页，认不出真正的
    Codeforces 页面就静默退出，Turnstile 组件和它的样式原样保留

三、题面翻译
  题目页题面顶部有阅读工具栏：原文 / 双语 / 译文、沉浸模式、右侧设置。
  设置里选引擎并填 Key：
    · DeepSeek：https://api.deepseek.com  模型 deepseek-chat（任何 OpenAI 兼容网关都行）
    · DeepL：带 :fx 的是免费版（自动走 api-free）
    · 有道智云：填 appKey + appSecret
  请求由插件后台代发（background.js），不受 CORS 限制。

四、隐私
  API Key 与翻译缓存存在 codeforces.com 的 localStorage（键名 cfm:tr:*），
  只在本机、只发给所选的翻译服务，插件不含任何统计与远端上报。
