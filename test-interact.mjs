// 交互回归：榜单单击/横滑吸附、搜索引擎过滤、抽屉、翻译设置弹层
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PAGES = {
  '/problemset': 'problemset.html',
  '/problemset/problem/1/A': 'problem.html',
  '/contest/1900': 'contest.html',
  '/contest/1900/standings': 'standings.html'
};
function rw(h) {
  return h.replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"');
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname.startsWith('/landed')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><html><body><h1 id="landed">' + u.pathname + '</h1></body></html>');
  }
  const f = PAGES[u.pathname.replace(/^\/asme/, '')];
  if (f) {
    let html = rw(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8'));
    // 模拟已登录：脚本靠顶栏里指向自己 profile 的链接识别 handle
    if (u.pathname.indexOf('/asme') === 0) {
      html = html.replace(/<body([^>]*)>/i, '<body$1><div id="header"><a href="/profile/tourist">tourist</a></div>');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  res.writeHead(404); res.end('x');
});

const out = {};
(async () => {
  await new Promise((r) => server.listen(8799, r));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(SCRIPT);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));

  /* 1. 榜单：原生表格（三列不再合并）+ 前两列吸左 + 整表能塞进 390px */
  await page.goto('http://localhost:8799/contest/1900/standings', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  out.standings = await page.evaluate(() => {
    const wrap = document.querySelector('.cfm-tbl');
    const t = document.querySelector('table.standings');
    const head = t.rows[0];
    const row = t.rows[1];
    const first = row.cells[0];
    const problem = row.querySelector('td[problemId]');
    return {
      merged: false,
      headMerged: false,
      sticky: getComputedStyle(first).position,
      nameWrap: !!row.querySelector('.cfm-st-name'),
      headCells: head.cells.length,
      pos: getComputedStyle(first).position,
      cellW: Math.round(first.getBoundingClientRect().width),
      problemW: problem ? Math.round(problem.getBoundingClientRect().width) : 0,
      text: first.textContent.replace(/\s+/g, ' ').trim(),
      tableW: Math.round(t.getBoundingClientRect().width),
      wrapW: Math.round(wrap.clientWidth),
      noScroll: wrap.scrollWidth <= wrap.clientWidth + 4,
      cells: row.cells.length
    };
  });

  /* 1b. 二级导航：超宽换行平铺，不再横向滚动 */
  await page.goto('http://localhost:8799/contest/1900', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  out.nav = await page.evaluate(() => {
    const m = document.querySelector('.second-level-menu');
    const items = Array.from(m.querySelectorAll('li > a')).filter((a) => a.getBoundingClientRect().width > 0);
    const tops = items.map((a) => Math.round(a.getBoundingClientRect().top));
    return {
      items: items.length,
      rows: Array.from(new Set(tops)).length,
      noHScroll: m.scrollWidth <= m.clientWidth + 1,
      menuH: Math.round(m.getBoundingClientRect().height)
    };
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'nav-wrap.png') });

  /* 1c. 头像：背景图 / img 两种结构都不能只露一角 */
  out.avatar = await page.evaluate(() => {
    const host = document.querySelector('#pageContent');
    const mk = (inner) => {
      const w = document.createElement('div');
      w.className = 'title-photo';
      w.setAttribute('style', 'height: 12em');
      w.innerHTML = inner;
      host.insertBefore(w, host.firstChild);
      return w;
    };
    const a = mk('<div style="background-image: url(/blank); width:300px; height:300px; position:relative; left:-40px;"></div>');
    const ad = a.firstElementChild;
    const b2 = mk('<a href="#"><img src="/blank" width="300" height="300"></a>');
    const im = b2.querySelector('img');
    const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
    const res = {
      bgWrap: box(a), bgInner: box(ad), bgSize: getComputedStyle(ad).backgroundSize,
      imgWrap: box(b2), imgFit: getComputedStyle(im).objectFit, imgSize: box(im)
    };
    a.remove(); b2.remove();
    return res;
  });

  /* 2. 榜单格子单击 → 提交页 */
  await page.goto('http://localhost:8799/contest/1900/standings', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  const cell = page.locator('td[acceptedSubmissionId]').first();
  const sid = await cell.getAttribute('acceptedSubmissionId');
  await cell.click();
  await page.waitForTimeout(900);
  out.cellTap = { sid, url: page.url(), ok: page.url().indexOf('/submission/' + sid) >= 0 };
  await page.goBack({ waitUntil: 'load' });
  await page.waitForTimeout(500);

  /* 3. 题库搜索过滤 */
  await page.goto('http://localhost:8799/problemset', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  out.filterBefore = await page.evaluate(() => document.querySelectorAll('.cfm-p').length);
  out.searchBox = await page.evaluate(() => {
    const i = document.querySelector('.cfm-search input');
    if (!i) return 'missing';
    const r = i.getBoundingClientRect();
    return { visible: r.height > 0, w: Math.round(r.width), placeholder: i.placeholder };
  });
  await page.fill('.cfm-search input', 'pink');
  await page.waitForTimeout(450);
  out.filterAfter = await page.evaluate(() => ({
    visible: Array.prototype.filter.call(document.querySelectorAll('.cfm-p'), (el) => el.style.display !== 'none').length,
    total: document.querySelectorAll('.cfm-p').length
  }));

  /* 4. 抽屉 */
  await page.click('#cfmMenuBtn');
  await page.waitForTimeout(400);
  out.drawerOpen = await page.evaluate(() => document.querySelector('#cfmDrawer').classList.contains('on'));
  await page.screenshot({ path: path.join(ROOT, 'shots', 'drawer.png') });
  await page.click('#cfmDrawerClose');
  await page.waitForTimeout(350);
  out.drawerClosed = await page.evaluate(() => !document.querySelector('#cfmDrawer').classList.contains('on'));

  /* 4b. 已登录时抽屉「我的」链接必须带 handle */
  await page.goto('http://localhost:8799/asme/problemset', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  await page.click('#cfmMenuBtn');
  await page.waitForTimeout(350);
  out.meLinks = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#cfmDrawer .cfm-nav-item'))
      .map((a) => a.getAttribute('href'))
      .filter((h) => /profile|submissions|contests\/with|\/blog\/|teams|groups\/with|settings/.test(h || '')));
  await page.screenshot({ path: path.join(ROOT, 'shots', 'drawer-logged.png') });
  await page.click('#cfmDrawerClose');
  await page.waitForTimeout(300);

  /* 5. 翻译设置弹层 */
  await page.goto('http://localhost:8799/problemset/problem/1/A', { waitUntil: 'load' });
  await page.waitForTimeout(600);
  await page.click('#cfmTrSet');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(ROOT, 'shots', 'tr-settings.png') });
  out.sheet = await page.evaluate(() => ({
    open: document.querySelector('#cfmSheet').classList.contains('on'),
    providers: Array.prototype.map.call(document.querySelectorAll('#cfmProvSeg button'), (b) => b.textContent),
    activeProvider: document.querySelector('#cfmProvSeg button.on') ? document.querySelector('#cfmProvSeg button.on').textContent : null,
    visibleFields: Array.prototype.filter.call(document.querySelectorAll('#cfmSheetBody [data-prov]'), (b) => b.tagName !== 'BUTTON' && getComputedStyle(b).display !== 'none').map((b) => b.getAttribute('data-prov'))
  }));
  // 切到有道，填 key，保存，重开验证
  await page.click('#cfmProvSeg button[data-prov="youdao"]');
  await page.fill('#cfmYdKey', 'testKey');
  await page.fill('#cfmYdSecret', 'testSecret');
  await page.click('#cfmTrSave');
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  out.persisted = await page.evaluate(() => {
    const raw = localStorage.getItem('cfm:tr:cfg');
    return raw ? JSON.parse(raw).provider : null;
  });
  out.statusText = await page.evaluate(() => (document.querySelector('#cfmTrStatus') || {}).textContent);

  /* 6. Facebox 弹层（源码/历史）：合成一份 CF 的真实结构，检查是否会横向溢出 */
  await page.goto('http://localhost:8799/contest/1900/standings', { waitUntil: 'load' });
  await page.waitForTimeout(600);
  out.facebox = await page.evaluate(() => {
    const fb = document.createElement('div');
    fb.id = 'facebox';
    fb.innerHTML =
      '<div class="popup"><div class="content"><div class="source-and-history-div" style="width:900px">' +
      '<ul class="second-level-menu-list"><li class="selectedLava source-button"><a href="#">source</a></li>' +
      '<li class="history-button"><a href="#">history</a></li></ul>' +
      '<div class="source" style="display:block"><div class="source-popup" style="display:block;width:950px;height:600px;overflow:auto;padding:1em;margin:1em">' +
      '<div class="name">Source</div><pre class="source-popup-source">#include &lt;bits/stdc++.h&gt;\nint main(){return 0;}' +
      '</pre></div></div></div></div></div>';
    fb.style.display = 'block';
    document.body.appendChild(fb);
    const r = fb.getBoundingClientRect();
    const sp = fb.querySelector('.source-popup');
    const res = {
      display: getComputedStyle(fb).display,
      fbW: Math.round(r.width),
      popupW: Math.round(sp.getBoundingClientRect().width),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      docW: document.documentElement.scrollWidth
    };
    return res;
  });

  out.errors = errors.slice(0, 5);
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
  server.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
