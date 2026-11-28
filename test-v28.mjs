// v2.8 回归：角落通知(jGrowl) / 题号回格子 / 头像 contain / 顶栏 logo / 比赛列表不截断 / 榜单对齐
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const PAGES = {
  '/contests': 'contests.html',
  '/contests/with/tourist': 'contests.html',
  '/contest/1900/standings': 'standings.html',
  '/contest/1900': 'contest.html',
  '/profile/tourist': 'profile.html'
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

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(GIF);
  }
  if (u.pathname === '/images/codeforces-logo.png' || /^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(LOGO);
  }
  const f = PAGES[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8')));
});
await new Promise((r) => server.listen(8863, r));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true
});

async function open(url, w, h, mobile, init) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: !!mobile, hasTouch: !!mobile
  });
  await ctx.addInitScript(SCRIPT);
  if (init) await ctx.addInitScript(init);
  await ctx.route('**/*', (r) => (r.request().url().includes('127.0.0.1:8863') ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8863' + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1100);
  return { ctx, page, errors };
}

const out = {};

// ── 1. 角落通知 ──────────────────────────────────────────────────────────
{
  const { ctx, page, errors } = await open('/contests', 390, 844, true);
  await page.evaluate(() => {
    // 模拟页面后期由 jGrowl 再插一条
    const n = document.createElement('div');
    n.className = 'jGrowl-notification';
    n.innerHTML = '<div class="jGrowl-header">Late notice</div><div class="jGrowl-message">injected later</div>';
    document.querySelector('#jGrowl').appendChild(n);
  });
  await page.waitForTimeout(400);
  out.growl = await page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('div.jGrowl'));
    return {
      count: boxes.length,
      parentIsBody: boxes.map((b) => b.parentNode === document.body),
      pos: boxes.map((b) => getComputedStyle(b).position),
      rect: boxes.map((b) => {
        const r = b.getBoundingClientRect();
        return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.bottom)];
      }),
      pe: boxes.map((b) => getComputedStyle(b).pointerEvents),
      bg: (() => {
        const n = document.querySelector('.jGrowl-notification');
        const cs = getComputedStyle(n);
        return { opacity: cs.opacity, background: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter };
      })(),
      notifPE: (() => {
        const n = document.querySelector('.jGrowl-notification');
        return getComputedStyle(n).pointerEvents;
      })(),
      // 通知绝不能留在正文里：左侧 far left 必须贴着视口边缘（≤12px）
      inFlow: document.querySelector('#pageContent .jGrowl') ? 1 : 0,
      winW: window.innerWidth
    };
  });
  out.growl.errors = errors;
  await page.screenshot({ path: path.join(ROOT, 'preview', '37-角落通知.png') });
  await ctx.close();
}

// ── 2. 比赛题号回到左侧格子 ──────────────────────────────────────────────
{
  const { ctx, page, errors } = await open('/contest/1900', 390, 844, true);
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#pageContent table.problems tr')).filter((r) => r.querySelector('td.id'));
    if (rows[0]) rows[0].dataset.cfmPstat = 'ok';
    if (rows[1]) rows[1].dataset.cfmPstat = 'try';
  });
  await page.waitForTimeout(320);   // 有 transition: background .15s
  out.problemId = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#pageContent table.problems tr')).filter((r) => r.querySelector('td.id'));
    if (!rows.length) return { none: true };
    const tr = rows[0];
    const td = tr.querySelector('td.id');
    const a = td.querySelector('a');
    const rb = tr.getBoundingClientRect(), ra = a.getBoundingClientRect();
    const cs = getComputedStyle(a);
    const rows2 = rows[1];
    return {
      rows: rows.length,
      tdPos: getComputedStyle(td).position,
      aPos: getComputedStyle(a).position,
      aBox: [Math.round(ra.width), Math.round(ra.height)],
      offsetInRow: Math.round(ra.left - rb.left),
      fontSize: cs.fontSize,
      opacity: cs.opacity,
      bgOk: (() => { const b = getComputedStyle(a).backgroundColor; return b; })(),
      bgTry: (() => {
        const a2 = rows2 && rows2.querySelector('td.id > a');
        return a2 ? getComputedStyle(a2).backgroundColor : null;
      })(),
      bgPlain: (() => {
        const r3 = rows[2];
        const a3 = r3 && r3.querySelector('td.id > a');
        return a3 ? getComputedStyle(a3).backgroundColor : null;
      })(),
      docW: document.documentElement.scrollWidth
    };
  });
  out.problemId.errors = errors;
  await page.evaluate(() => {
    const t = document.querySelector('#pageContent table.problems');
    if (t) t.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(ROOT, 'preview', '38-比赛题号格子.png') });
  await ctx.close();
}

// ── 3. 头像 + 4. 顶栏 logo ───────────────────────────────────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/profile/tourist', w, h, m);
  if (m) {
    await page.evaluate(() => { const b = document.querySelector('#cfmMenuBtn'); if (b) b.click(); });
    await page.waitForTimeout(500);
  }
  await page.evaluate(async () => {
    const boxes = Array.from(document.querySelectorAll('.cfm-ava'));
    const box = boxes.find((n) => n.getBoundingClientRect().width > 0) || boxes[0];
    if (!box) return;
    if (!box.querySelector('img')) {
      box.textContent = '';
      const im = document.createElement('img');
      im.src = '/userpic/422/avatar/test.png';
      box.appendChild(im);
      await new Promise((r) => { im.onload = r; im.onerror = r; setTimeout(r, 1200); });
    }
  });
  out['ava_' + tag] = await page.evaluate(() => {
    const boxes = Array.from(document.querySelectorAll('.cfm-ava'));
    const box = boxes.find((n) => n.getBoundingClientRect().width > 0) || boxes[0];
    if (!box) return null;
    const img = box.querySelector('img');
    const b = box.getBoundingClientRect();
    return {
      box: [Math.round(b.width), Math.round(b.height)],
      hasImg: !!img,
      natural: img ? [img.naturalWidth, img.naturalHeight] : null,
      fit: img ? getComputedStyle(img).objectFit : null,
      imgBox: img ? [Math.round(img.getBoundingClientRect().width), Math.round(img.getBoundingClientRect().height)] : null
    };
  });
  out['bar_' + tag] = await page.evaluate(() => {
    const bar = document.querySelector('.cfm-bar');
    const img = bar && bar.querySelector('.cfm-bar-logo img');
    const r = img ? img.getBoundingClientRect() : null;
    return {
      barH: Math.round(bar.getBoundingClientRect().height),
      logo: r ? [Math.round(r.width), Math.round(r.height)] : null,
      logoLoaded: img ? img.complete && img.naturalWidth > 0 : false
    };
  });
  await page.screenshot({ path: path.join(ROOT, `preview/_v28-profile-${tag}.png`) });
  out['ava_' + tag].errors = errors;
  await ctx.close();
}

// ── 5. 比赛列表：手机不横滑、右侧不截断；桌面表格不溢出 ──────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/contests/with/tourist', w, h, m);
  await page.evaluate(() => window.scrollTo(0, 320));
  await page.waitForTimeout(300);
  out['contests_' + tag] = await page.evaluate(() => {
    const tables = Array.from(document.querySelectorAll('#pageContent .contestList table'));
    const t = tables[0];
    if (!t) return { none: true };
    const wrap = t.closest('.cfm-tbl');
    const last = (() => {
      const row = t.rows[1] || t.rows[0];
      const c = row && row.cells[row.cells.length - 1];
      return c ? Math.round(c.getBoundingClientRect().right) : null;
    })();
    return {
      tables: tables.length,
      display: getComputedStyle(t).display,
      trDisplay: t.rows[1] ? getComputedStyle(t.rows[1]).display : null,
      tableW: Math.round(t.getBoundingClientRect().width),
      tableScrollW: Math.round(t.scrollWidth),
      wrap: wrap ? {
        clientW: Math.round(wrap.clientWidth),
        scrollW: Math.round(wrap.scrollWidth),
        right: Math.round(wrap.getBoundingClientRect().right)
      } : null,
      lastRight: last,
      docW: document.documentElement.scrollWidth,
      win: window.innerWidth,
      rowH: t.rows[1] ? Math.round(t.rows[1].getBoundingClientRect().height) : null
    };
  });
  out['contests_' + tag].errors = errors;
  await page.screenshot({ path: path.join(ROOT, `preview/39-我的比赛-${tag === 'm' ? '手机' : '桌面'}.png`).replace(/\\\\/g, '/') });
  await ctx.close();
}

// ── 6. 榜单表头 / 表体对齐 ───────────────────────────────────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/contest/1900/standings', w, h, m);
  out['st_' + tag] = await page.evaluate(() => {
    const t = document.querySelector('table.standings');
    if (!t) return { none: true };
    const rows = Array.from(t.rows);
    const head = rows[0];
    // 只比「真正渲染出来」的列（Hacks 那列是 display:none）
    const xs = (row) => Array.from(row.cells)
      .filter((c) => getComputedStyle(c).display !== 'none')
      .map((c) => Math.round(c.getBoundingClientRect().left));
    const headX = xs(head);
    const rowsX = rows.slice(1).map(xs);
    const mismatch = rowsX.filter((x) => x.length !== headX.length || x.some((v, i) => Math.abs(v - headX[i]) > 1));
    const cols = Array.from(t.querySelectorAll('colgroup col')).map((c) => c.style.width);
    return {
      layout: getComputedStyle(t).tableLayout,
      headCells: head.cells.length,
      cellCounts: Array.from(new Set(rows.map((r) => r.cells.length))),
      headX,
      firstRowX: rowsX[0],
      rowCells: rows.length - 1,
      mismatchRows: mismatch.length,
      cols,
      docW: document.documentElement.scrollWidth,
      tableRight: Math.round(t.getBoundingClientRect().right),
      wrapRight: (() => { const w = t.closest('.cfm-tbl'); return w ? Math.round(w.getBoundingClientRect().right) : null; })()
    };
  });
  out['st_' + tag].errors = errors;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(ROOT, `preview/40-榜单对齐-${tag}.png`) });
  await ctx.close();
}

console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
