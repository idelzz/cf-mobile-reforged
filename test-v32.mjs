// v3.2 回归：CF 表单 POST 跳主页的根治 + 角落通知空占位清理
//  根因（curl 对照实验实锤）：CF 对校验失败的 POST（页面开太久 csrf/session 过期）
//  直接 302 Location: /，把用户踢回主页；合法 POST 则 302 回本页。
//  修：两个表单的 submit 全部 fetch 接管——提交前刷新 csrf（Codeforces.getCsrfToken
//  优先，Codeforces Better 同款），发完只看落点，绝不跟着导航到主页。
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PAGES = {
  '/contest/1900/standings': 'standings-real.html',
  '/problemset/problem/1/A': 'problem-real.html',
  '/contest/1900/submit': 'submit-form.html',
  '/problemset/submit': 'submit-form.html'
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
function standingsWithUnofficial() {
  return fs.readFileSync(path.join(ROOT, 'fixtures', 'standings-real.html'), 'utf8')
    .replace('name="showUnofficial" id="showUnofficial" type="checkbox"',
      'name="showUnofficial" id="showUnofficial" type="checkbox" checked')
    .replace('name="newShowUnofficialValue" value="true"',
      'name="newShowUnofficialValue" value="false"');
}
const HOME = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta name="X-Csrf-Token" content="tok-home"><title>Codeforces</title></head>' +
  '<body><div id="body"><div id="pageContent"><h1>Home</h1></div></div></body></html>';
const PORT = 8872;
const ORIGIN = 'http://127.0.0.1:' + PORT;
const posts = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      posts.push({ url: req.url, body });
      // 真实 CF 的 toggle POST 会回一张「勾选已切换」的 standings 页，
      // 不是一张 ok 页；脚本现在会读这张页确认切换真的生效。
      if (/\/standings/.test(req.url)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(rewrite(standingsWithUnofficial()));
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(rewrite('<html><body><h1>ok</h1></body></html>'));
    });
    return;
  }
  if (u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(HOME);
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
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true
});
const out = { checks: [] };
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
}
async function open(url, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true
  });
  await ctx.addInitScript(SCRIPT);
  if (opts.postMode === 'kicked') {
    // 模拟 CF 校验失败：所有 POST 302 到站点根（fetch 会跟随落到主页）
    await ctx.route('**/*', (r) => {
      const u = r.request().url();
      if (!u.startsWith(ORIGIN)) return r.abort();
      if (r.request().method() === 'POST') {
        return r.fulfill({ status: 302, headers: { Location: '/' } });
      }
      return r.continue();
    });
  } else {
    await ctx.route('**/*', (r) => r.request().url().startsWith(ORIGIN) ? r.continue() : r.abort());
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ORIGIN + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  return { ctx, page, errors };
}

/* ---- 1. show unofficial：fetch 接管，正常落点 → reload 留在本页 ─────────── */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  await page.evaluate(() => {
    window.__reloadProbe = 'alive';
    const form = document.querySelector('form.toggle-show-unofficial');
    form.querySelector('input[name="showUnofficial"]').checked = true;
    form.requestSubmit();                 // 走 submit 事件（与 CF 的 jQuery .submit() 同路径）
  });
  await page.waitForTimeout(1200);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    probe: window.__reloadProbe || null,  // reload 后为 null → 证明确实 reload 过
    csrf: (document.querySelector('form.toggle-show-unofficial input[name="csrf_token"]') || {}).value || ''
  }));
  const post = posts.find((p) => p.url.includes('/standings'));
  check('toggle：POST 打到 standings（fetch 发出）', !!post, posts.map((p) => p.url));
  // 原生表单：没有 enctype 时是 urlencoded，有 enctype 时是 multipart，两种都认
  const body = (post && post.body) || '';
  const hasField = (n) => new RegExp('(?:name="' + n + '"|(?:^|&)' + n + '=)').test(body);
  check('toggle：POST body 含 csrf/action/newShowUnofficialValue',
    !!post && hasField('csrf_token') && hasField('action') && hasField('newShowUnofficialValue') &&
    /toggleShowUnofficial/.test(body) && /true/.test(body), body.slice(0, 200));
  check('toggle：仍在 standings，没有跳主页', st.url === '/contest/1900/standings', st.url);
  check('toggle：发生了 reload（拦截后留在本页刷新）', st.probe === null, st.probe);
  check('toggle：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* ---- 2. show unofficial：CF 踢回主页场景（302 /）→ 不跟随，就地提示 ────── */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings', { postMode: 'kicked' });
  await page.evaluate(() => {
    const form = document.querySelector('form.toggle-show-unofficial');
    form.querySelector('input[name="showUnofficial"]').checked = true;
    form.requestSubmit();
  });
  await page.waitForTimeout(7000);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    tip: (document.querySelector('.cfm-uno-tip') || {}).textContent || null
  }));
  check('被踢场景：页面仍停在 standings（没有跟到主页）', st.url === '/contest/1900/standings', st.url);
  check('被踢场景：出现就地失效提示', /登录会话|过期/.test(st.tip || ''), st.tip);
  check('被踢场景：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* ---- 3. 提交面板：fetch multipart，成功后跳 CF 指定落点 ────────────────── */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/problemset/problem/1/A');
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = 'int main(){return 0;}';
    ta.focus();
  });
  await page.waitForTimeout(900);
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1600);
  const url = page.url();
  const post = posts.find((p) => p.url.includes('/submit'));
  check('提交：multipart POST 发出', !!post, posts.map((p) => p.url));
  check('提交：body 携带 source 代码', !!post && /name="source"[\s\S]{0,120}int main/.test(post.body), null);
  check('提交：跟随 CF 落点导航（未跳主页）',
    !/127\.0\.0\.1:8872\/$/.test(url) && !/\/(\?|$)/.test(url.replace('http://127.0.0.1:8872', '')) || url.includes('/submit'),
    url);
  check('提交：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* ---- 4. 提交面板：被踢场景（POST 302 /）→ 留在本页提示 ─────────────────── */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/problemset/problem/1/A', { postMode: 'kicked' });
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = 'int main(){return 0;}';
  });
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    panel: !!document.getElementById('cfmSubmitPanel'),
    msg: (document.querySelector('[data-cfm-msg]') || {}).textContent || null
  }));
  check('提交被踢：仍在题目页（面板还在）', st.url === '/problemset/problem/1/A' && st.panel, st.url);
  check('提交被踢：出现会话过期提示', /会话|过期|刷新/.test(st.msg || ''), st.msg);
  check('提交被踢：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* ---- 5. 角落通知：空壳与空容器清理 ────────────────────────────────────── */
{
  const { ctx, page } = await open('/contest/1900/standings');
  // 模拟 jGrowl 通知 → 内容被官方收拢（textContent 清空）→ 脚本应移除空壳并藏容器
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.className = 'jGrowl bottom-right';
    box.innerHTML = '<div class="jGrowl-notification"><div class="jGrowl-header">t</div>' +
      '<div class="jGrowl-message">m</div></div>';
    document.body.appendChild(box);
  });
  await page.waitForTimeout(500);
  const visible1 = await page.evaluate(() => {
    const box = document.querySelector('div.jGrowl');
    const d = getComputedStyle(box).display;
    return { display: d, empty: box.classList.contains('cfm-jg-empty'), n: box.querySelectorAll('.jGrowl-notification').length };
  });
  check('通知：有内容时容器可见且不标空', visible1.display !== 'none' && !visible1.empty && visible1.n === 1, visible1);
  await page.evaluate(() => {
    // 模拟官方「淡出收拢」后的状态：inline opacity 已到 0
    document.querySelector('.jGrowl-notification').style.opacity = '0';
  });
  await page.waitForTimeout(500);
  const visible2 = await page.evaluate(() => {
    const box = document.querySelector('div.jGrowl');
    return {
      gone: !box.querySelector('.jGrowl-notification'),
      hidden: getComputedStyle(box).display === 'none',
      marked: box.classList.contains('cfm-jg-empty')
    };
  });
  check('通知：空壳被移除', visible2.gone, visible2);
  check('通知：空容器不再占位（display:none）', visible2.hidden && visible2.marked, visible2);
  await page.evaluate(() => {
    const box = document.querySelector('div.jGrowl');
    const n = document.createElement('div');
    n.className = 'jGrowl-notification';
    n.innerHTML = '<div class="jGrowl-header">new</div><div class="jGrowl-message">hello</div>';
    box.appendChild(n);
  });
  await page.waitForTimeout(500);
  const visible3 = await page.evaluate(() => {
    const box = document.querySelector('div.jGrowl');
    return { display: getComputedStyle(box).display, marked: box.classList.contains('cfm-jg-empty') };
  });
  check('通知：新通知到达后容器自动恢复', visible3.display !== 'none' && !visible3.marked, visible3);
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
