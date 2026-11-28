// v2.9 回归：左栏高亮唯一 / 榜单原生对齐（含短行） / 「我的比赛」不截断
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));

const PAGES = {
  '/contests': 'contests.html',
  '/contests/with/tourist': 'my-contests.html',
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
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname === '/images/codeforces-logo.png' || /^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(LOGO);
  }
  const f = PAGES[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', f), 'utf8')));
});
await new Promise((r) => server.listen(8872, r));

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true
});

async function open(url, w, h, mobile) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: !!mobile, hasTouch: !!mobile
  });
  await ctx.addInitScript(SCRIPT);
  await ctx.route('**/*', (r) => (r.request().url().includes('127.0.0.1:8872') ? r.continue() : r.abort()));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8872' + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  return { ctx, page, errors };
}

const out = { checks: [] };
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
}

// ── 1. 左栏高亮：一个页面只能亮一条 ──────────────────────────────────────
for (const [url, want] of [
  ['/contests/with/tourist', '我的比赛'],
  ['/contests', '比赛'],
  ['/contest/1900/standings', '']
]) {
  const { ctx, page, errors } = await open(url, 1440, 900, false);
  const r = await page.evaluate(() => {
    const pick = (root) => Array.from(document.querySelectorAll(root + ' .cfm-nav-item.on'))
      .map((a) => (a.querySelector('span:nth-child(2)') || {}).textContent || '')
      .map((s) => s.trim());
    return { rail: pick('.cfm-rail'), drawer: pick('.cfm-drawer') };
  });
  const key = 'nav ' + url;
  out[key] = r;
  check('高亮唯一 ' + url, r.rail.length <= 1 && r.drawer.length <= 1,
    `rail=${r.rail.join(',')} drawer=${r.drawer.join(',')}`);
  check('高亮正确 ' + url, (r.rail[0] || '') === want, `得到 ${r.rail[0] || '(无)'}，期望 ${want || '(无)'}`);
  out[key].errors = errors;
  await ctx.close();
}

// ── 2. 榜单：原生表格对齐 ────────────────────────────────────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/contest/1900/standings', w, h, m);
  const r = await page.evaluate(() => {
    const t = document.querySelector('table.standings');
    if (!t) return { none: true };
    const rows = Array.from(t.rows);
    const vis = (c) => getComputedStyle(c).display !== 'none';
    const xs = (row) => Array.from(row.cells).filter(vis).map((c) => Math.round(c.getBoundingClientRect().left));
    const headX = xs(rows[0]);
    const bad = rows.slice(1).filter((row) => {
      const x = xs(row);
      return x.length !== headX.length || x.some((v, i) => Math.abs(v - headX[i]) > 1);
    });
    // 每行「未隐藏」的单元格数也必须一致，否则 fixed 布局会整体错位
    const counts = Array.from(new Set(rows.map((row) => Array.from(row.cells).filter(vis).length)));
    return {
      layout: getComputedStyle(t).tableLayout,
      headCells: rows[0].cells.length,
      visibleCounts: counts,
      hiddenCols: Array.from(rows[0].cells).filter((c) => !vis(c)).length,
      headX,
      mismatchRows: bad.length,
      rows: rows.length - 1,
      tableW: Math.round(t.getBoundingClientRect().width),
      wrapW: (() => { const wr = t.closest('.cfm-tbl'); return wr ? Math.round(wr.clientWidth) : null; })(),
      docW: document.documentElement.scrollWidth,
      win: window.innerWidth
    };
  });
  out['st_' + tag] = r;
  out['st_' + tag].errors = errors;
  check('榜单列数一致 ' + tag, r.visibleCounts && r.visibleCounts.length === 1, JSON.stringify(r.visibleCounts));
  check('表头/表体对齐 ' + tag, r.mismatchRows === 0, `错位行 ${r.mismatchRows}/${r.rows}`);
  check('榜单不撑破页面 ' + tag, r.docW <= r.win + 1, `docW=${r.docW} win=${r.win}`);
  await page.evaluate(() => { const t = document.querySelector('table.standings'); if (t) t.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', `41-榜单-${tag === 'm' ? '手机' : '桌面'}.png`) });
  await ctx.close();
}

// ── 3. 「我的比赛」：右侧不再被截断 ───────────────────────────────────────
for (const [tag, w, h, m] of [['m', 390, 844, true], ['d', 1440, 900, false]]) {
  const { ctx, page, errors } = await open('/contests/with/tourist', w, h, m);
  const r = await page.evaluate(() => {
    const t = document.querySelector('#pageContent table.cfm-myc');
    if (!t) return { none: true };
    const wrap = t.closest('.cfm-tbl');
    const bodyRows = Array.from(t.rows).slice(1);
    const last = bodyRows[0] ? bodyRows[0].cells[bodyRows[0].cells.length - 1] : null;
    const lr = last ? last.getBoundingClientRect() : null;
    const keys = Array.from(t.rows[1].cells).map((c) => c.getAttribute('data-k'));
    const ratingCell = t.rows[1].querySelector('td[data-k="rating"]');
    const deltaCell = t.rows[1].querySelector('td[data-k="delta"]');
    return {
      rows: bodyRows.length,
      keys,
      trDisplay: getComputedStyle(t.rows[1]).display,
      tableW: Math.round(t.getBoundingClientRect().width),
      wrapW: wrap ? Math.round(wrap.clientWidth) : null,
      wrapScrollW: wrap ? Math.round(wrap.scrollWidth) : null,
      lastCellText: (last ? last.textContent : '').trim(),
      lastCellRight: lr ? Math.round(lr.right) : null,
      ratingText: ratingCell ? ratingCell.textContent.trim() : null,
      deltaText: deltaCell ? deltaCell.textContent.trim() : null,
      allVisible: !!last && lr.right <= window.innerWidth + 1,
      docW: document.documentElement.scrollWidth,
      win: window.innerWidth
    };
  });
  out['myc_' + tag] = r;
  out['myc_' + tag].errors = errors;
  check('我的比赛认列 ' + tag,
    r.keys && r.keys.join(',') === 'contest,start,rank,solved,delta,rating', JSON.stringify(r.keys));
  check('我的比赛无横滑 ' + tag, r.wrapScrollW !== null && r.wrapScrollW <= r.wrapW + 1,
    `scrollW=${r.wrapScrollW} clientW=${r.wrapW}`);
  check('New rating 可见 ' + tag, r.allVisible && r.lastCellRight <= r.win + 1,
    `right=${r.lastCellRight} win=${r.win} 值=${r.lastCellText}`);
  check('New rating 有值 ' + tag, /^\d+$/.test(r.ratingText || ''), String(r.ratingText));
  check('评分变化有值 ' + tag, /\d/.test(r.deltaText || ''), String(r.deltaText));
  check('我的比赛不撑破页面 ' + tag, r.docW <= r.win + 1, `docW=${r.docW} win=${r.win}`);
  check('卡片布局 ' + tag, m ? r.trDisplay === 'grid' : r.trDisplay === 'table-row', r.trDisplay);
  await page.evaluate(() => window.scrollTo(0, 180));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', `42-我的比赛-${tag === 'm' ? '手机' : '桌面'}.png`) });
  await ctx.close();
}

const bad = out.checks.filter((c) => !c.ok);
console.log(JSON.stringify({ total: out.checks.length, failed: bad.length, bad, checks: out.checks, data: {
  st_m: out.st_m, st_d: out.st_d, myc_m: out.myc_m, myc_d: out.myc_d
} }, null, 1));
await browser.close();
server.close();
