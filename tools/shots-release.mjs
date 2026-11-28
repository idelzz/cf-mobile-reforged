// 生成发布用的新截图（不参与回归测试）
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const AVATAR = '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">' +
  '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b7de9"/><stop offset="1" stop-color="#1a5fc4"/></linearGradient></defs>' +
  '<rect width="256" height="256" fill="url(#g)"/><text x="128" y="170" text-anchor="middle" font-family="Segoe UI, Arial" font-size="150" font-weight="700" fill="#fff">T</text></svg>';
const OUT = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const PAGES = {
  '/problemset': 'problemset.html',
  '/problemset/problem/1/A': 'problem.html',
  '/contest/1900': 'contest.html',
  '/contest/1900/standings': 'standings.html',
  '/problemset/submit': 'submit-form.html'
};

function rewrite(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"')
    .replace(/<div class="lang-chooser">/, '<div class="lang-chooser"><a href="/profile/tourist" style="display:none">tourist</a>');
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (/^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(AVATAR);
  }
  if (u.pathname === '/images/codeforces-logo.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    return res.end(fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png')));
  }
  const file = PAGES[u.pathname];
  if (!file) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewrite(fs.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')));
});

await new Promise((r) => server.listen(8794, r));
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true
});

async function shot(name, url, opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: opts.desktop ? false : true,
    hasTouch: opts.desktop ? false : true,
    colorScheme: opts.dark ? 'dark' : 'light'
  });
  await ctx.addInitScript(SCRIPT);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8794' + url, { waitUntil: 'load' });
  await page.waitForTimeout(opts.wait || 900);

  if (opts.scrollTo) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70);
    }, opts.scrollTo);
    await page.waitForTimeout(350);
  }
  if (opts.submitPanel) {
    await page.evaluate(() => {
      const panel = document.getElementById('cfmSubmitPanel');
      if (panel) panel.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(900);
    await page.evaluate(() => {
      const ta = document.querySelector('#cfmSubmitPanel textarea');
      if (ta) {
        ta.value = '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n\n    int n;\n    cin >> n;\n    vector<int> a(n);\n    for (int &x : a) cin >> x;\n\n    long long ans = 0;\n    for (int i = 0; i < n; i++) ans += a[i];\n    cout << ans << "\\n";\n    return 0;\n}';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: path.join(OUT, 'release-' + name + '.png') });
  console.log('shot', name, 'errors', errors.slice(0, 2));
  await ctx.close();
}

await shot('problemset', '/problemset');
await shot('problem', '/problemset/problem/1/A');
await shot('submit', '/problemset/problem/1/A', { submitPanel: true, wait: 1000 });
await shot('standings', '/contest/1900/standings', { scrollTo: 'table.standings' });
await shot('problem-dark', '/problemset/problem/1/A', { dark: true });
await shot('contest', '/contest/1900');
await shot('desktop', '/problemset', { desktop: true, viewport: { width: 1440, height: 900 } });

await browser.close();
server.close();
