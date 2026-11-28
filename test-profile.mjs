// v2.5 回归：个人页（绿色提交热力图 / Rating-Based Heatmap / 年度切换 / 官方图清理）+ 桌面三栏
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

/* ---- 造数据：40 场 rating + 800 天提交（带题目难度，供 Rating Heatmap） ---- */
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

const RATINGS = [800, 1100, 1300, 1500, 1700, 2000, 2200, 2500];
const status = [];
let pid = 0;
for (let d = 0; d < 800; d++) {
  const n = d % 7 === 0 ? 0 : (d % 5 === 0 ? 9 : (d % 3) + 1);
  for (let k = 0; k < n; k++) {
    pid += 1;
    const ok = k < Math.ceil(n / 2);
    status.push({
      creationTimeSeconds: Math.round((now - d * 86400000 - k * 600000) / 1000),
      verdict: ok ? 'OK' : 'WRONG_ANSWER',
      problem: {
        contestId: 2000 + Math.floor(pid / 12),
        index: String.fromCharCode(65 + (k % 5)),
        name: 'Problem ' + pid,
        rating: RATINGS[pid % RATINGS.length]
      }
    });
  }
}
status.push({
  creationTimeSeconds: Math.round(now / 1000) - 3600,
  verdict: 'OK',
  problem: { contestId: 2600, index: 'A', name: 'Cover in Water', rating: 800 }
});

const out = {};

const rgb = (s) => (String(s).match(/\d+/g) || []).map(Number);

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
  await page.waitForTimeout(2600);

  out.avatar = await page.evaluate(() => {
    const img = document.querySelector('#cfmAva img');
    return {
      hasImg: !!img,
      src: img ? img.getAttribute('src') : null,
      natural: img ? [img.naturalWidth, img.naturalHeight] : null
    };
  });

  out.hero = await page.evaluate(() => {
    const box = document.querySelector('.userbox');
    const tp = document.querySelector('.title-photo');
    const cs = box ? getComputedStyle(box) : null;
    return {
      isHero: box ? box.classList.contains('cfm-prof-hero') : false,
      display: cs ? cs.display : null,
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

  /* 官方图 / 外壳清理 */
  out.legacy = await page.evaluate(() => ({
    canvases: document.querySelectorAll('#pageContent canvas').length,
    chartBoxes: Array.from(document.querySelectorAll('#pageContent > div'))
      .filter((d) => /contribution|rating graph|contest rating/i.test(d.textContent.slice(0, 80))).length,
    captions: Array.from(document.querySelectorAll('#pageContent .caption'))
      .map((n) => n.textContent.trim()).filter((t) => /rating|contribution/i.test(t)),
    bodyDivs: document.querySelectorAll('#pageContent > div').length,
    divCls: Array.from(document.querySelectorAll('#pageContent > div')).map((d) => d.className || d.tagName),
    bell: !!document.querySelector('.side-bell'),
    header: !!document.getElementById('header'),
    footer: !!document.getElementById('footer'),
    swipe: !!document.getElementById('swipe-sidebar'),
    kids: Array.from(document.getElementById('body').children).map((n) => n.id || n.className).slice(0, 6)
  }));

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(ROOT, 'preview', '23-个人页头部.png') });

  out.chart = await page.evaluate(() => {
    const wrap = document.querySelector('[data-cfm-chart="rating"]');
    const svg = wrap && wrap.querySelector('svg');
    return {
      hasSvg: !!svg,
      w: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      dots: svg ? svg.querySelectorAll('.cfm-chart-dot').length : 0,
      recent: document.querySelectorAll('.cfm-rt-item').length
    };
  });

  await page.locator('[data-cfm-chart="rating"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const box = await page.locator('[data-cfm-chart="rating"]').boundingBox();
  await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.5);
  await page.waitForTimeout(250);
  out.tip = await page.evaluate(() => {
    const t = document.querySelector('.cfm-chart-tip');
    return { on: t ? t.classList.contains('on') : false };
  });
  await page.screenshot({ path: path.join(ROOT, 'preview', '24-rating曲线.png') });

  /* 提交热力图：绿 + 年度选择 */
  out.heat = await page.evaluate(() => {
    const card = document.querySelector('.cfm-prof-heat');
    const grid = card.querySelector('.cfm-heat-grid');
    const cells = Array.from(grid.querySelectorAll('.cfm-heat-c'));
    const lv4 = cells.find((c) => c.classList.contains('lv4'));
    const lv1 = cells.find((c) => c.classList.contains('lv1'));
    return {
      cells: cells.length,
      months: card.querySelectorAll('.cfm-heat-m').length,
      stats: card.querySelector('.cfm-heat-stats').textContent.replace(/\s+/g, ' ').trim(),
      detail: card.querySelector('.cfm-heat-detail').textContent.trim(),
      cell: Math.round(cells[0].getBoundingClientRect().width),
      gridW: Math.round(grid.getBoundingClientRect().width),
      lv4: lv4 ? getComputedStyle(lv4).backgroundColor : null,
      lv1: lv1 ? getComputedStyle(lv1).backgroundColor : null,
      options: Array.from(card.querySelectorAll('[data-cfm-year] option')).map((o) => o.value)
    };
  });

  // 切到去年：格子都落在该年内
  const lastYear = String(new Date().getFullYear() - 1);
  await page.selectOption('[data-cfm-year="sub"]', 'y' + lastYear);
  await page.waitForTimeout(350);
  out.heatYear = await page.evaluate((y) => {
    const card = document.querySelector('.cfm-prof-heat');
    const cells = Array.from(card.querySelectorAll('.cfm-heat-c[data-ms]'));
    const years = new Set(cells.map((c) => new Date(+c.dataset.ms).getFullYear()));
    return {
      selected: card.querySelector('[data-cfm-year]').value,
      cells: card.querySelectorAll('.cfm-heat-c').length,
      years: Array.from(years),
      stats: card.querySelector('.cfm-heat-stats').textContent.replace(/\s+/g, ' ').trim()
    };
  }, lastYear);

  await page.locator('.cfm-prof-heat').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(ROOT, 'preview', '25-提交热力图.png') });

  /* Rating-Based Heatmap */
  out.rateHeat = await page.evaluate(() => {
    const card = document.querySelector('.cfm-prof-rateheat');
    const cells = Array.from(card.querySelectorAll('.cfm-heat-c'));
    const withN = cells.filter((c) => +c.dataset.n > 0);
    const first = withN[0];
    return {
      exists: !!card,
      title: card.querySelector('h3').textContent.trim(),
      cells: cells.length,
      colored: withN.length,
      classes: Array.from(new Set(withN.map((c) => (c.className.match(/rk-\w+/) || [''])[0]))).sort(),
      color: first ? getComputedStyle(first).backgroundColor : null,
      stats: card.querySelector('.cfm-heat-stats').textContent.replace(/\s+/g, ' ').trim(),
      years: Array.from(card.querySelectorAll('[data-cfm-year] option')).map((o) => o.value),
      legend: card.querySelectorAll('.cfm-heat-legend i').length
    };
  });

  // 点一个有题目的格子 → 悬浮窗列出当天过的题
  out.rateTip = await page.evaluate(() => {
    const card = document.querySelector('.cfm-prof-rateheat');
    const c = Array.from(card.querySelectorAll('.cfm-heat-c')).filter((x) => +x.dataset.n >= 2).pop();
    if (!c) return { ok: false };
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const tip = card.querySelector('.cfm-hrt-tip');
    const items = Array.from(tip.querySelectorAll('li'));
    return {
      ok: tip.classList.contains('on'),
      date: tabText(tip.querySelector('.d')),
      items: items.length,
      first: items[0] ? {
        name: items[0].querySelector('a').textContent,
        href: items[0].querySelector('a').getAttribute('href'),
        rating: items[0].querySelector('b').textContent,
        dot: (items[0].querySelector('i').className || '').trim()
      } : null,
      inside: (() => {
        const h = card.querySelector('.cfm-heat').getBoundingClientRect();
        const t = tip.getBoundingClientRect();
        return t.left >= h.left - 1 && t.right <= h.right + 1;
      })()
    };
    function tabText(n) { return n ? n.textContent.trim() : ''; }
  });
  await page.locator('.cfm-prof-rateheat').scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', '28-难度热力图.png') });

  out.overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
    offenders: Array.from(document.querySelectorAll('body *')).filter((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1);
    }).slice(0, 6).map((n) => ({ tag: n.tagName.toLowerCase(), cls: String(n.className).slice(0, 40) }))
  }));

  /* 深色 */
  await page.evaluate(() => document.documentElement.setAttribute('data-cfm-scheme', 'dark'));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', '26-个人页深色.png') });
  // 深色下的难度热力图得单独看一眼（浅配色是这次的重点）
  await page.locator('.cfm-prof-rateheat').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(ROOT, 'preview', '29-难度热力图-深色.png') });
  out.dark = await page.evaluate(() => {
    const sub = document.querySelector('.cfm-prof-heat .cfm-heat-c.lv4');
    const rate = Array.from(document.querySelectorAll('.cfm-prof-rateheat .cfm-heat-c[data-n]'))
      .find((c) => c.className.indexOf('rk-') >= 0);
    return {
      subLv4: sub ? getComputedStyle(sub).backgroundColor : null,
      rateCell: rate ? getComputedStyle(rate).backgroundColor : null,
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
    const ava = document.querySelector('#cfmAva');
    return { img: !!ava.querySelector('img'), text: ava.textContent.trim() };
  });
  breakAvatar = false;

  /* ---------- 桌面 1440：左 / 中 / 右 ---------- */
  const ctx3 = await mk(1440, 900, false);
  const p3 = await ctx3.newPage();
  const errs3 = [];
  p3.on('pageerror', (e) => errs3.push(String(e)));
  await p3.goto('http://localhost:8852/profile/tourist?me=1', { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(2600);

  out.desktop = await p3.evaluate(() => {
    const body = document.getElementById('body');
    const rail = document.getElementById('cfmRail');
    const pc = document.getElementById('pageContent');
    const wrap = document.querySelector('.cfm-sidebar-wrap');
    const rect = (n) => {
      if (!n) return null;
      const r = n.getBoundingClientRect();
      return { x: Math.round(r.left), w: Math.round(r.width), top: Math.round(r.top) };
    };
    return {
      display: getComputedStyle(body).display,
      cols: getComputedStyle(body).gridTemplateColumns,
      rail: rect(rail),
      pc: rect(pc),
      wrap: rect(wrap),
      /* 三栏平铺：两列都不能有自己的滚动条 */
      railBox: rail ? {
        pos: getComputedStyle(rail).position,
        oy: getComputedStyle(rail).overflowY,
        h: rail.clientHeight,
        sh: rail.scrollHeight
      } : null,
      wrapBox: wrap ? {
        pos: getComputedStyle(wrap).position,
        oy: getComputedStyle(wrap).overflowY,
        h: wrap.clientHeight,
        sh: wrap.scrollHeight
      } : null,
      pageScroll: {
        h: document.documentElement.scrollHeight,
        iw: window.innerWidth,
        ih: window.innerHeight
      },
      railVisible: rail ? getComputedStyle(rail).display !== 'none' : false,
      menuBtn: getComputedStyle(document.getElementById('cfmMenuBtn')).display,
      accOpen: Array.from(document.querySelectorAll('.cfm-sidebar-wrap > .cfm-acc'))
        .map((d) => ({ open: d.open, h: Math.round(d.getBoundingClientRect().height) })),
      chartW: (() => {
        const s = document.querySelector('[data-cfm-chart="rating"] svg');
        return s ? Math.round(s.getBoundingClientRect().width) : 0;
      })(),
      heatCell: (() => {
        const c = document.querySelector('.cfm-prof-heat .cfm-heat-c');
        return c ? Math.round(c.getBoundingClientRect().width) : 0;
      })(),
      docW: document.documentElement.scrollWidth,
      winW: window.innerWidth
    };
  });
  await p3.screenshot({ path: path.join(ROOT, 'preview', '27-桌面端-个人页.png') });

  out.avatarHits = avatarHits;
  out.errors = errs.concat(errs3);
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
