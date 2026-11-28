// 插件版验收：真加载未打包扩展 → 内容脚本注入、manifest CSS 生效、DNR 拦截官方样式表且不误伤
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const EXT = path.join(ROOT, 'extension');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'cfm-ext-'));
const PORT = 8821;
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

// 复制一份扩展，把匹配范围扩到 localhost 才能本地验收
for (const f of fs.readdirSync(EXT)) fs.copyFileSync(path.join(EXT, f), path.join(TMP, f));
const mf = JSON.parse(fs.readFileSync(path.join(TMP, 'manifest.json'), 'utf8'));
mf.content_scripts[0].matches = ['*://localhost/*', '*://127.0.0.1/*'];
mf.host_permissions = Array.from(new Set(mf.host_permissions.concat(['*://localhost/*'])));
fs.writeFileSync(path.join(TMP, 'manifest.json'), JSON.stringify(mf, null, 2));

const DECOY = 'html body{background:#ff0000 !important;font-size:10px !important;font-family:monospace !important}';
const CHALLENGE = '<!DOCTYPE html><html lang="zh-cn"><head><meta charset="utf-8">' +
  '<meta http-equiv="content-security-policy" content="default-src \'none\'; script-src https://challenges.cloudflare.com">' +
  '<title>请稍候…</title><style id="cf-chl-style">.cf-turnstile{display:block;min-height:65px}</style></head>' +
  '<body><div class="main-wrapper"><div class="main-content"><h2>正在进行安全验证</h2>' +
  '<div class="cf-turnstile" data-sitekey="test-site-key"><div id="cf-chl-widget">请验证您是真人</div></div>' +
  '<div class="footer"><div class="footer-inner"><span>Ray ID: test</span></div></div>' +
  '</div></div></body></html>';
const served = { legacy: 0, editor: 0 };

function page(file) {
  return fs.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi,
      '<link rel="stylesheet" href="/s/26451/css/style.css">'
      + '<link rel="stylesheet" href="/s/26451/css/prettify.css">')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"');
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname.endsWith('/css/style.css')) {
    served.legacy++;
    res.writeHead(200, { 'Content-Type': 'text/css' });
    return res.end(DECOY);
  }
  if (u.pathname.endsWith('/css/prettify.css')) {
    served.editor++;
    res.writeHead(200, { 'Content-Type': 'text/css' });
    return res.end('.zzz-marker{color:#123456}');
  }
  if (u.pathname === '/challenge') {
    res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(CHALLENGE);
  }
  const map = { '/problemset': 'problemset.html', '/problemset/problem/1/A': 'problem.html', '/contest/1900': 'contest.html' };
  const f = map[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page(f));
});
await new Promise((r) => server.listen(PORT, r));

const out = {};
const ctx = await chromium.launchPersistentContext(path.join(TMP, 'profile'), {
  executablePath: EDGE,
  headless: true,
  ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
  args: [
    '--disable-gpu',
    '--disable-extensions-except=' + TMP,
    '--load-extension=' + TMP
  ],
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2
});

const p = await ctx.newPage();
const errors = [];
const blocked = [];
p.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
p.on('requestfailed', (r) => {
  if (r.url().indexOf('/css/') >= 0) blocked.push({ tail: r.url().split('/').slice(-1)[0], err: (r.failure() || {}).errorText });
});

await p.goto('http://localhost:' + PORT + '/problemset', { waitUntil: 'load' });
await p.waitForTimeout(1200);

out.page = await p.evaluate(() => {
  const cs = (el, k) => (el ? getComputedStyle(el)[k] : null);
  return {
    bar: !!document.querySelector('.cfm-bar'),
    title: (document.querySelector('#cfmBarTitle') || {}).textContent,
    bodyBg: cs(document.body, 'backgroundColor'),
    bodyFont: cs(document.body, 'fontSize'),
    ff: (cs(document.body, 'fontFamily') || '').slice(0, 22),
    cards: document.querySelectorAll('.cfm-p').length,
    legacyLinks: document.querySelectorAll('link[rel~="stylesheet"]').length,
    search: !!document.querySelector('.cfm-search input'),
    themeBtn: !!document.querySelector('#cfmThemeBtn')
  };
});
out.dnr = { blocked, served };
out.errors = errors;

await p.screenshot({ path: path.join(ROOT, 'shots', 'ext-problemset.png') });

// 题面页：工具栏 + 无横向溢出
await p.goto('http://localhost:' + PORT + '/problemset/problem/1/A', { waitUntil: 'load' });
await p.waitForTimeout(900);
out.problem = await p.evaluate(() => ({
  readbar: !!document.querySelector('.cfm-readbar'),
  segs: Array.from(document.querySelectorAll('.cfm-readbar [data-tr-mode]')).map((b) => b.textContent),
  legacyStyles: Array.from(document.querySelectorAll('style')).filter((s) => !s.hasAttribute('data-cfm')).length,
  docW: document.documentElement.scrollWidth,
  vw: window.innerWidth
}));

// 比赛页：题目表重做
await p.goto('http://localhost:' + PORT + '/contest/1900', { waitUntil: 'load' });
await p.waitForTimeout(800);
out.contest = await p.evaluate(() => {
  const tr = document.querySelector('table.problems tr');
  const cs = tr ? getComputedStyle(tr) : null;
  const notice = document.querySelector('table.problems .notice');
  return {
    rows: document.querySelectorAll('table.problems tr').length,
    rowDisplay: cs ? cs.display : null,
    noticeFont: notice ? getComputedStyle(notice).fontSize : null,
    noticePos: notice ? getComputedStyle(notice).position : null
  };
});

// Cloudflare 挑战页：插件不能注入自绘 UI，也不能删掉验证组件
await p.goto('http://localhost:' + PORT + '/challenge', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(1000);
out.challenge = await p.evaluate(() => ({
  bar: !!document.querySelector('.cfm-bar'),
  drawer: !!document.querySelector('.cfm-drawer'),
  widget: !!document.querySelector('.cf-turnstile'),
  style: (document.querySelector('#cf-chl-style') || {}).textContent || '',
  htmlClass: document.documentElement.getAttribute('data-cfm-scheme')
}));
out.challengeOk = !out.challenge.bar && !out.challenge.drawer && out.challenge.widget && !out.challenge.htmlClass;

console.log(JSON.stringify(out, null, 1));
await ctx.close();
server.close();
