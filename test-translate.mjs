// 翻译链路 e2e：AI(DeepSeek) / 有道 签名 / 三种模式 / 缓存 / 沉浸模式
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function rw(html) {
  return html
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"');
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname === '/problemset/problem/1/A') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(rw(fs.readFileSync(path.join(ROOT, 'fixtures/problem.html'), 'utf8')));
  }
  res.writeHead(404); res.end();
});

const report = {};
let aiCalls = 0;
let ydCalls = 0;
let ydSignOk = null;

(async () => {
  await new Promise((r) => server.listen(8796, r));
  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true
  });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true
  });
  await ctx.addInitScript(SCRIPT);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));

  // ── DeepSeek 假接口 ──
  await page.route('**/chat/completions', async (route) => {
    aiCalls++;
    const body = route.request().postDataJSON();
    const arr = JSON.parse(body.messages[1].content);
    const out = arr.map((t) => '【译】' + t);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({ t: out }) } }] })
    });
  });

  // ── 有道假接口（顺便校验签名） ──
  await page.route('**/openapi.youdao.com/**', async (route) => {
    ydCalls++;
    const qs = new URLSearchParams(route.request().postData() || '');
    const q = qs.get('q') || '';
    const key = qs.get('appKey');
    const salt = qs.get('salt');
    const curtime = qs.get('curtime');
    const sign = qs.get('sign');
    const input = q.length <= 20 ? q : q.slice(0, 10) + q.length + q.slice(-10);
    const expect = crypto.createHash('sha256').update(key + input + salt + curtime + 'SECRET').digest('hex');
    ydSignOk = sign === expect;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ errorCode: '0', translation: ['有道译文'] })
    });
  });

  // 先写入配置：AI + DeepSeek key
  await page.goto('http://localhost:8796/problemset/problem/1/A', { waitUntil: 'load' });
  await page.evaluate(() => {
    localStorage.setItem('cfm:tr:cfg', JSON.stringify({
      provider: 'ai', target: 'zh', mode: 'bi',
      ai: { key: 'sk-test', base: 'https://api.deepseek.com', model: 'deepseek-chat' }
    }));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);

  report.readbar = await page.evaluate(() => !!document.querySelector('.cfm-readbar'));
  report.modeInit = await page.getAttribute('html', 'data-cfm-tr');

  // 点击「翻译这道题」
  await page.click('#cfmTrGo');
  await page.waitForFunction(() => {
    const n = document.querySelectorAll('.cfm-tr:not(.is-pending)');
    return n.length > 3;
  }, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);

  report.ai = await page.evaluate(() => {
    const tr = Array.prototype.slice.call(document.querySelectorAll('.cfm-tr'));
    const src = document.querySelectorAll('.problem-statement .cfm-src');
    const html = tr.map((n) => n.innerHTML).join('\n');
    return {
      trCount: tr.length,
      srcCount: src.length,
      tokensLeft: (document.body.innerText.match(/⟦/g) || []).length,
      hasRestoredMath: /<i>n<\/i>|<span class="tex-span">|<mjx-container/.test(html),
      firstText: (tr[0] ? tr[0].textContent : '').slice(0, 60),
      titleTranslated: !!document.querySelector('.cfm-tr--title'),
      status: (document.querySelector('#cfmTrStatus') || {}).textContent
    };
  });
  report.aiCallsAfterFirst = aiCalls;

  // 模式切换
  await page.click('[data-tr-mode="only"]');
  await page.waitForTimeout(250);
  report.onlyMode = await page.evaluate(() => {
    const s = document.querySelector('.problem-statement .cfm-src');
    const t = document.querySelector('.cfm-tr');
    return { srcDisplay: s ? getComputedStyle(s).display : null, trDisplay: t ? getComputedStyle(t).display : null };
  });
  await page.click('[data-tr-mode="orig"]');
  await page.waitForTimeout(250);
  report.origMode = await page.evaluate(() => {
    const s = document.querySelector('.problem-statement .cfm-src');
    const t = document.querySelector('.cfm-tr');
    return { srcDisplay: s ? getComputedStyle(s).display : null, trDisplay: t ? getComputedStyle(t).display : null };
  });
  await page.click('[data-tr-mode="bi"]');
  await page.waitForTimeout(200);

  // 缓存：重进页面再翻一次，不应该再发请求
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  aiCalls = 0;
  await page.click('#cfmTrGo');
  await page.waitForTimeout(1500);
  report.cache = await page.evaluate(() => document.querySelectorAll('.cfm-tr').length);
  report.aiCallsWithCache = aiCalls;

  // 沉浸模式
  await page.click('#cfmImmBtn');
  await page.waitForTimeout(350);
  report.imm = await page.evaluate(() => ({
    on: document.documentElement.classList.contains('cfm-imm'),
    bar: getComputedStyle(document.querySelector('.cfm-bar')).display,
    readbar: getComputedStyle(document.querySelector('.cfm-readbar')).display,
    exitVisible: getComputedStyle(document.querySelector('.cfm-imm-exit')).display
  }));
  await page.screenshot({ path: path.join(ROOT, 'shots', 'immersion.png') });
  await page.click('.cfm-imm-exit');
  await page.waitForTimeout(300);
  report.immOff = await page.evaluate(() => document.documentElement.classList.contains('cfm-imm'));

  // 有道路径 + 签名
  await page.evaluate(() => {
    localStorage.setItem('cfm:tr:cfg', JSON.stringify({
      provider: 'youdao', target: 'zh', mode: 'bi',
      youdao: { key: 'APPKEY', secret: 'SECRET' }
    }));
    localStorage.removeItem('cfm:tr:cache');
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(500);
  await page.click('#cfmTrGo');
  await page.waitForTimeout(2500);
  report.youdao = await page.evaluate(() => ({
    tr: document.querySelectorAll('.cfm-tr').length,
    status: (document.querySelector('#cfmTrStatus') || {}).textContent
  }));
  report.youdao.signValid = ydSignOk;
  report.youdao.calls = ydCalls;

  report.errors = errors.slice(0, 5);
  console.log(JSON.stringify(report, null, 1));

  await browser.close();
  server.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
