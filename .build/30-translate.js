  /* ══════════════════════════════════════════════════════════════════════════
   *  9. 题面翻译
   * ══════════════════════════════════════════════════════════════════════════
   *  设计要点
   *  · 按「块」翻译：p / li / 标题 / 无块级子元素的 div，译文插在原块后面，
   *    结构不变、公式不动，双语/仅译文只是显隐切换，不需要重排页面。
   *  · 行内数学（.tex-span、MathJax、sup/sub、图片）替换成 ⟦n⟧ 占位符后再送翻译，
   *    拿到结果再把原节点塞回去 —— 否则公式会被机器翻译碾碎。
   *  · 三引擎：有道智云 / DeepL / DeepSeek（OpenAI 兼容接口），共用一层请求封装，
   *    油猴环境下走 GM_xmlhttpRequest 绕过 CORS。
   *  · 逐段缓存，同一题切模式 / 重进页面不再重复花钱。
   */

  const TR_PROVIDERS = [
    ['youdao', '有道'],
    ['deepl', 'DeepL'],
    ['ai', 'DeepSeek']
  ];

  const TR_LANGS = [
    ['zh', '简体中文'],
    ['zht', '繁體中文'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['ko', '한국어']
  ];

  const TR_TARGET = {
    youdao: { zh: 'zh-CHS', zht: 'zh-CHT', en: 'en', ja: 'ja', ko: 'ko' },
    deepl: { zh: 'ZH', zht: 'ZH', en: 'EN', ja: 'JA', ko: 'KO' },
    ai: { zh: '简体中文', zht: '繁體中文', en: 'English', ja: '日本語', ko: '한국어' }
  };

  const TR_DEFAULT = {
    provider: 'ai',
    target: 'zh',
    mode: 'bi',
    youdao: { key: '', secret: '' },
    deepl: { key: '' },
    ai: { key: '', base: 'https://api.deepseek.com', model: 'deepseek-chat' }
  };

  let trCfg = null;
  let trCache = null;
  let trBusy = false;

  function trLoadCfg() {
    let raw = kv.get('tr:cfg', '');
    let o = null;
    try { o = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw; } catch (e) { o = null; }
    const cfg = JSON.parse(JSON.stringify(TR_DEFAULT));
    if (o && typeof o === 'object') {
      Object.keys(cfg).forEach((k) => {
        if (k === 'youdao' || k === 'deepl' || k === 'ai') {
          if (o[k]) Object.assign(cfg[k], o[k]);
        } else if (o[k] != null) {
          cfg[k] = o[k];
        }
      });
    }
    return cfg;
  }
  function trSaveCfg() {
    try { kv.set('tr:cfg', JSON.stringify(trCfg)); } catch (e) { /* ignore */ }
  }

  function trLoadCache() {
    if (trCache) return trCache;
    let raw = kv.get('tr:cache', '');
    try { trCache = typeof raw === 'string' ? JSON.parse(raw || '{}') : (raw || {}); } catch (e) { trCache = {}; }
    if (!trCache || typeof trCache !== 'object') trCache = {};
    return trCache;
  }
  function trCacheKey(text) {
    let hh = 2166136261;
    for (let i = 0; i < text.length; i++) { hh ^= text.charCodeAt(i); hh = (hh * 16777619) >>> 0; }
    return trCfg.provider + '|' + trCfg.target + '|' + hh.toString(36) + '|' + text.length;
  }
  function trCacheGet(text) {
    const c = trLoadCache();
    return Object.prototype.hasOwnProperty.call(c, trCacheKey(text)) ? c[trCacheKey(text)] : null;
  }
  function trCacheSet(text, val) {
    const c = trLoadCache();
    c[trCacheKey(text)] = val;
    const keys = Object.keys(c);
    if (keys.length > 600) {
      // 简单的先进先出淘汰
      keys.slice(0, keys.length - 500).forEach((k) => { delete c[k]; });
    }
    try { kv.set('tr:cache', JSON.stringify(c)); } catch (e) { /* 超配额就算了 */ }
  }
  function trClearCache() {
    trCache = {};
    kv.del('tr:cache');
  }

  /* ---- 9.1 请求封装 ---- */

  function gmRequest(opts) {
    const method = opts.method || 'GET';
    const headers = opts.headers || {};
    const timeout = opts.timeout || 30000;
    return new Promise((resolve, reject) => {
      const gm = (typeof GM_xmlhttpRequest === 'function') ? GM_xmlhttpRequest
        : (typeof window.GM_xmlhttpRequest === 'function' ? window.GM_xmlhttpRequest : null);
      if (gm) {
        gm({
          method, url: opts.url, headers, data: opts.body, timeout,
          onload: (r) => resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, text: r.responseText || '' }),
          onerror: () => reject(new Error('网络请求失败（若为跨域问题，请在油猴里允许该域名）')),
          ontimeout: () => reject(new Error('请求超时')),
          onabort: () => reject(new Error('请求被中断'))
        });
        return;
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, timeout);
      fetch(opts.url, { method, headers, body: opts.body, signal: ctrl ? ctrl.signal : undefined })
        .then(async (r) => {
          clearTimeout(timer);
          resolve({ ok: r.ok, status: r.status, text: await r.text() });
        })
        .catch((e) => {
          clearTimeout(timer);
          reject(new Error(e && e.name === 'AbortError' ? '请求超时' : '网络请求失败（可能是跨域限制）'));
        });
    });
  }

  function sha256Hex(input) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const bytes = [];
    if (typeof TextEncoder === 'function') {
      const arr = new TextEncoder().encode(String(input));
      for (let i = 0; i < arr.length; i++) bytes.push(arr[i]);
    } else {
      const s = unescape(encodeURIComponent(String(input)));
      for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    }
    const bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(0, 0, 0, 0);
    bytes.push((bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    const rr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < bytes.length; off += 64) {
      const w = new Array(64);
      for (let i = 0; i < 16; i++) {
        w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) |
               (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], hh = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + hh) | 0;
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  /* ---- 9.2 引擎实现 ---- */

  const YOUDAO_ERR = {
    '101': '缺少必填参数', '102': '不支持的语言类型', '103': '翻译文本过长',
    '108': '应用 ID 无效（检查 appKey）', '110': '无相关服务的订阅',
    '202': '签名校验失败（检查 appSecret）', '206': '时间戳无效',
    '401': '账户已欠费', '411': '访问频率受限', '412': '请求频率超限'
  };

  async function youdaoOne(q) {
    const key = (trCfg.youdao.key || '').trim();
    const secret = (trCfg.youdao.secret || '').trim();
    if (!key || !secret) throw new Error('请先在翻译设置里填写有道 appKey 与 appSecret');
    const salt = String(Date.now() % 1000000) + String(Math.floor(Math.random() * 900) + 100);
    const curtime = String(Math.floor(Date.now() / 1000));
    const input = q.length <= 20 ? q : q.slice(0, 10) + q.length + q.slice(-10);
    const sign = sha256Hex(key + input + salt + curtime + secret);
    const body = 'q=' + encodeURIComponent(q) +
      '&from=auto&to=' + encodeURIComponent(TR_TARGET.youdao[trCfg.target] || 'zh-CHS') +
      '&appKey=' + encodeURIComponent(key) +
      '&salt=' + salt + '&sign=' + sign + '&signType=v3&curtime=' + curtime;
    const r = await gmRequest({
      method: 'POST',
      url: 'https://openapi.youdao.com/api',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    let j = null;
    try { j = JSON.parse(r.text); } catch (e) { throw new Error('有道返回了非 JSON 内容'); }
    if (String(j.errorCode) !== '0') {
      const tip = YOUDAO_ERR[String(j.errorCode)] || '';
      throw new Error('有道错误 ' + j.errorCode + (tip ? '：' + tip : ''));
    }
    return (j.translation || []).join('\n');
  }

  async function youdaoBatch(texts) {
    if (texts.length === 1) return [await youdaoOne(texts[0])];
    const joined = texts.join('\n');
    if (joined.length <= 1800) {
      try {
        const r = await youdaoOne(joined);
        const parts = r.split(/\n+/).map((x) => x.trim());
        if (parts.length === texts.length) return parts;
      } catch (e) { /* 退回逐条 */ }
    }
    const out = [];
    for (const t of texts) out.push(await youdaoOne(t));
    return out;
  }

  async function deeplBatch(texts) {
    const key = (trCfg.deepl.key || '').trim();
    if (!key) throw new Error('请先在翻译设置里填写 DeepL Auth Key');
    const url = /:fx$/i.test(key) ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate';
    const params = new URLSearchParams();
    params.set('auth_key', key);
    texts.forEach((t) => params.append('text', t));
    params.set('target_lang', TR_TARGET.deepl[trCfg.target] || 'ZH');
    const r = await gmRequest({
      method: 'POST', url,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });
    if (!r.ok) {
      throw new Error('DeepL 返回 ' + r.status +
        (r.status === 403 ? '（密钥无效或额度用尽）' : r.status === 456 ? '（本月额度已用完）' : ''));
    }
    let j = null;
    try { j = JSON.parse(r.text); } catch (e) { throw new Error('DeepL 返回了非 JSON 内容'); }
    const arr = (j.translations || []).map((t) => t.text);
    if (arr.length !== texts.length) throw new Error('DeepL 返回条数与请求不一致');
    return arr;
  }

  function parseJsonLoose(text) {
    if (!text) return null;
    const tries = [];
    tries.push(text);
    const i = text.indexOf('{'), k = text.lastIndexOf('}');
    if (i >= 0 && k > i) tries.push(text.slice(i, k + 1));
    const ai2 = text.indexOf('['), ak = text.lastIndexOf(']');
    if (ai2 >= 0 && ak > ai2) tries.push(text.slice(ai2, ak + 1));
    for (const t of tries) {
      try {
        const v = JSON.parse(t);
        if (Array.isArray(v)) return v;
        if (v && Array.isArray(v.t)) return v.t;
        if (v && Array.isArray(v.translations)) return v.translations;
      } catch (e) { /* next */ }
    }
    return null;
  }

  async function aiBatch(texts) {
    const key = (trCfg.ai.key || '').trim();
    if (!key) throw new Error('请先在翻译设置里填写 DeepSeek API Key');
    const base = (trCfg.ai.base || 'https://api.deepseek.com').replace(/\/+$/, '');
    const lang = TR_TARGET.ai[trCfg.target] || '简体中文';
    const sys = '你是竞赛编程（competitive programming）题面的专业译者。' +
      '用户会给出一个 JSON 字符串数组，请把每一项翻译成' + lang + '，' +
      '并只返回合法 JSON：{"t":["译文1","译文2", ...]}，数组长度必须与输入完全一致。' +
      '规则：1) ⟦数字⟧ 形式的占位符代表数学公式，必须原样保留、位置不变；' +
      '2) 保留代码、变量名、数字与 LaTeX 命令；' +
      '3) 使用竞赛编程通行译法（test case→测试点，verdict→判定，hack 保留，pretest→预测试，' +
      'time limit→时间限制，memory limit→内存限制）；' +
      '4) 不要输出任何解释、不要合并或拆分条目。';
    const payload = {
      model: (trCfg.ai.model || 'deepseek-chat').trim(),
      temperature: 0.2,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: JSON.stringify(texts) }
      ]
    };
    const r = await gmRequest({
      method: 'POST',
      url: base + '/chat/completions',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(payload),
      timeout: 60000
    });
    if (!r.ok) {
      let msg = '';
      try { const e = JSON.parse(r.text); msg = (e.error && (e.error.message || e.error)) || ''; } catch (e2) { /* ignore */ }
      throw new Error('AI 返回 ' + r.status + (r.status === 401 ? '（API Key 无效）' : '') +
        (msg ? '：' + String(msg).slice(0, 80) : ''));
    }
    let j = null;
    try { j = JSON.parse(r.text); } catch (e) { throw new Error('AI 返回了非 JSON 内容'); }
    const content = j && j.choices && j.choices[0] && j.choices[0].message
      ? (j.choices[0].message.content || '') : '';
    const arr = parseJsonLoose(content);
    if (!arr || arr.length !== texts.length) throw new Error('AI 返回的条目数与请求不一致，请重试');
    return arr.map((x) => (typeof x === 'string' ? x : String(x == null ? '' : x)));
  }

  function trBatch(texts) {
    if (trCfg.provider === 'deepl') return deeplBatch(texts);
    if (trCfg.provider === 'youdao') return youdaoBatch(texts);
    return aiBatch(texts);
  }

  const TR_CHUNK = {
    youdao: { chars: 1500, items: 8 },
    deepl: { chars: 4200, items: 20 },
    ai: { chars: 4000, items: 8 }
  };

  async function translateAll(texts, onProgress) {
    const out = new Array(texts.length).fill(null);
    const todo = [];
    texts.forEach((t, i) => {
      const c = trCacheGet(t);
      if (c != null) out[i] = c; else todo.push(i);
    });
    if (onProgress) onProgress(texts.length - todo.length, texts.length);

    const lim = TR_CHUNK[trCfg.provider] || TR_CHUNK.ai;
    const chunks = [];
    let cur = [], len = 0;
    todo.forEach((i) => {
      const L = texts[i].length + 4;
      if (cur.length && (len + L > lim.chars || cur.length >= lim.items)) { chunks.push(cur); cur = []; len = 0; }
      cur.push(i); len += L;
    });
    if (cur.length) chunks.push(cur);

    let done = texts.length - todo.length;
    let okCount = 0;
    let lastErr = null;

    for (const idxs of chunks) {
      try {
        const subs = idxs.map((i) => texts[i]);
        const res = await trBatch(subs);
        res.forEach((t, k) => {
          if (t == null) return;
          out[idxs[k]] = t;
          trCacheSet(texts[idxs[k]], t);
        });
        okCount += idxs.length;
      } catch (e) {
        lastErr = e;
        // 整批失败时再逐条试一次：避免一条超长文本拖垮整段
        if (idxs.length > 1) {
          for (const i of idxs) {
            try {
              const r = await trBatch([texts[i]]);
              if (r && r[0] != null) { out[i] = r[0]; trCacheSet(texts[i], r[0]); okCount++; }
            } catch (e2) { lastErr = e2; }
          }
        }
      }
      done += idxs.length;
      if (onProgress) onProgress(done, texts.length);
    }

    if (!okCount && lastErr) throw lastErr;
    return out;
  }

  /* ---- 9.3 文本抽取 / 回填 ---- */

  const TR_TOKEN_RE = /⟦\s*(\d+)\s*⟧/g;

  function extractText(el) {
    const tokens = [];
    let out = '';
    const walk = (node) => {
      if (node.nodeType === 3) {
        out += node.nodeValue.replace(/[\s\u00a0]+/g, ' ');
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'button') return;
      if (node.matches('mjx-container, .MathJax, .MathJax_Display, .tex-span, sup, sub, img, .tex-font-style-tt')) {
        tokens.push(node.outerHTML);
        out += '⟦' + (tokens.length - 1) + '⟧';
        return;
      }
      for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]);
    };
    walk(el);
    return { text: out.replace(/\s+/g, ' ').trim(), tokens };
  }

  function restoreTokens(text, tokens) {
    let s = esc(text);
    s = s.replace(/⟦\s*(\d+)\s*⟧/g, (m, i) => {
      const t = tokens[Number(i)];
      return t == null ? '' : t;
    });
    s = s.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>');
    return s;
  }

  function collectTrBlocks() {
    const root = $('.problem-statement');
    if (!root) return [];
    const SEL = 'p, li, h1, h2, h3, h4, blockquote, .section-title';
    const cands = $$(SEL, root).filter((el) => {
      if (el.closest('.header')) return false;
      if (el.closest('.sample-test') && !el.classList.contains('section-title')) return false;
      if (el.dataset.cfmTrDone) return false;
      return true;
    });

    $$('div', root).forEach((d) => {
      if (d.dataset.cfmTrDone) return;
      if (d.classList.contains('section-title')) return;   // 已在 SEL 里，别重复收
      if (d.closest('.header') || d.closest('.sample-test')) return;
      if (d.matches('.problem-statement, .ttypography, .sample-tests, .section-content')) return;
      if (d.querySelector('p, li, div, h1, h2, h3, h4, pre, table, ul, ol, blockquote')) return;
      if ((d.textContent || '').trim().length < 2) return;
      cands.push(d);
    });

    // 去重 + 只保留最深的候选，避免「祖先 + 子孙」或同一个节点被翻两次
    const uniq = Array.from(new Set(cands));
    const keep = uniq.filter((el) => !uniq.some((o) => o !== el && el.contains(o)));

    return keep.map((el) => {
      const r = extractText(el);
      return { el, text: r.text, tokens: r.tokens, isTitle: el.classList.contains('section-title') };
    }).filter((b) => b.text.replace(/⟦\d+⟧/g, '').trim().length > 1);
  }

  /* ---- 9.4 阅读条 / 模式切换 ---- */

  let elReadBar = null;
  let elTrStatus = null;
  let elImmExit = null;

  function providerName() {
    for (const p of TR_PROVIDERS) if (p[0] === trCfg.provider) return p[1];
    return trCfg.provider;
  }
  function langName() {
    for (const l of TR_LANGS) if (l[0] === trCfg.target) return l[1];
    return trCfg.target;
  }

  function setStatus(txt, isErr) {
    if (!elTrStatus) return;
    elTrStatus.textContent = txt;
    elTrStatus.classList.toggle('err', !!isErr);
  }

  function updateModeButtons() {
    if (!elReadBar) return;
    const mode = document.documentElement.getAttribute('data-cfm-tr') || 'bi';
    $$('[data-tr-mode]', elReadBar).forEach((b) => {
      b.classList.toggle('on', b.getAttribute('data-tr-mode') === mode);
    });
  }

  function applyTrMode(mode) {
    const m = (mode === 'orig' || mode === 'only' || mode === 'bi') ? mode : 'bi';
    document.documentElement.setAttribute('data-cfm-tr', m);
    kv.set('tr:mode', m);
    updateModeButtons();
  }

  function setImm(on) {
    document.documentElement.classList.toggle('cfm-imm', !!on);
    kv.set('tr:imm', on ? '1' : '0');
    const btn = $('#cfmImmBtn');
    if (btn) {
      btn.innerHTML = svg(on ? 'fullscreen-exit' : 'fullscreen');
      btn.classList.toggle('is-on', !!on);
    }
    window.scrollTo({ top: 0 });
  }

  function buildReadBar() {
    if (elReadBar) return;
    const anchor = $('.problemindexholder') || $('.problem-statement');
    if (!anchor || !anchor.parentNode) return;

    const segs = ['orig', 'bi', 'only'].map((m) => {
      const label = m === 'orig' ? '原文' : m === 'bi' ? '双语' : '译文';
      return '<button type="button" data-tr-mode="' + m + '">' + label + '</button>';
    }).join('');

    elReadBar = h(
      '<section class="cfm-readbar" id="cfmReadBar">' +
        '<div class="cfm-readbar-row">' +
          '<div class="cfm-seg" role="group" aria-label="显示模式">' + segs + '</div>' +
          '<button class="cfm-icon-btn" id="cfmImmBtn" aria-label="沉浸模式" title="沉浸模式">' + svg('fullscreen') + '</button>' +
          '<button class="cfm-icon-btn" id="cfmTrSet" aria-label="翻译设置" title="翻译设置">' + svg('sliders') + '</button>' +
        '</div>' +
        '<div class="cfm-readbar-row">' +
          '<button class="cfm-btn primary sm" id="cfmTrGo">翻译这道题</button>' +
          '<span class="cfm-readbar-status" id="cfmTrStatus"></span>' +
        '</div>' +
      '</section>'
    );
    anchor.parentNode.insertBefore(elReadBar, anchor);
    elTrStatus = $('#cfmTrStatus', elReadBar);

    $$('[data-tr-mode]', elReadBar).forEach((b) => {
      b.addEventListener('click', () => {
        const mode = b.getAttribute('data-tr-mode');
        applyTrMode(mode);
        if (mode !== 'orig' && !document.querySelector('.cfm-tr')) {
          runTranslate(false);
        }
      });
    });
    $('#cfmImmBtn', elReadBar).addEventListener('click', () => {
      setImm(!document.documentElement.classList.contains('cfm-imm'));
    });
    $('#cfmTrSet', elReadBar).addEventListener('click', openTrSettings);
    $('#cfmTrGo', elReadBar).addEventListener('click', () => runTranslate(!!document.querySelector('.cfm-tr')));

    elImmExit = h('<button class="cfm-imm-exit" type="button">' + svg('fullscreen-exit', 16) + '<span>退出沉浸</span></button>');
    elImmExit.addEventListener('click', () => setImm(false));
    document.body.appendChild(elImmExit);

    setStatus(providerName() + ' · ' + langName());
    updateModeButtons();
  }

  /* ---- 9.5 主流程 ---- */

  async function runTranslate(force) {
    if (trBusy) { toast('正在翻译，请稍候…'); return; }
    if (!trCfg) trCfg = trLoadCfg();

    if (force) {
      $$('.cfm-tr').forEach((n) => n.remove());
      // 只清题面里的原文标记：以前是全局 .cfm-src，会把内联提交面板的
      // <textarea class="cfm-src"> 一起剥掉类名，文本框瞬间缩成一小条。
      $$('.problem-statement .cfm-src').forEach((n) => n.classList.remove('cfm-src'));
      $$('.problem-statement [data-cfm-tr-done]').forEach((n) => { n.removeAttribute('data-cfm-tr-done'); });
    }

    const blocks = collectTrBlocks();
    if (!blocks.length) {
      setStatus('这页没有可翻译的正文', true);
      toast('没有找到可翻译的题面');
      return;
    }

    trBusy = true;
    const goBtn = $('#cfmTrGo');
    if (goBtn) { goBtn.setAttribute('disabled', 'disabled'); goBtn.textContent = '翻译中…'; }

    blocks.forEach((b) => {
      b.el.dataset.cfmTrDone = '1';
      const node = document.createElement('div');
      node.className = 'cfm-tr is-pending';
      node.textContent = '翻译中…';
      b.el.parentNode.insertBefore(node, b.el.nextSibling);
      b.node = node;
    });

    setStatus('准备翻译…');
    try {
      const results = await translateAll(blocks.map((b) => b.text), (done2, total) => {
        setStatus('翻译中 ' + done2 + ' / ' + total);
      });

      let ok = 0;
      blocks.forEach((b, i) => {
        const t = results[i];
        if (t == null || !String(t).trim()) {
          if (b.node) b.node.remove();
          b.el.classList.remove('cfm-src');
          delete b.el.dataset.cfmTrDone;
          return;
        }
        ok++;
        b.el.classList.add('cfm-src');
        if (!b.node) {
          b.node = document.createElement('div');
          b.el.parentNode.insertBefore(b.node, b.el.nextSibling);
        }
        b.node.className = 'cfm-tr' + (b.isTitle ? ' cfm-tr--title' : '');
        b.node.innerHTML = restoreTokens(t, b.tokens);
      });

      if (!ok) {
        setStatus('全部段落翻译失败', true);
        toast('翻译失败：请检查翻译设置里的密钥', 3600);
        return;
      }
      setStatus('已翻译 ' + ok + ' 段 · ' + providerName());
      const mode = document.documentElement.getAttribute('data-cfm-tr') || 'bi';
      applyTrMode(mode === 'orig' ? 'bi' : mode);
      if (goBtn) goBtn.textContent = '重新翻译';
    } catch (e) {
      blocks.forEach((b) => {
        if (b.node) b.node.remove();
        b.el.classList.remove('cfm-src');
        delete b.el.dataset.cfmTrDone;
      });
      const msg = (e && e.message) ? e.message : '未知错误';
      setStatus('翻译失败：' + msg, true);
      toast('翻译失败：' + msg, 4200);
    } finally {
      trBusy = false;
      if (goBtn) {
        goBtn.removeAttribute('disabled');
        if (goBtn.textContent === '翻译中…') goBtn.textContent = '翻译这道题';
      }
    }
  }

  /* ---- 9.6 设置弹层 ---- */

  function openTrSettings() {
    if (!trCfg) trCfg = trLoadCfg();
    const provSeg = TR_PROVIDERS.map((p) =>
      '<button type="button" data-prov="' + p[0] + '"' + (trCfg.provider === p[0] ? ' class="on"' : '') + '>' + p[1] + '</button>'
    ).join('');
    const langOpts = TR_LANGS.map((l) =>
      '<option value="' + l[0] + '"' + (trCfg.target === l[0] ? ' selected' : '') + '>' + l[1] + '</option>'
    ).join('');

    const body =
      '<div class="cfm-field"><label>翻译引擎</label>' +
        '<div class="cfm-seg" id="cfmProvSeg">' + provSeg + '</div>' +
      '</div>' +
      '<div class="cfm-field"><label>目标语言</label>' +
        '<select id="cfmTrLang">' + langOpts + '</select>' +
      '</div>' +
      '<div data-prov="youdao">' +
        '<div class="cfm-field"><label>有道 appKey</label>' +
          '<input type="text" id="cfmYdKey" autocomplete="off" value="' + esc(trCfg.youdao.key) + '" placeholder="应用 ID">' +
        '</div>' +
        '<div class="cfm-field"><label>有道 appSecret</label>' +
          '<input type="password" id="cfmYdSecret" autocomplete="off" value="' + esc(trCfg.youdao.secret) + '" placeholder="应用密钥">' +
          '<p class="cfm-hint">有道智云控制台 → 文本翻译 → 应用管理里创建应用，取「应用 ID / 应用密钥」。签名走 v3（SHA-256），文本不会经过第三方服务器以外的任何地方。</p>' +
        '</div>' +
      '</div>' +
      '<div data-prov="deepl">' +
        '<div class="cfm-field"><label>DeepL Auth Key</label>' +
          '<input type="password" id="cfmDlKey" autocomplete="off" value="' + esc(trCfg.deepl.key) + '" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:fx">' +
          '<p class="cfm-hint">免费版密钥以 <code>:fx</code> 结尾，会自动走 api-free 端点；Pro 密钥走 api.deepl.com。</p>' +
        '</div>' +
      '</div>' +
      '<div data-prov="ai">' +
        '<div class="cfm-field"><label>DeepSeek API Key</label>' +
          '<input type="password" id="cfmAiKey" autocomplete="off" value="' + esc(trCfg.ai.key) + '" placeholder="sk-...">' +
        '</div>' +
        '<div class="cfm-field"><label>接口地址</label>' +
          '<input type="text" id="cfmAiBase" autocomplete="off" value="' + esc(trCfg.ai.base) + '" placeholder="https://api.deepseek.com">' +
        '</div>' +
        '<div class="cfm-field"><label>模型</label>' +
          '<input type="text" id="cfmAiModel" autocomplete="off" value="' + esc(trCfg.ai.model) + '" placeholder="deepseek-chat">' +
          '<p class="cfm-hint">任何 OpenAI 兼容接口都能用：把地址换成别的网关、模型换成对应名字即可。AI 模式会保留公式占位符与术语，译文质量通常最好。</p>' +
        '</div>' +
      '</div>';

    const sheet = openSheet('翻译设置', body,
      '<button class="cfm-btn" id="cfmTrClear">清除缓存</button>' +
      '<button class="cfm-btn primary" id="cfmTrSave">保存</button>');
    if (!sheet) return;

    const syncProv = () => {
      $$('#cfmProvSeg button', sheet).forEach((b) => {
        b.classList.toggle('on', b.getAttribute('data-prov') === trCfg.provider);
      });
      $$('[data-prov]', $('#cfmSheetBody', sheet)).forEach((box) => {
        if (!box.hasAttribute('data-prov') || box.tagName === 'BUTTON') return;
        box.style.display = box.getAttribute('data-prov') === trCfg.provider ? '' : 'none';
      });
    };
    $$('#cfmProvSeg button', sheet).forEach((b) => {
      b.addEventListener('click', () => {
        trCfg.provider = b.getAttribute('data-prov');
        syncProv();
      });
    });
    syncProv();

    $('#cfmTrClear', sheet).addEventListener('click', () => {
      trClearCache();
      toast('翻译缓存已清除');
    });
    $('#cfmTrSave', sheet).addEventListener('click', () => {
      trCfg.target = $('#cfmTrLang', sheet).value;
      trCfg.youdao.key = $('#cfmYdKey', sheet).value.trim();
      trCfg.youdao.secret = $('#cfmYdSecret', sheet).value.trim();
      trCfg.deepl.key = $('#cfmDlKey', sheet).value.trim();
      trCfg.ai.key = $('#cfmAiKey', sheet).value.trim();
      trCfg.ai.base = $('#cfmAiBase', sheet).value.trim() || 'https://api.deepseek.com';
      trCfg.ai.model = $('#cfmAiModel', sheet).value.trim() || 'deepseek-chat';
      trSaveCfg();
      setStatus(providerName() + ' · ' + langName());
      closeSheet();
      toast('已保存');
    });
  }

  function initTranslate() {
    if (!isProblemPage || isSubmitPage) return;
    trCfg = trLoadCfg();
    buildReadBar();
    applyTrMode(kv.get('tr:mode', 'bi'));
    if (kv.get('tr:imm', '0') === '1') setImm(true);
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  10. 启动
   * ══════════════════════════════════════════════════════════════════════════ */

  function safe(fn, name) {
    try { fn(); } catch (e) { if (window.console) console.warn('[CFM] ' + (name || 'adapter') + ' failed:', e); }
  }

  /* ---- 初始化期间的滚动保护 ----------------------------------------------
   * layoutColumns() / adaptSidebar() 会把 #pageContent、侧栏、二级菜单在 DOM 里搬位置
   * （统一 appendChild 到 #body 末尾，栅格列顺序才对）。这会踩到 Chrome 的「滚动锚定」：
   * 浏览器为了让锚点元素在视口里保持不动，会同步修改 scrollTop —— 锚点被搬到文档末尾，
   * 页面一进去就直接滑到底。settings 这类正文整块被包在壳里的页面必现。
   * 三道保险：
   *   ① CSS 里 html{overflow-anchor:none}，从根上关掉锚定；
   *   ② 初始化窗口内监听 scroll，位置一被改就拉回；
   *   ③ 初始化结束后再校正两帧（布局可能延后一拍），有真实输入立刻撒手。 */
  const BOOT_X = window.scrollX || 0;
  const BOOT_Y = window.scrollY || 0;
  const NAV_TYPE = (function () {
    try {
      const e = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      return (e && e.type) || 'navigate';
    } catch (err) { return 'navigate'; }
  })();
  /* /settings/* 每次跳进来都落在页面底部：浏览器把上一次的滚动位置恢复了回来
     （settings 各子页结构几乎一样，滚到底过一次后每个 tab 都被带回底部），
     叠加我们搬动 #pageContent 之后的布局重排，看起来就像「自动跳到底」。
     document-start 就把这个 history entry 的自动恢复关掉，只留用户主动滚动。 */
  const IS_SETTINGS = /^\/settings(\/|$)/.test(PATH);
  if (IS_SETTINGS && !location.hash) {
    try { history.scrollRestoration = 'manual'; } catch (e) { /* 老浏览器没有这个 API */ }
  }

  function restoreBootScroll() {
    if (location.hash || NAV_TYPE === 'reload' || NAV_TYPE === 'back_forward') return;
    if (Math.abs(window.scrollY - BOOT_Y) > 1 || Math.abs(window.scrollX - BOOT_X) > 1) {
      window.scrollTo(BOOT_X, BOOT_Y);
    }
  }

  function withScrollGuard(fn) {
    // 刷新 / 前进后退时浏览器会自己恢复滚动位置，别跟它抢
    if (location.hash || NAV_TYPE === 'reload' || NAV_TYPE === 'back_forward') { fn(); return; }
    let held = true;
    const re = () => { if (held) restoreBootScroll(); };
    const release = () => { held = false; window.removeEventListener('scroll', re); };
    window.addEventListener('scroll', re, { passive: true });
    ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => {
      window.addEventListener(t, release, { once: true, passive: true });
    });
    try {
      fn();
    } finally {
      restoreBootScroll();
      requestAnimationFrame(() => { restoreBootScroll(); requestAnimationFrame(restoreBootScroll); });
      // CF 自己的脚本可能在 load 之后才改滚动位置，多兜几拍
      [120, 350, 700].forEach((t) => setTimeout(() => { if (held) restoreBootScroll(); }, t));
      setTimeout(release, 900);
    }
  }

  function runAll() {
    if (CFM_ABORT) return;
    safe(normalizeDataTables, 'normalizeDataTables');
    safe(hoistCornerNotices, 'hoistCornerNotices');
    safe(fixDblClickOnly, 'fixDblClickOnly');
    safe(fixStandingsTaps, 'fixStandingsTaps');
    safe(prepareAllStandings, 'prepareAllStandings');
    safe(fixStandingsHints, 'fixStandingsHints');
    if (isStatusPage) safe(adaptStatusTable, 'adaptStatusTable');
    if (isProblemsetList) safe(adaptProblemset, 'adaptProblemset');
    safe(adaptSidebar, 'adaptSidebar');
    safe(layoutColumns, 'layoutColumns');
    safe(enhanceTables, 'enhanceTables');
    safe(adaptMyContests, 'adaptMyContests');
    safe(enhanceCodeBlocks, 'enhanceCodeBlocks');
    safe(enhanceImages, 'enhanceImages');
    safe(styleContestHeader, 'styleContestHeader');
    safe(fixShowUnofficial, 'fixShowUnofficial');
    safe(rebaseAvatar, 'rebaseAvatar');
    safe(compactProblemMeta, 'compactProblemMeta');
    safe(initBarAutoHide, 'initBarAutoHide');
    safe(initContestStatus, 'initContestStatus');
    if (isProblemPage && !isSubmitPage) safe(initInlineSubmit, 'initInlineSubmit');
    safe(initUserBadge, 'initUserBadge');
    if (isProfilePage) safe(adaptProfile, 'adaptProfile');
    if (isSubmitPage) safe(adaptSubmitPage, 'adaptSubmitPage');
    safe(wrapForms, 'wrapForms');
    safe(initTranslate, 'initTranslate');
  }

  let mo = null;
  function watchMutations() {
    if (mo) return;
    let queued = false;
    mo = new MutationObserver(() => {
      if (queued || document.hidden) return;
      queued = true;
      // 每帧全量扫一遍太贵：CF 自己会频繁改动 DOM（顶栏、通知），
      // 攒 120ms 再统一处理，体感没有区别，主线程少掉一堆重复计算
      setTimeout(() => {
        queued = false;
        if (document.hidden) return;
        safe(fixDblClickOnly, 'fixDblClickOnly');
        safe(enhanceTables, 'enhanceTables');
        safe(adaptMyContests, 'adaptMyContests');
        safe(enhanceCodeBlocks, 'enhanceCodeBlocks');
        safe(fixStandingsTaps, 'fixStandingsTaps');
        safe(fixShowUnofficial, 'fixShowUnofficial');
        safe(prepareAllStandings, 'prepareAllStandings');
        safe(applyContestStatus, 'applyContestStatus');
        // 官方角落通知（jGrowl）是 JS 后插的，每次冒出来都提到 body 下
        safe(hoistCornerNotices, 'hoistCornerNotices');
        // CF 偶尔会在 load 之后把外壳节点再插回来，补一刀（一次 querySelector 而已）
        if (document.querySelector('.side-bell, #swipe-sidebar')) safe(pruneLegacyChrome, 'pruneLegacyChrome');
        // 个人页的官方图表是页面后期注入的，第一次没拦住就在这里补刀（内部有 1.5s 节流）
        if (isProfilePage) safe(sweepLegacyCharts, 'sweepLegacyCharts');
      }, 120);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  /* ---- document-start 阶段：先认页，再接管 --------------------------------
   * 见 00-head.js 的 isCloudflareChallengePage：CF 的 Cloudflare 验证页也
   * 命中 @match，如果照常删样式 / 插顶栏，验证组件会消失，之后所有 POST 都
   * 被 CF 当成机器人踢回主页。所以这里必须先等到「真正的 CF 页面」标记
   * （X-Csrf-Token / #pageContent / #body）才启动；认出挑战页就直接放弃。
   * 最多等 3.6s，等不到也不接管，宁可少一点样式，也不能弄坏验证流程。 */
  let CFM_ABORT = false;
  let earlyDone = false;
  let started = false;

  function earlyPhase() {
    if (earlyDone || !document.documentElement) return;
    earlyDone = true;
    safe(injectCSS, 'injectCSS');
    safe(fixViewport, 'fixViewport');
    safe(applyScheme, 'applyScheme');
    safe(guardViewport, 'guardViewport');
    safe(stripLegacyCSS, 'stripLegacyCSS');
    safe(watchLegacyCSS, 'watchLegacyCSS');
  }

  /* ---- DOM 就绪 ---- */
  function boot() {
    if (CFM_ABORT || !earlyDone) return;
    injectCSS();
    fixViewport();
    applyScheme();
    stripLegacyCSS();
    // 搬动 DOM 的活全部关在这层保护里跑（见 withScrollGuard）
    withScrollGuard(() => {
      safe(buildShell, 'buildShell');
      safe(enhanceTitles, 'enhanceTitles');
      runAll();
      safe(watchMutations, 'watchMutations');
    });
    // 页面标题可能被 CF 的 JS 后置修改
    setTimeout(() => {
      if (CFM_ABORT) return;
      setBarTitle(pageTitle());
      runAll();
    }, 600);
  }

  function onLoad() {
    if (CFM_ABORT) return;
    fixViewport();
    stripLegacyCSS();
    safe(runAll, 'runAll@load');
    // CF 的后置脚本 / 图片撑高页面之后再做一次校正，防止结尾又被带到页底
    requestAnimationFrame(() => { restoreBootScroll(); setTimeout(restoreBootScroll, 260); });
    if (IS_SETTINGS && !location.hash) {
      try { history.scrollRestoration = 'manual'; } catch (e) { /* ignore */ }
    }
  }

  function start() {
    if (started || CFM_ABORT) return;
    started = true;
    earlyPhase();
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
    window.addEventListener('load', onLoad);
    let vt = null;
    window.addEventListener('resize', () => {
      clearTimeout(vt);
      vt = setTimeout(fixViewport, 120);
    }, { passive: true });
  }

  function decideStart() {
    if (CFM_ABORT) return true;
    if (isCloudflareChallengePage()) { CFM_ABORT = true; return true; }
    if (!isRealCodeforcesPage()) return false;
    start();
    return true;
  }

  if (!decideStart()) {
    let tries = 0;
    const poll = setInterval(() => {
      tries++;
      if (decideStart() || tries > 450) clearInterval(poll);
    }, 8);
  }

})();
