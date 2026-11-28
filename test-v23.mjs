// v2.3 回归：导航不吸顶 / 头像居中 / 抽屉 rating / 深色代码块 / 表头吸附 / 比赛题目进度
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const MAP = {
  '/profile/tourist': 'profile.html',
  '/contest/1900': 'contest.html',
  '/contest/1900/problem/A': 'contest-problem.html',
  '/contest/1900/standings': 'standings.html'
};

const rw = (h) => h
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"');

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(GIF);
  }
  if (u.pathname === '/avatar.svg') {
    // 300x400 竖图：上下两条色带 + 正中一个圆，用来验证「居中裁切、不是只露一角」
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">' +
      '<rect width="300" height="400" fill="#dfe6ef"/>' +
      '<rect width="300" height="70" fill="#1a73e8"/>' +
      '<rect y="330" width="300" height="70" fill="#d93025"/>' +
      '<circle cx="150" cy="200" r="78" fill="#f9ab00"/>' +
      '<text x="150" y="215" font-size="44" text-anchor="middle" fill="#202124">ME</text></svg>');
  }
  // v2.4：抽屉头像的第一个候选是同源 /userpic/<uid>/avatar/<file>
  if (u.pathname.indexOf('/userpic/') === 0) {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(GIF);
  }
  const f = MAP[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  let html = rw(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8'));
  // ?me=1 → 模拟已登录（脚本靠顶栏里指向自己 profile 的链接识别 handle）
  if (u.searchParams.has('me')) {
    html = html.replace(/<body([^>]*)>/i, '<body$1><div id="header"><a href="/profile/tourist">tourist</a></div>');
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

const out = {};

(async () => {
  await new Promise((r) => server.listen(8851, r));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true
  });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(SCRIPT);

  // 模拟 CF API（脚本里的 gmRequest 在测试环境退化成 fetch，会被 route 拦下）
  await ctx.route('**/api/user.info*', (route) => route.fulfill({
    status: 200, headers: CORS, body: JSON.stringify({
      status: 'OK',
      result: [{
        handle: 'tourist', rating: 3408, maxRating: 4009, rank: 'legendary grandmaster',
        avatar: 'https://userpic.codeforces.org/422/avatar/2b5dbe87f0d859a2.jpg',
        titlePhoto: 'https://userpic.codeforces.org/422/title/50a270ed4a722867.jpg'
      }]
    })
  }));
  await ctx.route('**/api/contest.status*', (route) => route.fulfill({
    status: 200, headers: CORS, body: JSON.stringify({
      status: 'OK',
      result: [
        { problem: { index: 'A' }, verdict: 'OK' },
        { problem: { index: 'B' }, verdict: 'WRONG_ANSWER' },
        { problem: { index: 'C' }, verdict: 'OK' }
      ]
    })
  }));

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));

  /* 1. 二级导航不再吸顶 */
  await page.goto('http://localhost:8851/contest/1900?me=1', { waitUntil: 'load' });
  await page.waitForTimeout(900);
  out.nav = await page.evaluate(() => {
    const m = document.querySelector('.second-level-menu');
    const cs = getComputedStyle(m);
    return { position: cs.position, top: cs.top, h: Math.round(m.getBoundingClientRect().height) };
  });

  /* 6a. 比赛题目列表：已通过 / 尝试过 */
  out.contestList = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('table.problems tr'));
    return {
      ok: document.querySelectorAll('table.problems td.id a.cfm-has-ok').length,
      try: document.querySelectorAll('table.problems td.id a.cfm-has-try').length,
      chips: Array.from(document.querySelectorAll('table.problems .cfm-pstat')).map((e) => e.textContent),
      rows: rows.length
    };
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'contest-status.png') });

  /* 1b. 顶栏下滑自动收起 */
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.waitForTimeout(400);
  out.barHidden = await page.evaluate(() => {
    const b = document.querySelector('.cfm-bar');
    return { hidden: b.classList.contains('is-hidden'), bottom: Math.round(b.getBoundingClientRect().bottom) };
  });
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.waitForTimeout(400);
  out.barShown = await page.evaluate(() => {
    const b = document.querySelector('.cfm-bar');
    return { hidden: b.classList.contains('is-hidden'), top: Math.round(b.getBoundingClientRect().top) };
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  /* 5. 榜单表头首格吸附顶部 */
  await page.goto('http://localhost:8851/contest/1900/standings', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  out.standings = await page.evaluate(async () => {
    const wrap = document.querySelector('.cfm-tbl');
    const th = document.querySelector('table.standings th.cfm-st-user-th');
    const th2 = document.querySelector('table.standings').rows[0].cells[2];
    wrap.style.maxHeight = '220px';
    wrap.style.overflowY = 'auto';
    wrap.scrollTop = 160;
    await new Promise((r) => setTimeout(r, 250));
    const wr = wrap.getBoundingClientRect();
    return {
      pos: getComputedStyle(th).position,
      left: getComputedStyle(th).left,
      deltaTop: Math.round(th.getBoundingClientRect().top - wr.top),
      deltaTop2: Math.round(th2.getBoundingClientRect().top - wr.top),
      scrollTop: wrap.scrollTop
    };
  });

  /* 3. 抽屉：头像 / rating / 颜色 / 可点 */
  await page.goto('http://localhost:8851/profile/tourist', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  await page.click('#cfmMenuBtn');
  await page.waitForTimeout(500);
  out.drawer = await page.evaluate(() => {
    const id = document.querySelector('.cfm-drawer-id');
    const avaImg = document.querySelector('#cfmAva img');
    const name = document.getElementById('cfmDrawerName');
    const sub = document.getElementById('cfmDrawerSub');
    return {
      tag: id ? id.tagName : null,
      href: id ? id.getAttribute('href') : null,
      avatar: avaImg ? avaImg.getAttribute('src') : null,
      nameText: name ? name.textContent : null,
      nameClass: name ? name.className : null,
      nameColor: name ? getComputedStyle(name).color : null,
      sub: sub ? sub.textContent : null
    };
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'drawer-user.png') });
  await page.click('#cfmDrawerClose');
  await page.waitForTimeout(300);

  /* 2. 个人页头像：居中、完整 */
  out.avatar = await page.evaluate(() => {
    const box = document.querySelector('.title-photo');
    const inner = box && box.querySelector('.cfm-ava-img');
    const r = box.getBoundingClientRect();
    const ir = inner ? inner.getBoundingClientRect() : null;
    const cs = inner ? getComputedStyle(inner) : null;
    return {
      exists: !!inner,
      legacyChildren: box ? box.children.length : -1,
      box: [Math.round(r.width), Math.round(r.height)],
      inner: ir ? [Math.round(ir.width), Math.round(ir.height)] : null,
      offset: ir ? [Math.round(ir.left - r.left), Math.round(ir.top - r.top)] : null,
      size: cs ? cs.backgroundSize : null,
      pos: cs ? cs.backgroundPosition : null,
      img: cs ? cs.backgroundImage.slice(0, 80) : null
    };
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'profile-avatar.png') });

  /* 4. 深色下查看他人代码 */
  await page.goto('http://localhost:8851/contest/1900?me=1', { waitUntil: 'load' });
  await page.waitForTimeout(700);
  out.darkCode = await page.evaluate(() => {
    document.documentElement.dataset.cfmScheme = 'dark';
    const fb = document.createElement('div');
    fb.id = 'facebox';
    fb.style.display = 'block';
    // 贴近 CF 真实结构：source-popup + prettify 的 linenums（相邻行自带 #eee 底色）
    fb.innerHTML =
      '<div class="popup"><div class="content">' +
        '<div class="source-popup" style="width:950px;height:600px;background:#ffffff">' +
          '<div class="source-popup-header"><span class="name">C++17 (GCC 7-32)</span></div>' +
          '<pre class="prettyprint" style="background:#f8f8f8"><ol class="linenums">' +
            '<li class="L0"><span class="com">// hello</span></li>' +
            '<li class="L1"><span class="kwd">int</span> <span class="pln">main</span>() {</li>' +
            '<li class="L2">  <span class="kwd">return</span> <span class="lit">0</span>;</li>' +
            '<li class="L3"><span class="str">"x"</span>;</li>' +
            '</ol></pre>' +
        '</div>' +
      '</div></div>';
    document.body.appendChild(fb);
    const popup = fb.querySelector('.source-popup');
    const pre = fb.querySelector('pre');
    const kwd = fb.querySelector('.kwd');
    const rgb = (s) => (s.match(/\d+/g) || []).map(Number);
    const lum = (c) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const preBg = rgb(getComputedStyle(pre).backgroundColor);
    const preFg = rgb(getComputedStyle(pre).color);
    const kwdFg = rgb(getComputedStyle(kwd).color);
    const popupBg = rgb(getComputedStyle(popup).backgroundColor);
    const contrast = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
      return Math.round(((hi + 0.05) / (lo + 0.05)) * 10) / 10;
    };
    const liBg = Array.from(fb.querySelectorAll('ol.linenums li')).map((li) => getComputedStyle(li).backgroundColor);
    const res = {
      popupBg, preBg, preFg, kwdFg,
      textContrast: contrast(preFg, preBg),
      kwdContrast: contrast(kwdFg, preBg),
      popupContrast: contrast(preFg, popupBg),
      liBg
    };
    window.__fb = fb;
    return res;
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'dark-source.png') });
  await page.evaluate(() => { const f = window.__fb; if (f) f.remove(); document.documentElement.dataset.cfmScheme = 'light'; });

  /* 6b. 题目页徽标 */
  await page.goto('http://localhost:8851/contest/1900/problem/A?me=1', { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  out.problemPage = await page.evaluate(() => {
    const chip = document.querySelector('.problem-statement .header .cfm-pstat');
    return { chip: chip ? chip.textContent : null, cls: chip ? chip.className : null };
  });
  await page.screenshot({ path: path.join(ROOT, 'shots', 'problem-status.png') });

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
  server.close();
})();
