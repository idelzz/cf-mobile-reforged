// 代 content script 发请求：MV3 里只有扩展自身（SW）发起的 fetch 不受 CORS 限制
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || msg.type !== 'cfm:fetch' || !msg.url) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  fetch(msg.url, {
    method: msg.method || 'GET',
    headers: msg.headers || {},
    body: msg.body == null ? undefined : msg.body,
    signal: ctrl.signal,
    credentials: 'omit',
    cache: 'no-store'
  })
    .then(async (r) => {
      clearTimeout(timer);
      const text = await r.text();
      respond({ ok: r.status >= 200 && r.status < 300, status: r.status, text });
    })
    .catch((e) => {
      clearTimeout(timer);
      respond({ ok: false, error: String((e && e.message) || e) });
    });
  return true;
});
