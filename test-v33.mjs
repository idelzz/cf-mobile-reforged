// v3.3 回归：Cloudflare 验证页不再被接管 + 提交三连的根因修复
//  1) Cloudflare challenge 页必须原样保留（验证组件消失 = 所有 POST 被踢回主页）
//  2) 题库题内联提交必须发 submittedProblemCode=1900A，不能发 submittedProblemIndex=A
//  3) 比赛题必须发 submittedProblemIndex=A
//  4) 提交页有 Turnstile 时不在题面硬 POST，改为「带入官方提交页」
//  5) 提交页不搬 #pageContent / 不搬 form，不重载 Turnstile iframe
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCRIPT = fs.readFileSync(path.join(ROOT, 'cf-mobile-reforged.user.js'), 'utf8');
const LOGO = fs.readFileSync(path.join(ROOT, 'fixtures', 'codeforces-logo.png'));
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const BASE_FORM = fs.readFileSync(path.join(ROOT, 'fixtures', 'submit-real.html'), 'utf8');

const CHALLENGE = '<!DOCTYPE html><html lang="zh-cn"><head><meta charset="utf-8">' +
  '<meta http-equiv="content-security-policy" content="default-src \'none\'; script-src https://challenges.cloudflare.com">' +
  '<title>请稍候…</title><style id="cf-chl-style">.cf-turnstile{display:block;min-height:65px}</style></head>' +
  '<body><div class="main-wrapper"><div class="main-content">' +
  '<h2>正在进行安全验证</h2><p>本网站使用安全服务防护恶意自动程序。</p>' +
  '<div class="cf-turnstile" data-sitekey="test-site-key"><div id="cf-chl-widget">请验证您是真人</div></div>' +
  '<div class="footer"><div class="footer-inner"><span>Ray ID: test</span></div></div>' +
  '</div></div><script>window._cf_chl_opt={cType:"managed"};</script></body></html>';

const HOME = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta name="X-Csrf-Token" content="tok-home"><title>Codeforces</title></head>' +
  '<body><div id="body"><div id="pageContent"><h1>Home</h1></div></div></body></html>';

const SUBMISSIONS = '<!DOCTYPE html><html><head><meta charset="utf-8">' +
  '<meta name="X-Csrf-Token" content="tok-csrf"><title>Submissions</title></head>' +
  '<body><div id="body"><div id="pageContent"><h1>Submissions</h1></div></div></body></html>';

function formFor(kind, turnstile) {
  let s = BASE_FORM;
  if (kind === 'contest') {
    s = s.replace('<input type="text" name="submittedProblemCode" value="">',
      '<select name="submittedProblemIndex"><option value="">Select</option><option value="A">A</option><option value="B">B</option></select>');
  }
  if (turnstile) {
    s = s.replace('<input type="submit" class="submit" value="Submit">',
      '<div class="cf-turnstile" data-sitekey="test-site-key"></div>' +
      '<input type="hidden" name="cf-turnstile-response" value="">' +
      '<input type="submit" class="submit" value="Submit">');
  }
  return s;
}

const posts = [];
let TURNSTILE = false;
let UNO = false;
let TOGGLE_FAILS = 0;
let KICK_ONCE = false;
const PORT = 8883;
const ORIGIN = 'http://127.0.0.1:' + PORT;
function rewritePage(file) {
  return fs.readFileSync(path.join(ROOT, 'fixtures', file), 'utf8')
    .replace(/<link[^>]+rel="stylesheet"[^>]*>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/(src|href)="(?:https?:)?\/\/(?!localhost)[^"]*"/g, (m, a) => a + '="/blank"')
    .replace(/<body([^>]*)>/i, '<body$1><div id="header"><div class="lang-chooser"><a href="/profile/test">test</a><a href="/logout">Logout</a></div></div>');
}

/** 模拟真实 CF 的 toggle 响应：回一张「勾选状态已经切换」的 standings 页。
 *  cron 里 newShowUnofficialValue 是「下一次要设成的值」，所以成功切换后它要反过来。 */
function standingsPage(checked, csrf) {
  let s = rewritePage('standings-real.html');
  s = s.replace(/(<meta name="X-Csrf-Token" content=")[^"]+/, '$1' + csrf);
  s = s.replace(/<form action="" method="post" class="toggle-show-unofficial"[\s\S]*?<\/form>/,
    '<form action="" method="post" class="toggle-show-unofficial">' +
    '<input type="hidden" name="csrf_token" value="' + csrf + '">' +
    '<input type="hidden" name="action" value="toggleShowUnofficial">' +
    '<input type="hidden" name="newShowUnofficialValue" value="' + (checked ? 'false' : 'true') + '">' +
    '<input name="showUnofficial" id="showUnofficial" type="checkbox"' + (checked ? ' checked' : '') + '>' +
    '<label for="showUnofficial">show unofficial</label>' +
    '</form>');
  return s;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://local');
  if (req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      posts.push({ url: u.pathname, body });
      if (u.pathname === '/contest/1900/standings') {
        const m = body.match(/newShowUnofficialValue=([^&\r\n]+)/) ||
          body.match(/name="newShowUnofficialValue"[\s\S]{0,40}(true|false)/);
        const desired = m ? m[1] === 'true' : body.indexOf('showUnofficial=on') >= 0;
        if (KICK_ONCE) {
          KICK_ONCE = false;
          res.writeHead(302, { Location: '/' });
          res.end();
          return;
        }
        if (TOGGLE_FAILS > 0) {
          TOGGLE_FAILS--;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(standingsPage(UNO, 'tok-fail-' + TOGGLE_FAILS));
        }
        UNO = desired;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(standingsPage(UNO, 'tok-ok'));
      }
      res.writeHead(302, { Location: '/submissions' });
      res.end();
    });
    return;
  }
  if (u.pathname === '/__turnstile') {
    TURNSTILE = u.searchParams.get('on') === '1';
    res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(String(TURNSTILE));
  }
  if (u.pathname === '/__toggle') {
    UNO = u.searchParams.get('uno') === '1';
    TOGGLE_FAILS = parseInt(u.searchParams.get('fails') || '0', 10) || 0;
    KICK_ONCE = u.searchParams.get('kick') === '1';
    res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok');
  }
  if (u.pathname === '/contest/1900/submission/400194825') {
    // 新版提交页：测试详情模板靠官方 CSS 隐藏，没有内联 style。
    const s = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="X-Csrf-Token" content="tok-csrf"><title>Submission</title></head><body>' +
      '<div id="body"><div id="pageContent"><div class="tests-placeholder">' +
      '<div class="roundbox testResultBoxPrototype borderTopRound">' +
      '<div class="caption titled"><span class="test">?</span></div>' +
      '<div class="infoline tm_infoline"><strong>Time</strong>: <span class="timeConsumed">?</span> ms, <strong>memory</strong>: <span class="memoryConsumed">?</span> KB</div>' +
      '<div class="infoline verdict_infoline"><div class="verdict_type">Verdict: <span class="verdict">?</span></div></div>' +
      '<div class="file input-view"><div class="name">Input</div><div class="text"><pre class="input">?</pre></div></div>' +
      '<div class="file output-view"><div class="name">Participant\'s output</div><div class="text"><pre class="output">?</pre></div></div>' +
      '<div class="file checker-comment-view"><div class="name">Checker comment</div><div class="text"><pre class="checkerComment">?</pre></div></div>' +
      '<div class="file diagnostics-result-comment-view"><div class="name">Diagnostics</div><div class="text"><pre class="diagnostics">?</pre></div></div>' +
      '</div></div></div></div></body></html>';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(s);
  }
  if (u.pathname === '/contest/1900/status') {
    // 模拟新版 CF：测试详情模板不再带内联 display:none，只靠官方 CSS 隐藏。
    const s = rewritePage('status.html')
      .replace('<div class="test-for-popup-proto" style="display:none;">', '<div class="test-for-popup-proto">');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(s);
  }
  if (u.pathname === '/contest/1900/standings') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(standingsPage(UNO, 'tok-csrf'));
  }
  if (u.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(HOME);
  }
  if (u.pathname === '/blank') { res.writeHead(200, { 'Content-Type': 'image/gif' }); return res.end(GIF); }
  if (u.pathname === '/images/codeforces-logo.png' || /^\/userpic\//.test(u.pathname)) {
    res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(LOGO);
  }
  if (u.pathname === '/problemset/submit' && u.searchParams.has('__cf_chl_rt_tk')) {
    res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(CHALLENGE);
  }
  if (u.pathname === '/problemset/submit' && u.searchParams.get('challenge') === '1') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(CHALLENGE);
  }
  if (u.pathname === '/problemset/submit') {
    const turnstile = TURNSTILE || u.searchParams.get('turnstile') === '1';
    let html = formFor('problemset', turnstile);
    if (u.searchParams.get('ace') === '1') {
      html = html.replace('</form>',
        '<div id="editor"></div></form>' +
        '<script>window.ace={edit:function(el){return{setValue:function(c){el.setAttribute("data-code",c);document.getElementById("sourceCodeTextarea").value=c;}};}};</script>');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (u.pathname === '/contest/1900/submit') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(formFor('contest', false));
  }
  if (u.pathname === '/submissions') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(SUBMISSIONS);
  }
  const pages = {
    '/problemset/problem/1900/A': 'problem-real.html',
    '/contest/1900/problem/A': 'contest-problem.html'
  };
  const f = pages[u.pathname];
  if (!f) { res.writeHead(404); return res.end('x'); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(rewritePage(f));
});
await new Promise((r) => server.listen(PORT, r));
console.log('server', PORT);

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true
});
const out = { checks: [] };
function check(name, ok, detail) {
  out.checks.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
}
async function open(url, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true
  });
  await ctx.addInitScript('if (window.top === window) { ' + SCRIPT + ' }');
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ORIGIN + url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(opts.wait || 900);
  return { ctx, page, errors };
}

/* 1. Cloudflare 挑战页（带 __cf_chl_rt_tk）：一丁点都不能动 */
{
  const { ctx, page, errors } = await open('/problemset/submit?__cf_chl_rt_tk=test-token');
  const st = await page.evaluate(() => ({
    bar: !!document.querySelector('.cfm-bar'),
    ourStyle: !!document.querySelector('style[data-cfm]'),
    styles: document.querySelectorAll('style').length,
    styleText: (document.querySelector('#cf-chl-style') || {}).textContent || '',
    widget: !!document.querySelector('.cf-turnstile'),
    title: document.title
  }));
  check('挑战页：没有注入自绘顶栏', st.bar === false, st.bar);
  check('挑战页：没有注入我们的 <style>', st.ourStyle === false, st.ourStyle);
  check('挑战页：Cloudflare 自己的 <style> 还在', st.styles >= 1 && st.styleText.indexOf('cf-turnstile') >= 0, st.styles);
  check('挑战页：Turnstile 组件还在', st.widget === true, st.widget);
  check('挑战页：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 2. 无 query 的挑战页（靠 CSP meta 识别）同样不能动 */
{
  const { ctx, page } = await open('/problemset/submit?challenge=1', { wait: 1200 });
  const st = await page.evaluate(() => ({
    bar: !!document.querySelector('.cfm-bar'),
    ourStyle: !!document.querySelector('style[data-cfm]'),
    widget: !!document.querySelector('.cf-turnstile')
  }));
  check('挑战页(clean URL)：没有注入顶栏', st.bar === false, st.bar);
  check('挑战页(clean URL)：Turnstile 还在', st.widget === true, st.widget);
  await ctx.close();
}

/* 2b. status 测试详情模板：官方 CSS 被剥掉后不能把 Time: ? / Input ? / 复制 露出来，
      也不能提前包 .cfm-codecard 或塞 .cfm-copy（CF clone 后会重复）。 */
{
  const { ctx, page, errors } = await open('/contest/1900/status');
  const st = await page.evaluate(() => {
    const n = document.querySelector('.test-for-popup-proto');
    return n ? {
      display: getComputedStyle(n).display,
      cards: n.querySelectorAll('.cfm-codecard').length,
      copies: n.querySelectorAll('.cfm-copy').length
    } : null;
  });
  check('status 模板：仍被隐藏', st && st.display === 'none', st);
  check('status 模板：没有被包 .cfm-codecard', st && st.cards === 0, st && st.cards);
  check('status 模板：没有被塞 .cfm-copy', st && st.copies === 0, st && st.copies);
  check('status 模板：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 2c. 新版提交页测试详情模板：同样不能把 ? 占位露出来。 */
{
  const { ctx, page, errors } = await open('/contest/1900/submission/400194825');
  const st = await page.evaluate(() => {
    const n = document.querySelector('.testResultBoxPrototype');
    return n ? {
      display: getComputedStyle(n).display,
      cards: n.querySelectorAll('.cfm-codecard').length,
      copies: n.querySelectorAll('.cfm-copy').length
    } : null;
  });
  check('新版测试模板：仍被隐藏', st && st.display === 'none', st);
  check('新版测试模板：没有被包 .cfm-codecard', st && st.cards === 0, st && st.cards);
  check('新版测试模板：没有被塞 .cfm-copy', st && st.copies === 0, st && st.copies);
  check('新版测试模板：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 3. 题库题：必须发 submittedProblemCode=1900A */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/problemset/problem/1900/A');
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = 'int main(){return 0;}';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(500);
  await page.waitForFunction(() => {
    const b = document.querySelector('#cfmSubmitPanel button[type="submit"]');
    return b && !b.disabled;
  }, null, { timeout: 8000 }).catch(() => {});
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1800);
  const post = posts.find((p) => p.url === '/problemset/submit');
  check('题库提交：POST 到 /problemset/submit', !!post, posts.map((p) => p.url));
  check('题库提交：携带 submittedProblemCode=1900A',
    !!post && /name="submittedProblemCode"[\s\S]{0,40}1900A/.test(post.body), post && post.body.slice(0, 500));
  check('题库提交：没有发 submittedProblemIndex',
    !!post && !/name="submittedProblemIndex"/.test(post.body), null);
  check('题库提交：携带 source 与 _tta',
    !!post && /name="source"[\s\S]{0,80}int main/.test(post.body) && /name="_tta"[\s\S]{0,40}tta-value/.test(post.body), null);
  check('题库提交：成功落点后导航到提交记录', page.url() === ORIGIN + '/submissions', page.url());
  check('题库提交：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 4. 比赛题：必须发 submittedProblemIndex=A */
{
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/problem/A');
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = 'int main(){return 0;}';
  });
  await page.waitForTimeout(500);
  await page.waitForFunction(() => {
    const b = document.querySelector('#cfmSubmitPanel button[type="submit"]');
    return b && !b.disabled;
  }, null, { timeout: 8000 }).catch(() => {});
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1800);
  const post = posts.find((p) => p.url === '/contest/1900/submit');
  check('比赛提交：POST 到 /contest/1900/submit', !!post, posts.map((p) => p.url));
  check('比赛提交：携带 submittedProblemIndex=A',
    !!post && /name="submittedProblemIndex"[\s\S]{0,40}A/.test(post.body), post && post.body.slice(0, 500));
  check('比赛提交：没有发 submittedProblemCode',
    !!post && !/name="submittedProblemCode"/.test(post.body), null);
  check('比赛提交：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 5. 有 Turnstile：不硬 POST，改为打开官方提交页并带入代码/题目/语言 */
{
  posts.length = 0;
  await fetch(ORIGIN + '/__turnstile?on=1');
  const { ctx, page, errors } = await open('/problemset/problem/1900/A');
  await page.evaluate(() => {
    const ta = document.querySelector('#cfmSubmitPanel textarea');
    ta.value = 'int main(){return 0;}';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(500);
  await page.locator('#cfmSubmitPanel button[type="submit"]').click();
  await page.waitForTimeout(1800);
  check('Turnstile：没有从题面硬 POST', posts.length === 0, posts.map((p) => p.url));
  check('Turnstile：已经导航到官方提交页', page.url() === ORIGIN + '/problemset/submit', page.url());
  const st = await page.evaluate(() => ({
    banner: !!document.getElementById('cfmPendingBanner'),
    ta: (document.querySelector('#sourceCodeTextarea') || {}).value || '',
    code: (document.querySelector('[name="submittedProblemCode"]') || {}).value || '',
    lang: (document.querySelector('select[name="programTypeId"]') || {}).value || ''
  }));
  check('Turnstile：提交页显示「代码已带入」提示', st.banner, st.banner);
  check('Turnstile：代码已带入 textarea', st.ta.indexOf('int main') >= 0, st.ta);
  check('Turnstile：题目已带入 1900A', st.code === '1900A', st.code);
  check('Turnstile：语言已带入', st.lang === '54', st.lang);
  check('Turnstile：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
  await fetch(ORIGIN + '/__turnstile?on=0');
}

/* 6. 提交页：不搬 #pageContent / 不搬 form / 保留 Turnstile 自己的 <style> */
{
  const { ctx, page, errors } = await open('/problemset/submit?turnstile=1', { wait: 1200 });
  const st = await page.evaluate(() => {
    const pc = document.getElementById('pageContent');
    const form = document.querySelector('form.submit-form');
    return {
      pcParent: pc && pc.parentNode && pc.parentNode.id,
      formParent: form && form.parentNode && form.parentNode.className,
      formClass: form && form.className,
      widget: !!document.querySelector('.cf-turnstile'),
      styleCount: document.querySelectorAll('style').length
    };
  });
  check('提交页：不动 #pageContent 的父级', st.pcParent === 'body', st.pcParent);
  check('提交页：form 没有被搬进新卡片', /submit-form-wrap/.test(st.formParent || ''), st.formParent);
  check('提交页：form 只是加了 cfm-card 类', /cfm-card/.test(st.formClass || ''), st.formClass);
  check('提交页：Turnstile 还在', st.widget === true, st.widget);
  check('提交页：官方 <style> 没被误删', st.styleCount >= 1, st.styleCount);
  check('提交页：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 7. show unofficial：成功时只 POST 一次，reload 后状态真的是勾选 */
{
  await fetch(ORIGIN + '/__toggle?uno=0&fails=0');
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  await page.evaluate(() => {
    window.__probe = 'alive';
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.checked = true;
    f.requestSubmit();
  });
  await page.waitForTimeout(3500);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    probe: window.__probe || null,
    checked: (document.querySelector('input[name="showUnofficial"]') || {}).checked,
    tip: (document.querySelector('.cfm-uno-tip') || {}).textContent || ''
  }));
  const n = posts.filter((p) => p.url === '/contest/1900/standings').length;
  check('toggle：成功时 POST 到 standings', n === 1, n);
  check('toggle：顶层仍在 standings', st.url === '/contest/1900/standings', st.url);
  check('toggle：成功后 reload 了一次', st.probe === null, st.probe);
  check('toggle：reload 后真的是勾选状态', st.checked === true, st.checked);
  check('toggle：成功时不显示错误提示', !/没有生效/.test(st.tip), st.tip);
  check('toggle：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 8. show unofficial：第一次 CF 没应用 → reload 后自动重试一次并成功 */
{
  await fetch(ORIGIN + '/__toggle?uno=0&fails=1');
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  await page.evaluate(() => {
    window.__probe = 'alive';
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.checked = true;
    f.requestSubmit();
  });
  await page.waitForTimeout(6500);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    probe: window.__probe || null,
    checked: (document.querySelector('input[name="showUnofficial"]') || {}).checked,
    tip: (document.querySelector('.cfm-uno-tip') || {}).textContent || ''
  }));
  const n = posts.filter((p) => p.url === '/contest/1900/standings').length;
  check('toggle 重试：第一次失败后确实重试了（2 次 POST）', n >= 2, n);
  check('toggle 重试：重试成功后 reload', st.probe === null, st.probe);
  check('toggle 重试：reload 后状态已切换', st.checked === true, st.checked);
  check('toggle 重试：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 9. show unofficial：两次都没应用 → 停在刷新后的页面，提示并保持真实状态 */
{
  await fetch(ORIGIN + '/__toggle?uno=0&fails=2');
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  await page.evaluate(() => {
    window.__probe = 'alive';
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.checked = true;
    f.requestSubmit();
  });
  await page.waitForTimeout(9000);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    probe: window.__probe || null,
    checked: (document.querySelector('input[name="showUnofficial"]') || {}).checked,
    tip: (document.querySelector('.cfm-uno-tip') || {}).textContent || ''
  }));
  const n = posts.filter((p) => p.url === '/contest/1900/standings').length;
  check('toggle 失败：两次都失败后停在 standings', st.url === '/contest/1900/standings', st.url);
  check('toggle 失败：最终保持真实的未勾选状态', st.checked === false, st.checked);
  check('toggle 失败：就地提示没有生效', /没有生效/.test(st.tip), st.tip);
  check('toggle 失败：只重试一次（2 次 POST）', n === 2, n);
  check('toggle 失败：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 10. show unofficial：从「已勾选」切回「未勾选」也要成功 */
{
  await fetch(ORIGIN + '/__toggle?uno=1&fails=0');
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  const before = await page.evaluate(() => (document.querySelector('input[name="showUnofficial"]') || {}).checked);
  await page.evaluate(() => {
    window.__probe = 'alive';
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.checked = false;
    f.requestSubmit();
  });
  await page.waitForTimeout(3500);
  const st = await page.evaluate(() => ({
    probe: window.__probe || null,
    checked: (document.querySelector('input[name="showUnofficial"]') || {}).checked
  }));
  check('toggle 关闭：切换前是勾选状态', before === true, before);
  check('toggle 关闭：成功 reload', st.probe === null, st.probe);
  check('toggle 关闭：reload 后是未勾选状态', st.checked === false, st.checked);
  check('toggle 关闭：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 11. show unofficial：第一次 POST 被 CF 302 回主页 → 回榜单后自动重试成功 */
{
  await fetch(ORIGIN + '/__toggle?uno=0&fails=0&kick=1');
  posts.length = 0;
  const { ctx, page, errors } = await open('/contest/1900/standings');
  await page.evaluate(() => {
    window.__probe = 'alive';
    const f = document.querySelector('form.toggle-show-unofficial');
    const cb = f.querySelector('input[name="showUnofficial"]');
    cb.checked = true;
    f.requestSubmit();
  });
  await page.waitForTimeout(9000);
  const st = await page.evaluate(() => ({
    url: location.pathname,
    probe: window.__probe || null,
    checked: (document.querySelector('input[name="showUnofficial"]') || {}).checked,
    tip: (document.querySelector('.cfm-uno-tip') || {}).textContent || ''
  }));
  const n = posts.filter((p) => p.url === '/contest/1900/standings').length;
  check('toggle 被踢主页：最终回到 standings', st.url === '/contest/1900/standings', st.url);
  check('toggle 被踢主页：自动重试后切换成功', st.checked === true, st.checked);
  check('toggle 被踢主页：确实重试了（2 次 POST）', n >= 2, n);
  check('toggle 被踢主页：无脚本报错', errors.length === 0, errors.slice(0, 2));
  await ctx.close();
}

/* 8. 提交页的 Ace 编辑器也能收到带入的代码（真 CF 用的是 Ace） */
{
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true
  });
  await ctx.addInitScript(SCRIPT);
  await ctx.addInitScript(() => {
    try {
      sessionStorage.setItem('cfm:pending-submit', JSON.stringify({
        v: 1, at: Date.now(), code: 'int ace(){return 1;}', lang: '54',
        cid: '1900', index: 'A', kind: 'problemset', label: 'A. Test',
        problemUrl: '/problemset/problem/1900/A'
      }));
    } catch (e) { /* ignore */ }
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(ORIGIN + '/problemset/submit?ace=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const st = await page.evaluate(() => ({
    ace: (document.getElementById('editor') || {}).getAttribute ? document.getElementById('editor').getAttribute('data-code') : '',
    ta: (document.querySelector('#sourceCodeTextarea') || {}).value || '',
    code: (document.querySelector('[name="submittedProblemCode"]') || {}).value || '',
    banner: !!document.getElementById('cfmPendingBanner')
  }));
  check('Ace：页面世界的编辑器收到代码', (st.ace || '').indexOf('int ace') >= 0, st.ace);
  check('Ace：textarea 也有代码', st.ta.indexOf('int ace') >= 0, st.ta);
  check('Ace：题目带入 1900A', st.code === '1900A', st.code);
  check('Ace：提示条出现', st.banner, st.banner);
  check('Ace：无脚本报错', errors.length === 0, errors.slice(0, 2));
  // 点官方提交按钮，确认带入的 source 真的进了 POST
  posts.length = 0;
  await page.locator('input.submit').click();
  await page.waitForTimeout(1200);
  const post = posts.find((p) => p.url === '/problemset/submit');
  check('Ace：官方提交按钮发出的 POST 带源码',
    !!post && /name="source"[\s\S]{0,80}int ace/.test(post.body), post && post.body.slice(0, 400));
  await ctx.close();
}

const failed = out.checks.filter((c) => !c.ok);
out.total = out.checks.length;
out.failed = failed.length;
out.errors = failed;
console.log(JSON.stringify(out, null, 2));
await browser.close();
server.close();
process.exit(failed.length ? 1 : 0);
