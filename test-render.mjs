// 离线验收台：真实快照 + 诱饵样式表 + 真机尺寸渲染
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const OUT = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });

// 如果原版 CSS 没被剥离，页面会变成红底 + 10px 字 + 胶囊 tab——一眼能看出来
const DECOY_CSS = `
html body { background: #ff0000 !important; font-size: 10px !important; }
html { font-size: 10px !important; }
#pageContent { padding: 40px !important; }
.second-level-menu li > a {
  background: #ffff00 !important;
  border-radius: 999px !important;
  text-transform: none !important;
  font-size: 20px !important;
}
.second-level-menu-list { height: 90px !important; }
.problem-statement { padding: 0 !important; border: 6px dashed #00ff00 !important; }
table.standings td, table.standings th { padding: 20px !important; }
.cfm-card, .cfm-readbar { border-radius: 24px !important; }
`;

const PAGES = {
  '/problemset': 'problemset.html',
  '/problemset/problem/1/A': 'problem.html',
  '/contest/1900': 'contest.html',
  '/contest/1900/standings': 'standings.html',
  '/contest/1900/status': 'status.html',
  '/': 'home.html',
  '/catalog': 'catalog.html',
  '/ratings': 'ratings.html'
};

const RUNTIME_HACK = `<script>
  setTimeout(function () {
    // 模拟 CF 运行时注入样式（mobile.css 的 max-height hack + 一个 <link>）
    var s = document.createElement('style');
    s.textContent = 'html * { max-height: 1000000px !important; } body{background:#00f!important}';
    document.head.appendChild(s);
    var l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = '/assets/decoy.css?v=runtime';
    document.head.appendChild(l);
  }, 300);
</script>`;

function rewrite(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '<link rel="stylesheet" href="/assets/decoy.css">')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"')
    .replace(/<\/head>/i, RUNTIME_HACK + '</head>');
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/assets/decoy.css') {
    res.writeHead(200, { 'Content-Type': 'text/css' });
    return res.end(DECOY_CSS);
  }
  if (u.pathname === '/blank') {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    return res.end(GIF);
  }
  const file = PAGES[u.pathname];
  if (file) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')));
  }
  res.writeHead(404); res.end('nope');
});

const results = [];

async function inspect(page) {
  return page.evaluate(() => {
    const cs = (el, p) => (el ? getComputedStyle(el)[p] : null);
    const rect = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; };
    const tabA = document.querySelector('.second-level-menu li.current > a') ||
                 document.querySelector('.second-level-menu li > a');
    const after = tabA ? getComputedStyle(tabA, '::after') : null;
    const card = document.querySelector('.cfm-card, .problem-statement, .cfm-readbar');
    const legacyStyles = Array.prototype.filter.call(document.querySelectorAll('style'), (s) => {
      if (s.hasAttribute('data-cfm')) return false;
      if ((s.id || '').indexOf('MJX') === 0) return false;
      return true;
    });
    return {
      vw: window.innerWidth,
      docW: document.documentElement.scrollWidth,
      shift: document.documentElement.scrollWidth - window.innerWidth,
      bodyBg: cs(document.body, 'backgroundColor'),
      bodyFont: cs(document.body, 'fontSize'),
      legacyLinks: document.querySelectorAll('link[rel~="stylesheet"]').length,
      legacyStyles: legacyStyles.length,
      tab: tabA ? {
        radius: cs(tabA, 'borderRadius'),
        bg: cs(tabA, 'backgroundColor'),
        bgImg: cs(tabA, 'backgroundImage'),
        transform: cs(tabA, 'textTransform'),
        font: cs(tabA, 'fontSize'),
        indicator: after ? { h: after.height, bg: after.backgroundColor, tr: after.transform } : null
      } : null,
      cardRadius: card ? cs(card, 'borderRadius') : null,
      cardBorder: card ? cs(card, 'borderTopWidth') : null,
      tblCount: document.querySelectorAll('.cfm-tbl').length,
      hintCount: document.querySelectorAll('.cfm-scrollhint').length,
      // 公式别渲染两遍：MathJax 2 的 Preview 与辅助 MathML 必须被藏住
      mathjax: (() => {
        const pv = document.createElement('span');
        pv.className = 'MathJax_Preview'; pv.textContent = '$$$1$$$';
        const as = document.createElement('span');
        as.className = 'MJX_Assistive_MathML';
        as.innerHTML = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mn>1</mn></math>';
        document.body.appendChild(pv); document.body.appendChild(as);
        const r = {
          preview: getComputedStyle(pv).display,
          assistiveW: Math.round(as.getBoundingClientRect().width),
          assistiveVis: getComputedStyle(as).clip
        };
        pv.remove(); as.remove();
        return r;
      })(),
      readbar: !!document.querySelector('.cfm-readbar'),
      trBlocks: document.querySelectorAll('.cfm-tr').length,
      srcBlocks: document.querySelectorAll('.problem-statement .cfm-src').length,
      tblW: (() => { const t = document.querySelector('.cfm-tbl'); return t ? rect(t) : null; })(),
      overflowers: Array.prototype.slice.call(document.querySelectorAll('body *'))
        .filter((el) => {
          if (el.closest('.cfm-hscroll') || el.closest('.cfm-tbl') || el.closest('.second-level-menu')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.right > window.innerWidth + 1;
        })
        .slice(0, 4)
        .map((el) => el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').filter(Boolean).slice(0, 2).join('.'))
    };
  });
}

(async () => {
  await new Promise((r) => server.listen(8791, r));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true
  });

  for (const mode of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: mode
    });
    await ctx.addInitScript(SCRIPT);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));

    for (const [urlPath, file] of Object.entries(PAGES)) {
      const name = file.replace('.html', '');
      await page.goto('http://localhost:8791' + urlPath, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      const info = await inspect(page);
      results.push({ page: name, mode, ...info, errors: errors.slice(0, 3) });
      await page.screenshot({ path: path.join(OUT, name + '-' + mode + '.png') });
      if (name === 'problem') {
        await page.evaluate(() => window.scrollTo(0, 1400));
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, name + '-samples-' + mode + '.png') });
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    }
    await ctx.close();
  }

  console.log(JSON.stringify(results, null, 1));
  await browser.close();
  server.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
