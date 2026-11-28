// 把 .build 下的分片拼成两个产物：
//   1) cf-mobile-reforged.user.js   油猴脚本（单文件，自带 CSS 注入）
//   2) extension/                   Chrome/Edge 插件（MV3，CSS 走 manifest、官方 CSS 走 DNR 拦截）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);

const read = (f) => fs.readFileSync(path.join(here, f), 'utf8').replace(/\r\n/g, '\n'); // 统一 LF
const head = read('00-head.js');
const css = read('10-style.css');
const app = read('20-app.js');
const tr = read('30-translate.js');

if (css.includes('`') || css.includes('${')) {
  console.error('CSS 里出现了反引号或 ${，会破坏模板字符串');
  process.exit(1);
}

const cssBlock = (body) =>
  '  /* ══════════════════════════════════════════════════════════════════════════\n' +
  '   *  CSS 主体（构建时注入，位于 .build/10-style.css）\n' +
  '   * ══════════════════════════════════════════════════════════════════════════ */\n' +
  '  const CSS = `\n' + body + '\n`;\n\n';

/* ---------- 1. 油猴脚本 ---------- */
const userscript =
  head.replace(/\s+$/, '') + '\n\n' +
  cssBlock(css.replace(/\s+$/, '')) +
  app.replace(/\s+$/, '') + '\n\n' +
  tr.replace(/\s+$/, '') + '\n';

const target = path.join(root, 'cf-mobile-reforged.user.js');
fs.writeFileSync(target, userscript);
console.log('built', path.basename(target), ':', userscript.length, 'bytes,', userscript.split('\n').length, 'lines');

/* ---------- 2. 浏览器插件 ---------- */
const EXT = path.join(root, 'extension');
fs.mkdirSync(EXT, { recursive: true });

const version = (head.match(/@version\s+([\d.]+)/) || [, '2.1.0'])[1];

// 油猴头部只对油猴有用，插件里换成注释留档
const bodyHeaderless = head
  .replace(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/, (m) => m.replace(/^\/\//gm, '// [油猴头部] '))
  .replace(/\s+$/, '');

// GM_xmlhttpRequest：插件里由 service worker 代发，绕过 CORS（content script 的 fetch 仍受 CORS 约束）
const SHIM = `/* ── 插件版前置垫片：把 GM_xmlhttpRequest 映射到 background 的 fetch ───────── */
(function () {
  if (typeof window.GM_xmlhttpRequest === 'function') return;
  const send = (msg) => new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (r) => {
        if (chrome.runtime.lastError || !r) { reject(new Error('扩展通信失败')); return; }
        resolve(r);
      });
    } catch (e) { reject(e); }
  });
  window.GM_xmlhttpRequest = function (o) {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return; done = true;
      o.ontimeout && o.ontimeout({});
    }, o.timeout || 30000);
    send({ type: 'cfm:fetch', url: o.url, method: o.method, headers: o.headers, body: o.data })
      .then((r) => {
        if (done) return;
        if (r && r.ok) { done = true; clearTimeout(timer); o.onload && o.onload({ status: r.status, responseText: r.text || '' }); }
        else { done = true; clearTimeout(timer); o.onerror && o.onerror({}); }
      })
      .catch(() => {
        if (done) return; done = true; clearTimeout(timer);
        o.onerror && o.onerror({});
      });
  };
})();

`;

// 插件版 CSS 由 manifest 注入，JS 里不再重复注入
const contentJs =
  SHIM +
  bodyHeaderless + '\n\n' +
  cssBlock('') +
  app.replace(/\s+$/, '') + '\n\n' +
  tr.replace(/\s+$/, '') + '\n';
fs.writeFileSync(path.join(EXT, 'content.js'), contentJs);
fs.writeFileSync(path.join(EXT, 'style.css'), css.replace(/\s+$/, '') + '\n');

const MATCHES = [
  '*://codeforces.com/*',
  '*://www.codeforces.com/*',
  '*://mirror.codeforces.com/*',
  '*://m1.codeforces.com/*',
  '*://m2.codeforces.com/*',
  '*://codeforc.es/*',
  '*://codeforces.ml/*'
];

const API_HOSTS = [
  '*://api.deepseek.com/*',
  '*://api-free.deepl.com/*',
  '*://api.deepl.com/*',
  '*://openapi.youdao.com/*'
];

// 官方这些样式表 100% 会被脚本剥掉，直接在网络层拦掉：少 15 个请求、少 ~150KB，
// 首帧就是我们的排版（列表里刻意不放编辑器/prettify/markitup 那些，避免污染提交页与博客编辑器）
const LEGACY_CSS = [
  '/css/style.css',
  '/css/clear.css',
  '/css/mobile.css',
  '/css/ttypography.css',
  '/css/problem-statement.css',
  '/css/second-level-menu.css',
  '/css/roundbox.css',
  '/css/datatable.css',
  '/css/table-form.css',
  '/css/topic.css',
  '/css/community.css',
  '/css/sidebar-menu.css',
  '/css/facebox.css',
  '/css/colorbox.css',
  '/css/jquery.jgrowl.css'
];

const rules = LEGACY_CSS.map((f, i) => ({
  id: i + 1,
  priority: 1,
  action: { type: 'block' },
  condition: { urlFilter: f, resourceTypes: ['stylesheet'] }
}));
fs.writeFileSync(path.join(EXT, 'rules.json'), JSON.stringify(rules, null, 2) + '\n');

const manifest = {
  manifest_version: 3,
  name: 'Codeforces Mobile · Reforged',
  version,
  description: '推翻 Codeforces 移动端：拦截官方样式表、直角 Google 风 UI、榜单单击直达、题面双语翻译（有道 / DeepL / DeepSeek）。',
  minimum_chrome_version: '105',
  content_scripts: [
    {
      matches: MATCHES,
      js: ['content.js'],
      css: ['style.css'],
      run_at: 'document_start',
      all_frames: false
    }
  ],
  background: { service_worker: 'background.js' },
  permissions: ['declarativeNetRequest'],
  host_permissions: MATCHES.concat(API_HOSTS),
  declarative_net_request: {
    rule_resources: [{ id: 'legacy-css', enabled: true, path: 'rules.json' }]
  }
};
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const background = `// 代 content script 发请求：MV3 里只有扩展自身（SW）发起的 fetch 不受 CORS 限制
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || msg.type !== 'cfm:fetch' || !msg.url) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  fetch(msg.url, {
    method: msg.method || 'GET',
    headers: msg.headers || {},
    body: msg.body == null ? undefined : msg.body,
    signal: ctrl.signal,
    credentials: 'omit',
    cache: 'no-store'
  })
    .then(async (r) => {
      clearTimeout(timer);
      const text = await r.text();
      respond({ ok: r.status >= 200 && r.status < 300, status: r.status, text });
    })
    .catch((e) => {
      clearTimeout(timer);
      respond({ ok: false, error: String((e && e.message) || e) });
    });
  return true;
});
`;
fs.writeFileSync(path.join(EXT, 'background.js'), background);

console.log('built extension/ :', ['manifest.json', 'content.js', 'style.css', 'background.js', 'rules.json']
  .map((f) => f + ' ' + fs.statSync(path.join(EXT, f)).size + 'B').join(', '));
