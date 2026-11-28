// v2.6 回归：顶栏 logo / 内联提交面板 / 样例行标记闪烁 / 右栏字号统一 / 算法标签暗色可读 / 比赛题目表水印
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
  '/contest/1900': 'contest.html',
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

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(GIF);
  }
  if (u.pathname === '/images/codeforces-logo.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(LOGO);
  }
  const file = PAGES[u.pathname];
  if (!file) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')));
});

const out = {};
const lum = (rgb) => {
  const c = (rgb.match(/\d+/g) || [0, 0, 0]).slice(0, 3).map((v) => {
    const s = +v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const l1 = lum(a);
  const l2 = lum(b);
  return Math.round((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05) * 10) / 10;
};

async function main() {
  await new Promise((r) => server.listen(8853, r));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true
  });

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(SCRIPT);
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:8853')) return route.continue();
    return route.abort();
  });

  let posted = null;
  await ctx.route('**/contest/1900/submit', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      posted = {
        url: req.url(),
        ct: (req.headers()['content-type'] || ''),
        body: (req.postDataBuffer() || Buffer.from('')).toString('utf8')
      };
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><h1 id="done">ok</h1></body></html>' });
    }
    return route.fulfill({
      status: 200, contentType: 'text/html',
      body: rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', 'submit-form.html'), 'utf8'))
    });
  });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://localhost:8853/contest/1900/problem/A', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1600);

  /* ---- 6. 顶栏原版 logo ---- */
  out.bar = await page.evaluate(() => {
    const logo = document.querySelector('.cfm-bar-logo');
    const img = logo && logo.querySelector('img');
    const r = logo ? logo.getBoundingClientRect() : null;
    return {
      exists: !!logo,
      href: logo ? logo.getAttribute('href') : null,
      src: img ? img.getAttribute('src') : null,
      loaded: img ? [img.naturalWidth, img.naturalHeight] : null,
      box: r ? [Math.round(r.width), Math.round(r.height)] : null,
      title: (document.getElementById('cfmBarTitle') || {}).textContent || '',
      titleShown: (() => {
        const t = document.getElementById('cfmBarTitle');
        return t ? getComputedStyle(t).display !== 'none' : false;
      })()
    };
  });

  /* ---- 4. 样例行标记：CF 插入 testCaseMarker 时不能顶高页面 ---- */
  out.marker = await page.evaluate(() => {
    const host = document.querySelector('.problemindexholder') || document.querySelector('.sample-tests');
    const before = Math.round(host.getBoundingClientRect().height);
    const m = document.createElement('div');
    m.className = 'testCaseMarker testCaseMarker_input_1 notice';
    m.textContent = '1';
    m.setAttribute('style', 'display: block;');
    host.appendChild(m);
    const cs = getComputedStyle(m);
    const after = Math.round(host.getBoundingClientRect().height);
    return {
      before, after,
      delta: after - before,
      display: cs.display,
      position: cs.position,
      docH: document.documentElement.scrollHeight
    };
  });

  /* ---- 3. 题面末尾的内联提交面板 ---- */
  out.panel = await page.evaluate(() => {
    const pc = document.getElementById('pageContent');
    const card = document.getElementById('cfmSubmitPanel');
    return {
      exists: !!card,
      isLast: !!card && pc.lastElementChild === card,
      title: card ? card.querySelector('h3').textContent.trim() : null,
      meta: card ? card.querySelector('.meta').textContent.trim() : null,
      action: card ? card.querySelector('form').getAttribute('action') : null,
      msg: card ? card.querySelector('[data-cfm-msg]').textContent.trim() : null
    };
  });

  // 触发懒加载（原本靠 IntersectionObserver / focusin）
  await page.evaluate(() => {
    const card = document.getElementById('cfmSubmitPanel');
    card.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  });
  await page.waitForFunction(() =>
    document.querySelectorAll('#cfmSubmitPanel .cfm-lang option').length > 1, null, { timeout: 5000 });

  out.prepared = await page.evaluate(() => {
    const card = document.getElementById('cfmSubmitPanel');
    const form = card.querySelector('form');
    const hidden = {};
    form.querySelectorAll('input[type="hidden"]').forEach((n) => { hidden[n.name] = n.value; });
    return {
      langs: Array.from(card.querySelectorAll('.cfm-lang option')).map((o) => o.value + ':' + o.textContent.trim()),
      hidden,
      enctype: form.getAttribute('enctype')
    };
  });

  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel .cfm-code');
    ta.value = '#include <bits/stdc++.h>\nint main(){return 0;}';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1200);

  out.posted = posted ? {
    url: posted.url,
    ct: posted.ct.split(';')[0],
    csrf: /name="csrf_token"[\s\S]{0,40}tok123/.test(posted.body),
    source: /name="source"[\s\S]{0,200}bits\/stdc\+\+/.test(posted.body),
    index: /name="submittedProblemIndex"[\s\S]{0,40}\bA\b/.test(posted.body),
    lang: /name="programTypeId"[\s\S]{0,40}54/.test(posted.body)
  } : null;
  out.afterSubmit = page.url();

  // 回到题面继续测样式
  await page.goto('http://localhost:8853/contest/1900/problem/A', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(ROOT, 'preview', '30-题面提交面板.png') });

  /* ---- 1. 右栏字号统一 ---- */
  out.sidebarFonts = await page.evaluate(() => {
    const nodes = document.querySelectorAll('.cfm-sidebar-wrap .cfm-acc-body *');
    const sizes = {};
    const samples = [];
    nodes.forEach((n) => {
      const txt = (n.textContent || '').trim();
      if (!txt || n.children.length) return;
      const fs2 = getComputedStyle(n).fontSize;
      sizes[fs2] = (sizes[fs2] || 0) + 1;
      if (samples.length < 14) samples.push(fs2 + ' · ' + txt.slice(0, 22));
    });
    return { sizes, samples, accOpen: Array.from(document.querySelectorAll('.cfm-sidebar-wrap > .cfm-acc')).map((d) => d.open) };
  });
  out.sidebarTree = await page.evaluate(() => {
    const wrap = document.querySelector('.cfm-sidebar-wrap');
    const chain = (n) => {
      const out2 = [];
      let el = n;
      for (let i = 0; el && i < 6; i++) { out2.push(el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').slice(0, 2).join('.')); el = el.parentElement; }
      return out2;
    };
    const tag = document.querySelector('.tag-box');
    return {
      kids: wrap ? Array.from(wrap.children).map((n) => n.tagName.toLowerCase() + '.' + String(n.className || '').split(' ')[0]) : [],
      accs: wrap ? Array.from(wrap.querySelectorAll(':scope > .cfm-acc')).map((d) => ({
        label: d.querySelector('summary').textContent.trim(),
        leaves: d.querySelectorAll('.cfm-acc-body *').length
      })) : [],
      tagChain: tag ? chain(tag) : null
    };
  });
  await page.screenshot({ path: path.join(ROOT, 'preview', '31-右栏统一字号.png') });

  /* ---- 2. 暗色下的算法标签 ---- */
  await page.evaluate(() => document.documentElement.setAttribute('data-cfm-scheme', 'dark'));
  await page.waitForTimeout(350);
  out.tags = await page.evaluate(() => {
    const tags = Array.from(document.querySelectorAll('.tag-box'));
    const rows = tags.map((t) => {
      const pill = t.parentElement;
      const cs = getComputedStyle(t);
      const ps = getComputedStyle(pill);
      return {
        text: t.textContent.trim(),
        color: cs.color,
        pillBg: ps.backgroundColor,
        pillBorder: ps.borderTopColor,
        size: cs.fontSize
      };
    });
    return rows;
  });
  out.tagContrast = out.tags.map((t) => ({
    text: t.text,
    contrast: contrast(t.color, t.pillBg),
    pillBg: t.pillBg
  }));
  await page.evaluate(() => {
    const pill = document.querySelector('.tag-box');
    if (pill) pill.scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(ROOT, 'preview', '32-标签暗色.png') });

  /* ---- 5. 比赛题目表：题号水印 + 状态条 ---- */
  const p2 = await ctx.newPage();
  p2.on('pageerror', (e) => errors.push(String(e)));
  await p2.goto('http://localhost:8853/contest/1900', { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(1400);

  out.problems = await p2.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#pageContent table.problems tr'))
      .filter((tr) => tr.querySelector('td.id'));
    if (!rows.length) return { rows: 0 };
    rows.forEach((r, i) => { r.dataset.cfmPstat = i % 3 === 2 ? 'try' : 'ok'; });
    const tr = rows[0];
    const a = tr.querySelector('td.id > a');
    const acs = getComputedStyle(a);
    const trs = getComputedStyle(tr);
    const titleTd = tr.cells[1];
    const rowR = tr.getBoundingClientRect();
    const titleR = titleTd.getBoundingClientRect();
    return {
      rows: rows.length,
      letter: {
        text: a.textContent.trim(),
        pos: acs.position,
        fontSize: acs.fontSize,
        weight: acs.fontWeight,
        opacity: acs.opacity,
        color: acs.color
      },
      status: {
        borderLeft: trs.borderLeftWidth + ' ' + trs.borderLeftColor,
        bg: trs.backgroundImage.slice(0, 60)
      },
      /* 题号不再占一列：正文应该贴着行的左内边距开始 */
      titleOffset: Math.round(titleR.left - rowR.left),
      rowH: Math.round(rowR.height)
    };
  });
  await p2.evaluate(() => {
    const t = document.querySelector('#pageContent table.problems');
    if (t) t.scrollIntoView({ block: 'center' });
  });
  await p2.waitForTimeout(300);
  await p2.screenshot({ path: path.join(ROOT, 'preview', '33-比赛题目水印.png') });

  out.overflow = await p2.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth
  }));

  /* ---- 手机尺寸：水印 + 顶栏 logo + 提交面板 ---- */
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true
  });
  await mctx.addInitScript(SCRIPT);
  await mctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:8853')) return route.continue();
    return route.abort();
  });
  const p3 = await mctx.newPage();
  p3.on('pageerror', (e) => errors.push(String(e)));
  await p3.goto('http://localhost:8853/contest/1900', { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(1400);
  await p3.evaluate(() => {
    document.querySelectorAll('#pageContent table.problems tr').forEach((r, i) => {
      if (!r.querySelector('td.id')) return;
      r.dataset.cfmPstat = i % 3 === 2 ? 'try' : 'ok';
    });
    const t = document.querySelector('#pageContent table.problems');
    if (t) t.scrollIntoView({ block: 'center' });
  });
  await p3.waitForTimeout(300);
  await p3.screenshot({ path: path.join(ROOT, 'preview', '34-比赛题目水印-手机.png') });
  out.mobileContest = await p3.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
    barTitle: (() => {
      const t = document.getElementById('cfmBarTitle');
      const r = t.getBoundingClientRect();
      return { text: t.textContent.slice(0, 24), w: Math.round(r.width), clipped: t.scrollWidth > t.clientWidth };
    })(),
    logo: (() => {
      const i = document.querySelector('.cfm-bar-logo img');
      return i ? [Math.round(i.getBoundingClientRect().width), Math.round(i.getBoundingClientRect().height)] : null;
    })()
  }));
  await p3.screenshot({ path: path.join(ROOT, 'preview', '35-顶栏logo-手机.png') });

  await p3.goto('http://localhost:8853/contest/1900/problem/A', { waitUntil: 'domcontentloaded' });
  await p3.waitForTimeout(1500);
  await p3.evaluate(() => {
    const c = document.getElementById('cfmSubmitPanel');
    if (c) c.scrollIntoView({ block: 'end' });
  });
  await p3.waitForTimeout(400);
  await p3.screenshot({ path: path.join(ROOT, 'preview', '36-提交面板-手机.png') });
  out.mobileProblem = await p3.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: window.innerWidth,
    panelW: (() => {
      const c = document.getElementById('cfmSubmitPanel');
      return c ? Math.round(c.getBoundingClientRect().width) : 0;
    })()
  }));

  const p4 = await ctx.newPage();
  p4.on('pageerror', (e) => errors.push(String(e)));
  await ctx.route('**/problemset/submit', (route) => route.fulfill({
    status: 200, contentType: 'text/html',
    body: rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', 'submit-form.html'), 'utf8')
      .replace('submittedProblemIndex', 'submittedProblemCode')
      .replace('/contest/1900/submit', '/problemset/submit'))
  }));
  await p4.goto('http://localhost:8853/problemset/problem/1/A', { waitUntil: 'domcontentloaded' });
  await p4.waitForTimeout(1500);
  await p4.evaluate(() => document.getElementById('cfmSubmitPanel')
    .dispatchEvent(new FocusEvent('focusin', { bubbles: true })));
  await p4.waitForTimeout(900);
  out.problemsetPanel = await p4.evaluate(() => {
    const card = document.getElementById('cfmSubmitPanel');
    const form = card && card.querySelector('form');
    const hidden = {};
    if (form) form.querySelectorAll('input[type="hidden"]').forEach((n) => { hidden[n.name] = n.value; });
    return { action: form ? form.getAttribute('action') : null, hidden };
  });

  out.errors = errors;
  console.log(JSON.stringify(out, null, 2));
  await browser.close();
  server.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
