// v2.4 回归：个人页图表重制（rating 曲线 / 提交热力图）+ 抽屉头像缩略图
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');

const AVATAR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">' +
  '<rect width="300" height="400" fill="#dfe6ef"/>' +
  '<rect width="300" height="70" fill="#1a73e8"/>' +
  '<rect y="330" width="300" height="70" fill="#d93025"/>' +
  '<circle cx="150" cy="200" r="78" fill="#f9ab00"/>' +
  '<text x="150" y="215" font-size="44" text-anchor="middle" fill="#202124">ME</text></svg>';

const AVATAR_PATH = '/userpic/422/avatar/2b5dbe87f0d859a2.jpg';
let avatarHits = 0;
let breakAvatar = false;

const rw = (h) => h
  .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"');

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'));
  }
  if (u.pathname === '/avatar.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(AVATAR_SVG);
  }
  if (decodeURIComponent(u.pathname) === AVATAR_PATH) {
    avatarHits += 1;
    if (breakAvatar) { res.writeHead(404); return res.end('nope'); }
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(AVATAR_SVG);
  }
  if (u.pathname !== '/profile/tourist') { res.writeHead(404); return res.end('x'); }
  let html = rw(fs.readFileSync(path.join(ROOT, 'fixtures', 'profile.html'), 'utf8'));
  if (u.searchParams.has('me')) {
    html = html.replace(/<body([^>]*)>/i, '<body$1><div id="header"><a href="/profile/tourist">tourist</a></div>');
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

/* ---- 造数据：40 场 rating + 近 300 天提交 ---- */
const now = Date.now();
const rating = [];
let r = 2050;
for (let i = 0; i < 40; i++) {
  const old = r;
  r += Math.round(Math.sin(i / 2.6) * 90 + 26);
  rating.push({
    contestId: 1000 + i,
    contestName: 'Codeforces Round ' + (1000 + i) + ' (Div. 2)',
    rank: 10 + ((i * 37) % 900),
    ratingUpdateTimeSeconds: Math.round((now - (40 - i) * 95 * 86400000) / 1000),
    oldRating: old,
    newRating: r
  });
}

const status = [];
for (let d = 0; d < 300; d++) {
  const n = d % 7 === 0 ? 0 : (d % 5 === 0 ? 11 : (d % 3) + 1);
  for (let k = 0; k < n; k++) {
    status.push({
      creationTimeSeconds: Math.round((now - d * 86400000 - k * 600000) / 1000),
      verdict: k < Math.ceil(n / 2) ? 'OK' : 'WRONG_ANSWER',
      problem: { index: String.fromCharCode(65 + (k % 5)) }
    });
  }
}
status.push({ creationTimeSeconds: Math.round(now / 1000) - 3600, verdict: 'OK', problem: { index: 'A' } });

const out = {};

async function main() {
  await new Promise((res) => server.listen(8852, res));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true
  });

  const mk = async (w, h, mobile) => {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile
    });
    await ctx.addInitScript(SCRIPT);
    // 外网一律掐断：头像候选地址里有 CDN，本地测试不能真去连（会拖到 load 超时）
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith('http://localhost:8852')) return route.continue();
      return route.abort();
    });
    await ctx.route('**/api/user.info*', (route) => route.fulfill({
      status: 200, headers: CORS, body: JSON.stringify({
        status: 'OK',
        result: [{
          handle: 'tourist', rating: 3408, maxRating: 4009, contribution: 110,
          rank: 'legendary grandmaster',
          avatar: 'https://userpic.codeforces.org/422/avatar/2b5dbe87f0d859a2.jpg',
          titlePhoto: 'https://userpic.codeforces.org/422/title/50a270ed4a722867.jpg',
          registrationTimeSeconds: 1265987288
        }]
      })
    }));
    await ctx.route('**/api/user.rating*', (route) => route.fulfill({
      status: 200, headers: CORS, body: JSON.stringify({ status: 'OK', result: rating })
    }));
    await ctx.route('**/api/user.status*', (route) => route.fulfill({
      status: 200, headers: CORS, body: JSON.stringify({ status: 'OK', result: status })
    }));
    return ctx;
  };

  /* ---------- 手机（390×844，已登录） ---------- */
  const ctx = await mk(390, 844, true);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto('http://localhost:8852/profile/tourist?me=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2200);

  out.avatar = await page.evaluate(() => {
    const img = document.querySelector('#cfmAva img');
    return {
      hasImg: !!img,
      src: img ? img.getAttribute('src') : null,
      natural: img ? [img.naturalWidth, img.naturalHeight] : null,
      box: (() => { const b = document.querySelector('#cfmAva'); return b ? [b.clientWidth, b.clientHeight] : null; })(),
      lazy: img ? img.getAttribute('loading') : null
    };
  });

  out.hero = await page.evaluate(() => {
    const box = document.querySelector('.userbox');
    const tp = document.querySelector('.title-photo');
    const cs = box ? getComputedStyle(box) : null;
    return {
      isHero: box ? box.classList.contains('cfm-prof-hero') : false,
      display: cs ? cs.display : null,
      cols: cs ? cs.gridTemplateColumns : null,
      avatar: tp ? [Math.round(tp.getBoundingClientRect().width), Math.round(tp.getBoundingClientRect().height)] : null,
      dupHidden: Array.from(document.querySelectorAll('.info li[data-cfm-dup]'))
        .map((n) => getComputedStyle(n).display)
    };
  });

  out.stats = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.cfm-prof-stat')).map((n) => ({
      k: n.querySelector('.k').textContent, v: n.querySelector('.v').textContent
    }))
  );

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(ROOT, 'preview', '23-个人页头部.png') });

  out.legacy = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('[data-cfm-legacy]'));
    return {
      count: nodes.length,
      visible: nodes.filter((n) => n.getBoundingClientRect().height > 2).length,
      canvasesLeft: document.querySelectorAll('canvas').length
    };
  });

  out.chart = await page.evaluate(() => {
    const wrap = document.querySelector('[data-cfm-chart="rating"]');
    const svg = wrap && wrap.querySelector('svg');
    const line = svg && svg.querySelector('.cfm-chart-line');
    return {
      hasSvg: !!svg,
      w: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      pathLen: line ? line.getAttribute('d').length : 0,
      dots: svg ? svg.querySelectorAll('.cfm-chart-dot').length : 0,
      gridLines: svg ? svg.querySelectorAll('.cfm-chart-grid').length : 0,
      meta: (document.querySelector('[data-cfm-rt-meta]') || {}).textContent,
      recent: document.querySelectorAll('.cfm-rt-item').length
    };
  });

  // 点曲线：应出现读数气泡
  await page.locator('[data-cfm-chart="rating"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  let box = await page.locator('[data-cfm-chart="rating"]').boundingBox();
  await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
  await page.waitForTimeout(250);
  out.tip = await page.evaluate(() => {
    const t = document.querySelector('.cfm-chart-tip');
    return { on: t ? t.classList.contains('on') : false, text: t ? t.textContent.trim().slice(0, 60) : '' };
  });
  await page.screenshot({ path: path.join(ROOT, 'preview', '24-rating曲线.png') });

  out.heat = await page.evaluate(() => {
    const card = document.querySelector('.cfm-prof-heat');
    const grid = card.querySelector('.cfm-heat-grid');
    const cells = Array.from(grid.querySelectorAll('.cfm-heat-c'));
    return {
      cells: cells.length,
      levels: Array.from(new Set(cells.map((c) => c.className.replace(/.*lv(\d).*/, '$1')))).sort(),
      months: card.querySelectorAll('.cfm-heat-m').length,
      stats: card.querySelector('.cfm-heat-stats').textContent.replace(/\s+/g, ' ').trim(),
      detail: card.querySelector('.cfm-heat-detail').textContent.trim(),
      cell: Math.round(cells[0].getBoundingClientRect().width),
      gridW: Math.round(grid.getBoundingClientRect().width)
    };
  });

  // 点一个高亮的格子 → 读数跟着变
  await page.evaluate(() => {
    const c = document.querySelector('.cfm-heat-c.lv4') || document.querySelector('.cfm-heat-c.lv1');
    if (c) c.click();
  });
  out.heatTap = await page.evaluate(() => ({
    detail: document.querySelector('.cfm-heat-detail').textContent.trim(),
    cur: document.querySelectorAll('.cfm-heat-c[aria-current]').length
  }));
  await page.locator('.cfm-prof-heat').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(ROOT, 'preview', '25-提交热力图.png') });

  // 切成「一年」
  await page.click('[data-cfm-seg] button[data-weeks="53"]');
  await page.waitForTimeout(250);
  out.heatYear = await page.evaluate(() => ({
    cells: document.querySelectorAll('.cfm-heat-c').length,
    pressed: Array.from(document.querySelectorAll('[data-cfm-seg] button'))
      .map((b) => b.dataset.weeks + ':' + b.getAttribute('aria-pressed'))
  }));

  out.overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
    offenders: Array.from(document.querySelectorAll('body *')).filter((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    }).slice(0, 8).map((n) => ({
      tag: n.tagName.toLowerCase(),
      cls: String(n.className).slice(0, 40),
      right: Math.round(n.getBoundingClientRect().right),
      left: Math.round(n.getBoundingClientRect().left),
      w: Math.round(n.getBoundingClientRect().width)
    }))
  }));

  // 深色
  await page.evaluate(() => document.documentElement.setAttribute('data-cfm-scheme', 'dark'));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', '26-个人页深色.png'), fullPage: false });
  out.dark = await page.evaluate(() => {
    const svg = document.querySelector('[data-cfm-chart="rating"] svg');
    const line = svg.querySelector('.cfm-chart-line');
    const c = document.querySelector('.cfm-heat-c.lv4') ||
      document.querySelector('.cfm-heat-c.lv3') || document.querySelector('.cfm-heat-c.lv1');
    return {
      lineStroke: getComputedStyle(line).stroke,
      heatBg: c ? getComputedStyle(c).backgroundColor : null,
      cardBg: getComputedStyle(document.querySelector('.cfm-prof-card')).backgroundColor
    };
  });

  /* ---------- 头像全挂时退回首字母 ---------- */
  breakAvatar = true;
  const ctx2 = await mk(390, 844, true);
  const p2 = await ctx2.newPage();
  await p2.goto('http://localhost:8852/profile/tourist?me=1', { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(1600);
  out.avatarFallback = await p2.evaluate(() => {
    const box = document.querySelector('#cfmAva');
    return { img: !!box.querySelector('img'), text: box.textContent.trim(), hits: 1 };
  });
  breakAvatar = false;

  /* ---------- 桌面 ---------- */
  const ctx3 = await mk(1440, 900, false);
  const p3 = await ctx3.newPage();
  await p3.goto('http://localhost:8852/profile/tourist?me=1', { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(2200);
  out.desktop = await p3.evaluate(() => {
    const svg = document.querySelector('[data-cfm-chart="rating"] svg');
    const cells = document.querySelectorAll('.cfm-heat-c');
    return {
      chartW: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      cells: cells.length,
      cell: cells.length ? Math.round(cells[0].getBoundingClientRect().width) : 0,
      statsCols: getComputedStyle(document.querySelector('.cfm-prof-stats')).gridTemplateColumns
    };
  });
  await p3.screenshot({ path: path.join(ROOT, 'preview', '27-桌面端-个人页.png'), fullPage: false });

  out.avatarHits = avatarHits;
  out.errors = errs;
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
