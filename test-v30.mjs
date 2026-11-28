// v3.0 回归：
//  1) 榜单表头/表体横向对齐方式一致
//  2) 榜单不再固定（sticky）第一列
//  3) standings 的 show unofficial 不跳主页（含 <base href="/"> 的最坏情况）
//  4) /settings/* 跳进来不会落在页面底部
//  5) /settings/general 头像不向下偏移、不被截断
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));

const PAGES = {
  '/contest/1900/standings': 'standings.html',
  '/settings/general': 'settings.html',
  '/settings/social': 'settings.html',
  '/contests': 'contests.html',
  '/profile/idealize': 'profile.html'
};
const HEADER = '<div id="header"><div class="lang-chooser"><a href="/profile/idealize">idealize</a>' +
  '<a href="/logout">Logout</a></div></div>';

function rewrite(html, base) {
  let s = html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"')
    .replace(/<body([^>]*)>/i, '<body$1>' + HEADER);
  // 模拟真实站点可能存在的 <base href="/">：空 action 会被解析到站点根（主页）
  if (base) s = s.replace(/<head([^>]*)>/i, '<head$1><base href="/">');
  return s;
}

const posts = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (req.method === 'POST') {
    posts.push({ url: req.url, body: req.headers['content-type'] || '' });
    // 返回榜单页（模拟 CF 302 之后的最终页面），不真的跳主页
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', 'standings.html'), 'utf8'), false));
  }
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname === '/images/codeforces-logo.png' || /^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(LOGO);
  }
  const f = PAGES[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8'), false));
});
await new Promise((r) => server.listen(8877, r));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true
});

const ORIGIN = 'http://127.0.0.1:8877';
async function open(url, w, h, mobile, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: !!mobile, hasTouch: !!mobile,
    colorScheme: opts.dark ? 'dark' : 'light'
  });
  await ctx.addInitScript(SCRIPT);
  if (opts.base) {
    // 用一个额外的 init script 在文档最早期插 <base>（DOM 还没有 head 时用 MutationObserver 兜）
    await ctx.addInitScript(() => {
      const put = () => {
        if (!document.head || document.querySelector('base[data-test]')) return;
        const b = document.createElement('base');
        b.setAttribute('data-test', '1');
        b.href = '/';
        document.head.insertBefore(b, document.head.firstChild);
      };
      put();
      new MutationObserver(put).observe(document.documentElement || document, { childList: true, subtree: true });
    });
  }
  await ctx.route('**/*', (r) => (r.request().url().includes('127.0.0.1:8877') ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ORIGIN + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  return { ctx, page, errors };
}

const out = { checks: [] };
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
}

// ── 1+2. 榜单：表头/表体对齐一致 + 无冻结列 ────────────────────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/contest/1900/standings', w, h, m);
  const r = await page.evaluate(() => {
    const t = document.querySelector('table.standings');
    if (!t) return { none: true };
    const rows = Array.from(t.rows);
    const vis = (c) => getComputedStyle(c).display !== 'none';
    const head = rows[0];
    const body = rows.find((row, i) => i > 0 && Array.from(row.cells).filter(vis).length === Array.from(head.cells).filter(vis).length);
    const alignBad = [];
    const stickyBad = [];
    let visibleHead = 0;
    for (let i = 0; i < head.cells.length; i++) {
      const th = head.cells[i];
      const td = body && body.cells[i];
      if (!th || !vis(th)) continue;
      visibleHead++;
      if (!td) continue;
      const a = getComputedStyle(th), b = getComputedStyle(td);
      if (a.textAlign !== b.textAlign || a.paddingLeft !== b.paddingLeft || a.paddingRight !== b.paddingRight) {
        alignBad.push({ i, th: a.textAlign, td: b.textAlign, thPad: a.paddingLeft + '/' + a.paddingRight, tdPad: b.paddingLeft + '/' + b.paddingRight });
      }
      // 冻结列特征是 sticky + 非 auto 的 left
      if ((a.position === 'sticky' && a.left !== 'auto') || (b.position === 'sticky' && b.left !== 'auto')) {
        stickyBad.push({ i, thPos: a.position, thLeft: a.left, tdPos: b.position, tdLeft: b.left });
      }
    }
    // 逐行 left 对齐（v2.9 的老断言， regression 保护）
    const xs = (row) => Array.from(row.cells).filter(vis).map((c) => Math.round(c.getBoundingClientRect().left));
    const hx = xs(head);
    const mismatch = rows.slice(1).filter((row) => {
      const x = xs(row);
      return x.length !== hx.length || x.some((v, i) => Math.abs(v - hx[i]) > 1);
    }).length;
    return {
      alignBad, stickyBad, visibleHead, mismatch,
      headTextAlign: Array.from(head.cells).filter(vis).map((c) => getComputedStyle(c).textAlign),
      bodyTextAlign: body ? Array.from(body.cells).filter(vis).map((c) => getComputedStyle(c).textAlign) : [],
      docW: document.documentElement.scrollWidth, win: window.innerWidth
    };
  });
  out['st_' + tag] = r;
  out['st_' + tag].errors = errors;
  check('表头/表体对齐一致 ' + tag, r.alignBad && r.alignBad.length === 0, JSON.stringify(r.alignBad));
  check('表头与表体 textAlign 逐列相同 ' + tag,
    r.headTextAlign && r.bodyTextAlign && r.headTextAlign.join(',') === r.bodyTextAlign.join(','),
    (r.headTextAlign || []).join(',') + ' vs ' + (r.bodyTextAlign || []).join(','));
  check('第一列不再固定 ' + tag, r.stickyBad && r.stickyBad.length === 0, JSON.stringify(r.stickyBad));
  check('榜单逐行 left 对齐 ' + tag, r.mismatch === 0, '错位行 ' + r.mismatch);
  check('榜单不撑破页面 ' + tag, r.docW <= r.win + 1, `docW=${r.docW} win=${r.win}`);
  check('无脚本报错 ' + tag, errors.length === 0, errors.join('|'));
  await page.evaluate(() => { const t = document.querySelector('table.standings'); if (t) t.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', `44-榜单-${tag === 'm' ? '手机' : '桌面'}.png`) });
  await ctx.close();
}

// ── 3. show unofficial：显式 action + 点击后回到榜单，不跳主页 ──────────────
for (const withBase of [false, true]) {
  const { ctx, page, errors } = await open('/contest/1900/standings', 390, 844, true, { base: withBase });
  const before = await page.evaluate(() => {
    const f = document.querySelector('form.toggle-show-unofficial');
    if (!f) return { none: true };
    const lab = f.querySelector('label[for="showUnofficial"]');
    const cb = f.querySelector('input[name="showUnofficial"]');
    return {
      action: f.getAttribute('action'),
      method: f.getAttribute('method'),
      hasBase: !!document.querySelector('base'),
      labelHit: (() => {
        if (!lab) return null;
        const r = lab.getBoundingClientRect();
        const el = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
        return el ? (el.tagName + (el.closest('a') ? '<A href=' + el.closest('a').getAttribute('href') + '>' : '')) : null;
      })(),
      cbBox: cb ? [Math.round(cb.getBoundingClientRect().width), Math.round(cb.getBoundingClientRect().height)] : null
    };
  });
  const tag = withBase ? 'base' : 'normal';
  out['uno_' + tag] = before;
  check('show unofficial action 为当前页绝对地址 ' + tag,
    before.action === ORIGIN + '/contest/1900/standings', String(before.action));
  check('show unofficial 仍是 POST ' + tag, before.method === 'post', String(before.method));
  check('label 可点（未被顶栏/链接盖住）' + tag,
    before.labelHit && before.labelHit.indexOf('<A href=') < 0, String(before.labelHit));

  // 模拟 CF 的 change 处理器（fixture 里的官方 <script> 已被测试重写剥离）
  await page.evaluate(() => {
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.addEventListener('change', () => f.submit());
  });
  posts.length = 0;
  await page.click('label[for="showUnofficial"]', { force: true });
  await page.waitForTimeout(700);
  const after = { posts: posts.slice(), url: page.url() };
  out['uno_' + tag + '_after'] = after;
  check('点击后 POST 到榜单页而非主页 ' + tag,
    after.posts.length >= 1 && after.posts.every((p) => p.url === '/contest/1900/standings'),
    JSON.stringify(after.posts));
  check('点击后 URL 仍在榜单 ' + tag,
    after.url.indexOf('/contest/1900/standings') >= 0 && after.url !== ORIGIN + '/',
    after.url);
  out['uno_' + tag + '_after'].errors = errors;
  await ctx.close();
}

// ── 4+5. settings：不跳页底 + 头像不偏不裁 ────────────────────────────────
for (const [tag, url, w, h, m] of [
  ['m', '/settings/general', 390, 844, true],
  ['d', '/settings/general', 1440, 900, false],
  ['social', '/settings/social', 390, 844, true],
  ['dark', '/settings/general', 390, 844, true]
]) {
  const { ctx, page, errors } = await open(url, w, h, m, { dark: tag === 'dark' });
  const r = await page.evaluate(() => {
    const box = document.querySelector('.title-photo');
    let ava = null;
    if (box) {
      const br = box.getBoundingClientRect();
      const inner = box.querySelector('.cfm-ava-img') || box.querySelector('img') || box.querySelector('div');
      const ir = inner ? inner.getBoundingClientRect() : null;
      ava = {
        box: [Math.round(br.width), Math.round(br.height)],
        inner: ir ? [Math.round(ir.width), Math.round(ir.height)] : null,
        dx: ir ? Math.round(ir.left - br.left) : null,
        dy: ir ? Math.round(ir.top - br.top) : null,
        overflows: ir ? (ir.bottom > br.bottom + 1 || ir.right > br.right + 1) : null,
        overflow: getComputedStyle(box).overflow,
        rebased: !!box.querySelector('.cfm-ava-img'),
        innerDisplay: inner ? getComputedStyle(inner).display : null
      };
    }
    return {
      scrollY: Math.round(window.scrollY),
      scrollRestoration: (() => { try { return history.scrollRestoration; } catch (e) { return 'n/a'; } })(),
      scrollH: document.documentElement.scrollHeight,
      winH: window.innerHeight,
      ava,
      docW: document.documentElement.scrollWidth, win: window.innerWidth
    };
  });
  out['set_' + tag] = r;
  out['set_' + tag].errors = errors;
  check('settings 不跳页底 ' + tag, r.scrollY === 0, 'scrollY=' + r.scrollY);
  check('settings 关闭自动滚动恢复 ' + tag, r.scrollRestoration === 'manual', String(r.scrollRestoration));
  check('头像统一重建为背景层 ' + tag, r.ava && r.ava.rebased, JSON.stringify(r.ava));
  check('头像不向下偏移 ' + tag, r.ava && Math.abs(r.ava.dy) <= 3 && Math.abs(r.ava.dx) <= 3,
    `dx=${r.ava && r.ava.dx} dy=${r.ava && r.ava.dy}`);
  check('头像不被截断 ' + tag, r.ava && !r.ava.overflows && r.ava.overflow === 'hidden',
    `overflows=${r.ava && r.ava.overflows} overflow=${r.ava && r.ava.overflow}`);
  check('settings 不撑破页面 ' + tag, r.docW <= r.win + 1, `docW=${r.docW} win=${r.win}`);
  check('无脚本报错 ' + tag, errors.length === 0, errors.join('|'));
  await page.screenshot({ path: path.join(ROOT, 'preview', `45-设置页-${tag}.png`) });
  await ctx.close();
}

const bad = out.checks.filter((c) => !c.ok);
console.log(JSON.stringify({ total: out.checks.length, failed: bad.length, bad, checks: out.checks }, null, 1));
await browser.close();
server.close();
