// ==UserScript==
// @name         Codeforces Mobile · Reforged (CF 移动端重构)
// @name:zh-CN   Codeforces 移动端 · 重构版
// @namespace    https://github.com/idelzz/cf-mobile-reforged
// @license      MIT
// @version      3.3.3
// @description  推翻 Codeforces 原有移动端：剥离官方 CSS 与脚本注入样式、直角 Google 风格重设计、数据表重做、榜单双击改单击、题面中文翻译（有道 / DeepL / DeepSeek AI）+ 双语与沉浸模式、个人页 rating 曲线、提交热力图与难度热力图重绘（浅色难度色阶 + 年度筛选）、题面末尾内联提交面板（仅翻译 / 重新翻译都不会弄丢代码框）、比赛列表与「我的比赛」卡片化、榜单表头表体严格同对齐且取消冻结列、show unofficial 不再跳主页、设置页不再跳页底且头像居中、官方角落通知接管，桌面端左中右三栏平铺共用一个滚动条。为手机浏览器（Edge / Chrome / Safari）从头写的一套 UI。
// @author       CFM
// @match        https://codeforces.com/*
// @match        https://www.codeforces.com/*
// @match        https://mirror.codeforces.com/*
// @match        https://codeforces.ml/*
// @match        https://codeforc.es/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      openapi.youdao.com
// @connect      api-free.deepl.com
// @connect      api.deepl.com
// @connect      api.deepseek.com
// @connect      *
// @noframes
// ==/UserScript==

/*
 * ─────────────────────────────────────────────────────────────────────────────
 *  安装（手机 Edge + 油猴）
 * ─────────────────────────────────────────────────────────────────────────────
 *  · Edge for Android → 扩展 → 安装 Tampermonkey → 管理面板 → 「+」新建脚本
 *    → 全选删除模板 → 粘贴本文件 → Ctrl+S 保存。
 *  · 或把本文件放到任意 http(s) 地址，在 Tampermonkey 里「实用工具 → 从 URL 安装」。
 *  · 打开 codeforces.com 后：左上「☰」是导航，右上「☾」切主题；
 *    题目页题面顶部有「阅读工具栏」，可翻译、切双语/原文/译文、进沉浸模式。
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  这次做对了什么
 * ─────────────────────────────────────────────────────────────────────────────
 *  1. 官方 CSS 全量剥离：CF 的移动端不是响应式，而是把 885px 桌面站用
 *     viewport: initial-scale=0.01 + JS 缩放塞进屏幕（390px 屏上正文只有 6~7px），
 *     再叠加 20 多个样式表、一堆 !important 和 JS 注入的 <style>。
 *     本脚本直接从 document-start 开始移除所有 link[rel=stylesheet] 与 <style>，
 *     只保留 MathJax 注入的样式，UI 完全由自己接管 —— 不再有半透明残留、
 *     不再有「背景比元素大」的精灵图。
 *  2. 视觉语言换成 Google（Material）：直角、描边式卡片、#1a73e8 主色、
 *     灰色阶分隔、Tabs 用底部指示器而不是胶囊。
 *  3. 榜单格子是 <td problemId acceptedSubmissionId>，官方只绑了 dblclick 与
 *     ctrl+click —— 触屏上等于死键。这里改成单击直达提交页。
 *  4. 题面可翻译：按块提取文本（数学公式用占位符保真），支持有道 / DeepL /
 *     DeepSeek，三种显示模式（双语 / 仅原文 / 仅译文）+ 沉浸阅读。
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';

  /* ══════════════════════════════════════════════════════════════════════════
   *  0. 小工具
   * ══════════════════════════════════════════════════════════════════════════ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.prototype.slice.call(root.querySelectorAll(sel));

  const isTouch = (() => {
    try { return window.matchMedia('(hover: none), (pointer: coarse)').matches; }
    catch (e) { return 'ontouchstart' in window; }
  })();

  /** 极简存储层：优先油猴存储（跨站点可靠），退回 localStorage */
  const kv = {
    get(k, d) {
      try {
        if (typeof GM_getValue === 'function') {
          const v = GM_getValue('cfm:' + k);
          if (v !== undefined && v !== null) return v;
        }
      } catch (e) { /* ignore */ }
      try {
        const v = localStorage.getItem('cfm:' + k);
        return v === null ? d : v;
      } catch (e) { return d; }
    },
    set(k, v) {
      try { if (typeof GM_setValue === 'function') { GM_setValue('cfm:' + k, v); return; } } catch (e) { /* ignore */ }
      try { localStorage.setItem('cfm:' + k, v); } catch (e) { /* ignore */ }
    },
    del(k) {
      try { if (typeof GM_deleteValue === 'function') GM_deleteValue('cfm:' + k); } catch (e) { /* ignore */ }
      try { localStorage.removeItem('cfm:' + k); } catch (e) { /* ignore */ }
    }
  };

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /* ══════════════════════════════════════════════════════════════════════════
   *  0b. Cloudflare 安全验证页：一律不接管
   * ══════════════════════════════════════════════════════════════════════════
   * CF 现在把提交 / 登录放在 Cloudflare 的 managed challenge 后面。挑战页
   * 本身也是 codeforces.com 的 URL（/problemset/submit?__cf_chl_rt_tk=...），
   * 所以 @match 会把它一起命中。如果我们照常「删掉全部官方 <style>、把
   * 自绘的顶栏/抽屉插进 body」，云朵的验证组件会直接从页面上消失（实测截图），
   * 用户永远过不了验证，也拿不到 cf_clearance —— 之后所有 POST 都会被
   * CF 判定为机器人并 302 回主页。这正是「提交按钮转圈 / 退回主页」的根因。
   *
   * 因此 document-start 先认页：只有确认是真正的 CF 页面（有 X-Csrf-Token
   * 或 #pageContent / #body）才启动；认出挑战页则整个脚本静默退出。 */
  function isCloudflareChallengePage() {
    try {
      if (/[?&]__cf_chl_/.test(location.search)) return true;
      if (document.querySelector('meta[http-equiv="content-security-policy"][content*="challenges.cloudflare.com"]')) return true;
      if (document.querySelector('#challenge-stage, #cf-challenge-running, #challenge-body-text, #challenge-error-text')) return true;
      if (document.querySelector('script[src*="/cdn-cgi/challenge-platform/"][src*="orchestrate/chl_page"]')) return true;
      if (/Just a moment|请稍候|Verifying you are human|正在进行安全验证/i.test(document.title || '')) return true;
      if (document.querySelector('.main-wrapper .main-content') &&
        document.querySelector('body > .footer') &&
        !document.querySelector('meta[name="X-Csrf-Token"]') &&
        !document.querySelector('#pageContent')) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function isRealCodeforcesPage() {
    try {
      return !!(document.querySelector('meta[name="X-Csrf-Token"]') ||
        document.querySelector('#pageContent') || document.querySelector('#body'));
    } catch (e) { return false; }
  }

  /** 从 HTML 字符串造元素（只用于脚本内置的静态模板） */
  function h(html) {
    const t = document.createElement('template');
    t.innerHTML = String(html).trim();
    return t.content.firstElementChild;
  }

  const ICON = {
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    moon: '<path d="M20.5 14.4A8.6 8.6 0 1 1 9.6 3.5a6.9 6.9 0 0 0 10.9 10.9z"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.1M12 19.3v2.1M2.6 12h2.1M19.3 12h2.1M5.2 5.2l1.5 1.5M17.3 17.3l1.5 1.5M18.8 5.2l-1.5 1.5M6.7 17.3l-1.5 1.5"/>',
    home: '<path d="M4 10.6 12 4l8 6.6V20h-6v-6h-4v6H4z"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><rect x="3.4" y="5" width="2" height="2"/><rect x="3.4" y="11" width="2" height="2"/><rect x="3.4" y="17" width="2" height="2"/>',
    trophy: '<path d="M8 4h8v5.2a4 4 0 0 1-8 0z"/><path d="M8 5.2H5v1.9a3 3 0 0 0 3 3M16 5.2h3v1.9a3 3 0 0 1-3 3"/><path d="M12 13.4V17M9 20.5h6"/>',
    gym: '<path d="M6.4 7v10M3.8 9.2v5.6M17.6 7v10M20.2 9.2v5.6M6.4 12h11.2"/>',
    users: '<circle cx="9.2" cy="8.4" r="3.3"/><path d="M3.6 19.4a5.6 5.6 0 0 1 11.2 0"/><path d="M16 5.6a3.1 3.1 0 0 1 0 5.9M17.6 14.6a4.8 4.8 0 0 1 3 4.4"/>',
    chart: '<path d="M4 19.4V13M9.3 19.4V7.4M14.6 19.4v-4.6M20 19.4V4.6"/>',
    book: '<path d="M5 5.6A2.1 2.1 0 0 1 7.1 3.5H19v17H7.1A2.1 2.1 0 0 0 5 22.6z"/><path d="M5 18.4h14"/>',
    send: '<path d="M20.6 4 3.4 11l6.9 2.8L13.4 21z"/>',
    star: '<path d="m12 4.2 2.5 5.1 5.6.8-4.1 4 1 5.6-5-2.7-5 2.7 1-5.6-4.1-4 5.6-.8z"/>',
    gear: '<circle cx="12" cy="12" r="3.1"/><path d="M12 3.2v2.3M12 18.5v2.3M4.6 7.6l2 1.2M17.4 15.2l2 1.2M4.6 16.4l2-1.2M17.4 8.8l2-1.2"/>',
    chat: '<path d="M4 5.2h16v11.2H9.4L4 20.4z"/>',
    cal: '<rect x="4" y="5.2" width="16" height="15.4"/><path d="M8.4 3.2v4M15.6 3.2v4M4 10.4h16"/>',
    cap: '<path d="m3 9.2 9-4.2 9 4.2-9 4.2z"/><path d="M7.4 11.2v4.4c0 1.1 2.1 2 4.6 2s4.6-.9 4.6-2v-4.4"/>',
    code: '<path d="m9 8.2-4 3.8 4 3.8M15 8.2l4 3.8-4 3.8"/>',
    help: '<circle cx="12" cy="12" r="8.4"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.5v.4"/><circle cx="12" cy="16.8" r=".85" fill="currentColor" stroke="none"/>',
    user: '<circle cx="12" cy="8.2" r="3.5"/><path d="M5 20a7 7 0 0 1 14 0"/>',
    logout: '<path d="M15 4.2h3.6a1.2 1.2 0 0 1 1.2 1.2v13.2a1.2 1.2 0 0 1-1.2 1.2H15"/><path d="M10.4 8.4 6.8 12l3.6 3.6M6.8 12h9.4"/>',
    up: '<path d="M12 19V6M6 12l6-6 6 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    translate: '<path d="M4 5.5h7M7.5 5.5v1.6c0 3.2-1.9 5.8-4 7M5 9.4c.9 1.9 2.6 3.3 4.4 4"/><path d="m11.4 20 3.4-8.6 3.4 8.6M12.6 17.2h4.4"/>',
    fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    'fullscreen-exit': '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11"/><path d="M15.5 5.5h-11v11"/>',
    check: '<path d="m5 12.5 4.6 4.6L19 7.5"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M20 4.5V9h-4.5"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.2"/><path d="m15.4 15.4 4.2 4.2"/>'
  };

  function svg(name, size = 20) {
    const p = ICON[name];
    if (!p) return '';
    return '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + p + '</svg>';
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  1. 视口修复 —— 一切的前提
   * ══════════════════════════════════════════════════════════════════════════ */

  const VIEWPORT_GOOD = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=5, viewport-fit=cover, user-scalable=yes';

  function fixViewport() {
    if (!document.documentElement) return false;

    // CF 用 id="viewport" 的 meta，它的 JS 会调用 $('#viewport').attr('content', ...)
    // 把 id 摘掉后，那段按 900px 缩放的 adjustViewport() 就再也找不到目标。
    $$('meta#viewport').forEach((m) => {
      m.id = 'viewport-cf-legacy';
      if (!/initial-scale=1(?![\d.])/.test(m.getAttribute('content') || '')) {
        m.setAttribute('content', VIEWPORT_GOOD);
      }
    });

    let mine = $('meta[data-cfm-viewport]');
    if (!mine) {
      mine = document.createElement('meta');
      mine.name = 'viewport';
      mine.setAttribute('data-cfm-viewport', '1');
      const host = document.head || document.documentElement;
      if (!host) return false;
      host.appendChild(mine);
    }
    mine.setAttribute('content', VIEWPORT_GOOD);
    return true;
  }

  // 万一脚本比 CF 的 head 脚本执行得晚，用观察者兜住
  function guardViewport() {
    const obs = new MutationObserver(() => {
      const legacy = $('meta#viewport');
      if (legacy) legacy.id = 'viewport-cf-legacy';
      const mine = $('meta[data-cfm-viewport]');
      if (!mine || mine.getAttribute('content') !== VIEWPORT_GOOD) fixViewport();
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['content', 'id'] });
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  2. 剥离官方样式 —— 本脚本接管全部外观
   * ══════════════════════════════════════════════════════════════════════════ */

  /**
   * CF 的样式分三类，全部由我们接管：
   *   a) 24 个 <link rel=stylesheet>（style.css / mobile.css / second-level-menu.css ...
   *      —— 榜单里的「背景比元素大」就是 second-level-menu.css 的精灵图在作怪）
   *   b) 页面内联 <style>（markitup、facebox 补丁、资源表单等）
   *   c) JS 运行时注入的 <style>（mobile.css 里那句 html *{max-height:1000000px}）
   * 唯一要保留的是 MathJax 自己注入的样式：MathJax 2 注入的无 id <style> 里带 MJX_xxx / MathJax 字样
   * （丢了它，.MJX_Assistive_MathML 里那份 MathML 会当正文渲染出来 —— 就是「公式显示两遍」的原因）。
   */
  const STYLE_KEEP = /mjx-container|MJX|MathJax|turnstile|cf-turnstile|cf-chl|challenge-platform|challenges\.cloudflare|ace_editor|ace_gutter|ace_layer|ace_scroll|\.CodeMirror|cm-s-|monaco-editor/i;

  function isOurs(node) {
    return !!node && node.hasAttribute && node.hasAttribute('data-cfm');
  }
  /** Cloudflare / Turnstile 自己的节点（验证 iframe、隐藏 input、挑战容器）。
   *  这些节点和它们的 <style> 绝不能碰：删掉以后验证组件会直接消失，
   *  用户过不了 managed challenge，POST 就永远被踢回主页。 */
  function isCfOwned(node) {
    if (!node || !node.closest) return false;
    try {
      return !!node.closest('.cf-turnstile, #cf-chl-widget, [data-sitekey], #challenge-stage, #cf-challenge-running, #cf-chl-widget-response');
    } catch (e) { return false; }
  }
  function isMathJaxStyle(node) {
    if (!node) return false;
    if ((node.id || '').indexOf('MJX') === 0) return true;
    const txt = (node.textContent || '').slice(0, 500);
    return STYLE_KEEP.test(txt);
  }

  function stripOne(node) {
    if (!node || node.nodeType !== 1) return;
    if (isCfOwned(node)) return;
    const tag = node.nodeName;
    if (tag === 'LINK') {
      const rel = (node.getAttribute('rel') || '').toLowerCase();
      const href = node.getAttribute('href') || '';
      if (/challenges\.cloudflare\.com|\/cdn-cgi\/|turnstile/i.test(href)) return;
      // 编辑器的主题/布局 CSS 必须留：提交页的 Ace / CodeMirror 靠它撑高度，
      // 删掉以后 #editor 会变成 0 高，用户以为表单坏了。
      if (/\/js\/(?:ace|codemirror|monaco)\//i.test(href)) return;
      if (/(?:^|\/)(?:ace|codemirror|monaco|editor)[^/]*\.css(?:\?|$)/i.test(href)) return;
      if (rel.indexOf('stylesheet') >= 0 || rel.indexOf('preload') >= 0) {
        if (!isOurs(node)) node.remove();
      }
      return;
    }
    if (tag === 'STYLE') {
      if (isOurs(node) || isMathJaxStyle(node)) return;
      node.remove();
      return;
    }
    // <style> 也可能包在注释/模板里，这里不管；内嵌的逐个处理
    if (node.firstElementChild) {
      $$('link[rel], style', node).forEach(stripOne);
    }
  }

  function stripLegacyCSS(root) {
    const scope = root || document;
    if (scope.querySelectorAll) {
      $$('link[rel], style', scope).forEach(stripOne);
    }
  }

  /**
   * document-start 就跑一次，并持续盯着 head —— CF 的 JS 会在 load 之后
   * 继续 append 样式（wysiwyg、markitup、mobile hack），必须一直拦。
   */
  function watchLegacyCSS() {
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.nodeName === 'LINK' || n.nodeName === 'STYLE') stripOne(n);
          else if (n.querySelector && n.querySelector('style, link[rel]')) stripLegacyCSS(n);
        }
      }
    });
    const start = () => {
      const head = document.head || document.documentElement;
      if (!head) return false;
      obs.observe(head, { childList: true, subtree: true });
      return true;
    };
    if (!start()) {
      const t = setInterval(() => { if (start()) clearInterval(t); }, 10);
      setTimeout(() => clearInterval(t), 4000);
    }
  }
