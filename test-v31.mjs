// v3.1 回归：题目页内联提交面板的代码文本框不再被翻译模块误伤
//  根因：提交框 <textarea class="cfm-src"> 与题面「原文段落」共用 .cfm-src 类名，
//   ① 「仅翻译」模式 html[data-cfm-tr="only"] .cfm-src{display:none} 把文本框整个抹掉；
//   ② 重新翻译 / 清缓存时 $$('.cfm-src').forEach(remove('cfm-src')) 剥掉类名，
//      文本框缩成 44px 的一小条、字体变回 16px 普通体。
//  修：文本框独立类名 cfm-code；翻译侧所有 .cfm-src 选择器限定在 .problem-statement 内。
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PAGES = {
  '/problemset/problem/1/A': 'problem.html',
  '/contest/1900/problem/A': 'contest-problem.html',
  '/problemset/submit': 'submit-form.html',
  '/contest/1900/submit': 'submit-form.html'
};
const HEADER = '<div id="header"><div class="lang-chooser"><a href="/profile/tourist">tourist</a>' +
  '<a href="/logout">Logout</a></div></div>';
function rewrite(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"')
    .replace(/<body([^>]*)>/i, '<body$1>' + HEADER);
}
const posts = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      posts.push({ url: req.url, body });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h1 id="done">ok</h1></body></html>');
    });
    return;
  }
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname === '/images/codeforces-logo.png' || /^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(LOGO);
  }
  const f = PAGES[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8')));
});
const PORT = 8862;
const ORIGIN = 'http://127.0.0.1:' + PORT;
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true
});
const out = { checks: [] };
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
}

const probe = () => {
  const card = document.getElementById('cfmSubmitPanel');
  const ta = card ? card.querySelector('textarea') : null;
  const cs = ta ? getComputedStyle(ta) : null;
  const r = ta ? ta.getBoundingClientRect() : null;
  const form = card ? card.querySelector('form') : null;
  return {
    card: !!card,
    ta: !!ta,
    cls: ta ? ta.className : null,
    name: ta ? ta.getAttribute('name') : null,
    display: cs ? cs.display : null,
    visibility: cs ? cs.visibility : null,
    opacity: cs ? cs.opacity : null,
    h: r ? Math.round(r.height) : 0,
    w: r ? Math.round(r.width) : 0,
    minH: cs ? cs.minHeight : null,
    fontSize: cs ? cs.fontSize : null,
    mono: /mono|Consolas|Courier/i.test(cs ? cs.fontFamily : ''),
    mode: document.documentElement.getAttribute('data-cfm-tr'),
    imm: document.documentElement.classList.contains('cfm-imm'),
    srcTextarea: document.querySelectorAll('textarea.cfm-src').length,
    srcBlocks: document.querySelectorAll('.problem-statement .cfm-src').length,
    action: form ? form.getAttribute('action') : null
  };
};

async function open(url, w, h, mobile, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: !!mobile, hasTouch: !!mobile,
    colorScheme: opts.dark ? 'dark' : 'light'
  });
  await ctx.addInitScript(SCRIPT);
  if (opts.mode) {
    await ctx.addInitScript((m) => { try { localStorage.setItem('cfm:tr:mode', m); } catch (e) {} }, opts.mode);
  }
  if (opts.imm) {
    await ctx.addInitScript(() => { try { localStorage.setItem('cfm:tr:imm', '1'); } catch (e) {} });
  }
  await ctx.route('**/*', (r) => (r.request().url().includes('127.0.0.1:' + PORT) ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ORIGIN + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  return { ctx, page, errors };
}

// ── 1. 三种翻译模式 × 两种题目页路由：文本框必须始终可见 ─────────────────
for (const [tag, url] of [['题库', '/problemset/problem/1/A'], ['比赛', '/contest/1900/problem/A']]) {
  for (const mode of ['default', 'bi', 'only', 'orig']) {
    const { ctx, page, errors } = await open(url, 390, 844, true, mode === 'default' ? {} : { mode });
    const p = await page.evaluate(probe);
    const key = tag + '/' + mode;
    check(key + ' 面板存在', p.card, p);
    check(key + ' 文本框存在且是 name=source', p.ta && p.name === 'source', p);
    check(key + ' 独立类名 cfm-code', p.cls === 'cfm-code', p.cls);
    check(key + ' 不再叫 cfm-src', p.srcTextarea === 0, p.srcTextarea);
    check(key + ' display 不是 none', p.display && p.display !== 'none', p.display);
    check(key + ' 可见且高度 ≥180px', p.visibility === 'visible' && p.opacity === '1' && p.h >= 180, p.h);
    check(key + ' 宽度撑满（>250px）', p.w > 250, p.w);
    check(key + ' 等宽字体 12.5px', p.mono && p.fontSize === '12.5px', [p.mono, p.fontSize]);
    check(key + ' 无脚本报错', errors.length === 0, errors.slice(0, 2));
    await ctx.close();
  }
}

// ── 2. 「仅翻译」模式仍然真的会藏题面原文（证明规则没被改废） ────────────
{
  const { ctx, page } = await open('/problemset/problem/1/A', 390, 844, true, { mode: 'only' });
  const r = await page.evaluate(() => {
    const st = document.querySelector('.problem-statement');
    const fake = document.createElement('p');
    fake.className = 'cfm-src';
    fake.textContent = 'original statement';
    st.appendChild(fake);
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    return {
      mode: document.documentElement.getAttribute('data-cfm-tr'),
      srcDisplay: getComputedStyle(fake).display,
      taDisplay: getComputedStyle(ta).display,
      taH: Math.round(ta.getBoundingClientRect().height)
    };
  });
  check('仅翻译模式：题面原文被隐藏', r.mode === 'only' && r.srcDisplay === 'none', r);
  check('仅翻译模式：提交框仍然可见', r.taDisplay !== 'none' && r.taH >= 180, r);
  await ctx.close();
}

// ── 3. 沉浸模式下提交框不消失 ────────────────────────────────────────────
{
  const { ctx, page } = await open('/problemset/problem/1/A', 390, 844, true, { imm: true });
  const p = await page.evaluate(probe);
  check('沉浸模式已生效', p.imm, p.imm);
  check('沉浸模式提交框可见', p.display !== 'none' && p.h >= 180, [p.display, p.h]);
  await ctx.close();
}

// ── 4. 「重新翻译」走 force 清理：文本框类名/尺寸不能被剥掉 ───────────────
{
  const { ctx, page } = await open('/problemset/problem/1/A', 390, 844, true);
  const before = await page.evaluate(probe);
  await page.evaluate(() => {
    const st = document.querySelector('.problem-statement');
    const t = document.createElement('div');
    t.className = 'cfm-tr';
    t.textContent = '旧译文';
    st.appendChild(t);
  });
  const go = await page.$('#cfmTrGo');
  if (go) { await go.click(); await page.waitForTimeout(500); }
  const after = await page.evaluate(probe);
  check('重新翻译后仍是 cfm-code', after.cls === 'cfm-code', [before.cls, after.cls]);
  check('重新翻译后高度不缩水', after.h >= 180 && after.h === before.h, [before.h, after.h]);
  check('重新翻译后等宽字体仍在', after.mono && after.fontSize === '12.5px', [after.mono, after.fontSize]);
  // 防御性：即使有人写了全局 .cfm-src 清理，文本框也不该受影响
  const afterGlobalClean = await page.evaluate(() => {
    document.querySelectorAll('.cfm-src').forEach((n) => n.classList.remove('cfm-src'));
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    return { cls: ta.className, h: Math.round(ta.getBoundingClientRect().height),
      font: getComputedStyle(ta).fontFamily };
  });
  check('全局 .cfm-src 清理也伤不到文本框',
    afterGlobalClean.cls === 'cfm-code' && afterGlobalClean.h >= 180 && /mono/i.test(afterGlobalClean.font),
    afterGlobalClean);
  await ctx.close();
}

// ── 5. 桌面宽屏：min-height 260px，深色下背景与文字分离 ───────────────────
for (const dark of [false, true]) {
  const { ctx, page } = await open('/problemset/problem/1/A', 1440, 900, false, { dark });
  const p = await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    const cs = getComputedStyle(ta);
    return { h: Math.round(ta.getBoundingClientRect().height), minH: cs.minHeight,
      bg: cs.backgroundColor, fg: cs.color, display: cs.display };
  });
  check('桌面' + (dark ? '深色' : '浅色') + '：高度 ≥260px', p.h >= 260 && p.display !== 'none', p);
  check('桌面' + (dark ? '深色' : '浅色') + '：背景与文字色不同', p.bg !== p.fg, [p.bg, p.fg]);
  await ctx.close();
}

// ── 6. 提交功能没被改坏：POST 带 source，action 是绝对地址 ───────────────
{
  const { ctx, page, errors } = await open('/problemset/problem/1/A', 390, 844, true);
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = '#include <bits/stdc++.h>\nint main(){return 0;}';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();                       // 触发 kick()，先把官方表单的 hidden 字段准备好
  });
  await page.waitForTimeout(900);
  // 提交后页面会跳走，所以 action 必须在点击之前读
  const act = await page.evaluate(() => {
    const f = document.querySelector('#cfmSubmitPanel form');
    return f ? f.getAttribute('action') : null;
  });
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1500);
  const post = posts.filter((x) => /submit/.test(x.url)).pop();
  check('表单 action 为绝对地址', !!act && /^https?:\/\//.test(act), act);
  check('POST 打到 /problemset/submit', !!post && /\/problemset\/submit/.test(post.url), post && post.url);
  check('POST 携带 source 代码', !!post && /name="source"[\s\S]{0,200}bits\/stdc\+\+/.test(post.body),
    post && post.body.slice(0, 200));
  check('提交无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

// ── 7. 截图：仅翻译 / 默认 / 桌面 三种情况下的提交面板 ───────────────────
for (const [tag, opts, w, h, mobile] of [
  ['仅翻译', { mode: 'only' }, 390, 844, true],
  ['默认', {}, 390, 844, true],
  ['桌面', {}, 1440, 900, false]
]) {
  const { ctx, page } = await open('/problemset/problem/1/A', w, h, mobile, opts);
  await page.evaluate(() => {
    const c = document.getElementById('cfmSubmitPanel');
    if (c) c.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(ROOT, 'preview', '46-提交代码框-' + tag + '.png') });
  await ctx.close();
}

const failed = out.checks.filter((c) => !c.ok);
out.total = out.checks.length;
out.failed = failed.length;
out.errors = failed;
console.log(JSON.stringify(out, null, 2));
await browser.close();
server.close();
process.exit(failed.length ? 1 : 0);
