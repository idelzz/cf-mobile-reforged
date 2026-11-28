  /* ══════════════════════════════════════════════════════════════════════════
   *  3. 样式注入
   * ══════════════════════════════════════════════════════════════════════════ */

  function injectCSS() {
    const host = document.head || document.documentElement;
    if (!host) return false;
    if ($('style[data-cfm]')) return true;
    const s = document.createElement('style');
    s.setAttribute('data-cfm', '1');
    s.textContent = CSS;
    host.appendChild(s);
    return true;
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  4. 主题
   * ══════════════════════════════════════════════════════════════════════════ */

  const mqDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolveScheme() {
    const t = kv.get('theme', 'auto');
    if (t === 'light' || t === 'dark') return t;
    return mqDark && mqDark.matches ? 'dark' : 'light';
  }
  function applyScheme() {
    if (!document.documentElement) return;
    document.documentElement.setAttribute('data-cfm-scheme', resolveScheme());
    const btn = $('#cfmThemeBtn');
    if (btn) {
      btn.innerHTML = svg(resolveScheme() === 'dark' ? 'sun' : 'moon');
      btn.setAttribute('title', resolveScheme() === 'dark' ? '切换到浅色' : '切换到深色');
    }
  }
  function cycleTheme() {
    const cur = kv.get('theme', 'auto');
    let next;
    if (cur === 'auto') next = resolveScheme() === 'dark' ? 'light' : 'dark';
    else if (cur === 'dark') next = 'light';
    else next = 'auto';
    kv.set('theme', next);
    applyScheme();
    toast(next === 'auto' ? '主题：跟随系统' : next === 'dark' ? '主题：深色' : '主题：浅色');
  }
  if (mqDark && mqDark.addEventListener) {
    mqDark.addEventListener('change', () => { if (kv.get('theme', 'auto') === 'auto') applyScheme(); });
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  5. 页面识别
   * ══════════════════════════════════════════════════════════════════════════ */

  const PATH = location.pathname;

  const isProblemPage = /^\/(?:problemsets?\/(?:problem|acmsguru\/problem)|\w*gym\/\d+\/problem|contest\/\d+\/problem|group\/[^/]+\/contest\/\d+\/problem)/.test(PATH) || /^\/gym\/\d+\/problem/.test(PATH);
  const isStandingsPage = /\/(standings)(\/|$)/.test(PATH);
  const isStatusPage = /^\/submissions/.test(PATH) || /\/(status|my)(\/|$)/.test(PATH) || /^\/problemset\/status/.test(PATH);
  const isProblemsetList = /^\/problemset\/?$/.test(PATH) || /^\/problemset\/page\/\d+/.test(PATH) || /^\/problemsets\/acmsguru/.test(PATH) || /^\/problemset\/tags=/.test(PATH);
  const isProfilePage = /^\/profile\//.test(PATH);
  const isBlogPage = /^\/blog\/entry\//.test(PATH) || /^\/blog\/?$/.test(PATH);
  const isSubmitPage = /\/(submit)(\/|$)/.test(PATH);
  const isAuthPage = /^\/(enter|register)/.test(PATH);

  function contestBase() {
    let m = PATH.match(/^\/(group\/[^/]+)\/contest\/(\d+)/);
    if (m) return '/' + m[1] + '/contest/' + m[2];
    m = PATH.match(/^\/(contest|gym)\/(\d+)/);
    if (m) return '/' + m[1] + '/' + m[2];
    return null;
  }

  function detectHandle() {
    // 已登录时，顶栏 lang-chooser 里有指向自己 profile 的链接（#header 只是被隐藏，节点还在）
    const cands = $$('#header a[href*="/profile/"], .lang-chooser a[href*="/profile/"]');
    for (const a of cands) {
      const m = (a.getAttribute('href') || '').match(/\/profile\/([^/?#]+)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
    }
    return null;
  }

  /* 名字颜色：按 rating 落 CF 的等级色（这组类名 CSS 里已做暗色适配） */
  function rankClassOf(rating) {
    if (rating == null) return '';
    if (rating < 1200) return 'user-gray';
    if (rating < 1400) return 'user-green';
    if (rating < 1600) return 'user-cyan';
    if (rating < 1900) return 'user-blue';
    if (rating < 2100) return 'user-violet';
    if (rating < 2400) return 'user-orange';
    return 'user-red';
  }

  let USER_INFO = null;
  let userInfoAsked = false;

  /** 头像有三条等价入口，手机上一张挂掉就换下一张：
   *    /userpic/<uid>/avatar/<file>          同源，CSP 永远放行，最稳
   *    https://userpic.codeforces.org/...    官方 CDN（API 返回的就是它）
   *    https://codeforces.com/userpic/...    反代入口，个别网络下才通
   *  以前直接把 API 里的绝对地址塞进 <img>，被 CSP / 隐私插件拦掉就是一片空白。
   */
  function avatarCandidates(raw) {
    const s = String(raw || '').trim();
    const out = [];
    // 没有上传头像时 API 会给 no-avatar.jpg，别当成功
    if (!s || /no-avatar/i.test(s)) return out;
    const m = s.match(/(\d+)\/avatar\/([^/?#]+)/);
    if (m) {
      const tail = m[1] + '/avatar/' + m[2];
      out.push('/userpic/' + tail);
      out.push('https://userpic.codeforces.org/' + tail);
      out.push('https://codeforces.com/userpic/' + tail);
    } else if (s) {
      // API 偶尔给协议相对地址（//userpic...）或纯路径
      out.push(/^\/\//.test(s) ? 'https:' + s : s);
    }
    return Array.from(new Set(out.filter(Boolean)));
  }

  /** user.info 只打一次，结果缓存 6 小时（rating 变了也不会太旧） */
  function loadUserInfo(done) {
    if (!HANDLE) { done && done(null); return; }
    // 只有「从 API 拿到的完整资料」才直接复用；个人页里先猜出来的 rating 没有头像/段位，必须继续打 API
    if (USER_INFO && !USER_INFO.partial) { done && done(USER_INFO); return; }
    const key = 'uinfo:' + HANDLE.toLowerCase();
    let cached = null;
    try { cached = JSON.parse(kv.get(key, 'null') || 'null'); } catch (e) { cached = null; }
    if (cached && cached.v && Date.now() - cached.t < 6 * 3600 * 1000 && cached.v.avatar) {
      USER_INFO = cached.v;
      done && done(USER_INFO);
      return;
    }
    if (userInfoAsked) { done && done(null); return; }
    userInfoAsked = true;
    gmRequest({
      url: 'https://codeforces.com/api/user.info?handles=' + encodeURIComponent(HANDLE),
      timeout: 15000
    }).then((r) => {
      const j = JSON.parse(r.text);
      if (!j || j.status !== 'OK' || !j.result || !j.result[0]) throw new Error('bad payload');
      const u = j.result[0];
      USER_INFO = {
        handle: u.handle || HANDLE,
        rating: (typeof u.rating === 'number') ? u.rating : null,
        maxRating: (typeof u.maxRating === 'number') ? u.maxRating : null,
        contribution: (typeof u.contribution === 'number') ? u.contribution : null,
        regTime: u.registrationTimeSeconds || null,
        rank: u.rank || '',
        // /avatar/ 是小方形缩略图；/title/ 是个人页那张大横图，别混用
        avatar: u.avatar || ''
      };
      USER_INFO.avatars = avatarCandidates(USER_INFO.avatar);
      kv.set(key, JSON.stringify({ t: Date.now(), v: USER_INFO }));
      done && done(USER_INFO);
    }).catch(() => { done && done(null); });
  }

  const RANK_ABBR = {
    newbie: 'N', pupil: 'P', specialist: 'S', expert: 'E',
    'candidate master': 'CM', master: 'M', 'international master': 'IM',
    grandmaster: 'GM', 'international grandmaster': 'IGM',
    'legendary grandmaster': 'LGM'
  };

  /** 抽屉左上角 44px 头像缩略图：多地址回退 + 全部失败退回首字母。
   *  注意不能用 loading="lazy" —— 抽屉默认在视口外（translateX(-105%)），
   *  懒加载会一直判定「不可见」，图片永远不发请求，于是打开抽屉是一片空白。 */
  function paintDrawerAvatar(ava, u) {
    if (!ava) return;
    const initial = String((u && u.handle) || HANDLE || '?').slice(0, 1).toUpperCase() || '?';
    const list = (u && u.avatars && u.avatars.length) ? u.avatars : avatarCandidates(u && u.avatar);
    if (!list.length) {
      if (!ava.querySelector('img')) ava.textContent = initial;
      return;
    }
    if (ava.dataset.cfmAvaTry === list[0]) return;   // 同一组地址试过了，别重复发请求
    ava.dataset.cfmAvaTry = list[0];
    let i = 0;
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      i += 1;
      if (i < list.length) { img.src = list[i]; return; }
      img.remove();
      ava.textContent = initial;
    });
    img.addEventListener('load', () => { ava.dataset.cfmAvaOk = '1'; });
    img.src = list[0];
    ava.textContent = '';
    ava.appendChild(img);
  }

  function renderDrawerUser() {
    const u = USER_INFO;
    const rc = rankClassOf(u && u.rating);
    // 抽屉和桌面左栏是同一份用户卡，两个副本一起更新
    $$('[data-cfm-user-ava]').forEach((ava) => { if (u) paintDrawerAvatar(ava, u); });
    $$('[data-cfm-user-name]').forEach((name) => {
      name.className = 'cfm-drawer-name' + (rc ? ' ' + rc : '');
    });
    $$('[data-cfm-user-sub]').forEach((sub) => {
      if (!u) return;
      const abbr = RANK_ABBR[(u.rank || '').toLowerCase()] || (u.rank || '');
      sub.textContent = (u.rating != null ? u.rating : '未定级') + (abbr ? ' · ' + abbr : '');
      sub.title = (u.rank || '') + (u.maxRating ? ' · max ' + u.maxRating : '');
    });
  }

  function initUserBadge() {
    if (!HANDLE) return;
    // 个人页自己能读到 rating，先用它把抽屉点亮，再去打 API
    if (isProfilePage && !USER_INFO) {
      const rt = $$('#pageContent .info li').map((li) => li.textContent.replace(/\s+/g, ' ').trim())
        .find((t) => /^Rating:/.test(t));
      if (rt) {
        const v = parseInt((rt.match(/Rating:\s*(-?\d+)/) || [])[1], 10);
        if (!isNaN(v)) { USER_INFO = { rating: v, rank: '', avatar: '', handle: HANDLE, partial: true }; }
      }
    }
    renderDrawerUser();
    loadUserInfo(() => { renderDrawerUser(); });
  }

  function pageTitle() {
    if (isProblemPage && !isSubmitPage) {
      const t = $('.problem-statement .header .title');
      if (t) {
        // 标题里可能挂着我们自己的状态徽标，别带进顶栏
        const clone = t.cloneNode(true);
        clone.querySelectorAll('.cfm-pstat').forEach((n) => n.remove());
        return clone.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    let t = (document.title || '').replace(/\s*[-–|]\s*Codeforces.*$/i, '').trim();
    return t || 'Codeforces';
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  6. 外壳：App Bar / 抽屉 / 弹层 / FAB / Toast / 灯箱
   * ══════════════════════════════════════════════════════════════════════════ */

  const NAV_GROUPS = [
    {
      title: '刷题', items: [
        ['/', '首页', 'Home', 'home'],
        ['/problemset', '题库', 'Problemset', 'list'],
        ['/contests', '比赛', 'Contests', 'trophy'],
        ['/gyms', 'Gym 训练', 'Gym', 'gym'],
        ['/catalog', '题单', 'Catalog', 'book'],
        ['/ratings', '排行榜', 'Rating', 'chart']
      ]
    },
    {
      // {h} 会在渲染时换成当前用户名：CF 的这些页面都挂在 /xxx/{handle} 下，
      // 少了 handle 就是 404（/submissions、/favorites、/settings 本身都不是有效路由）
      title: '我的', items: [
        ['/profile/{h}', '我的主页', 'Profile', 'user'],
        ['/submissions/{h}', '我的提交', 'Submissions', 'send'],
        ['/contests/with/{h}', '我的比赛', 'My contests', 'trophy'],
        ['/blog/{h}', '我的博客', 'My blog', 'chat'],
        ['/teams', '我的团队', 'Teams', 'users'],
        ['/groups/with/{h}', '我的小组', 'Groups', 'book'],
        ['/settings/general', '设置', 'Settings', 'gear']
      ]
    },
    {
      title: '社区', items: [
        ['/blog', '博客社区', 'Blogs', 'chat'],
        ['/groups', '团队 / 小组', 'Groups', 'users'],
        ['/calendar', '赛程日历', 'Calendar', 'cal'],
        ['/edu/courses', 'Edu 课程', 'Edu', 'cap']
      ]
    },
    {
      title: '其他', items: [
        ['/apiHelp', 'API 文档', 'API', 'code'],
        ['/help', '帮助', 'Help', 'help']
      ]
    }
  ];

  let HANDLE = null;   // 当前登录用户名（buildShell 时探测，抽屉/比赛进度/头像都要用）
  let elBar = null, elDrawer = null, elRail = null, elBackdrop = null, elFab = null, elToast = null, elLightbox = null;
  let elSheet = null, elSheetBack = null;

  /** 顶栏标题：只剩品牌名时把文字藏掉，左边已经有原版 logo 了 */
  function setBarTitle(txt) {
    const el = $('#cfmBarTitle');
    if (!el) return;
    const t = String(txt || '');
    el.textContent = t;
    el.style.display = (!t || t === 'Codeforces') ? 'none' : '';
  }

  /** 导航高亮：按「最具体的那条」判定。
   *  原来是「谁先命中谁亮」的前缀匹配，于是 /contests/with/<handle> 会同时点亮
   *  「比赛」（/contests）和「我的比赛」（/contests/with/<handle>）—— 高亮冗余。
   *  现在给每条链接算一个匹配度，只有分数最高的那一条亮；并列时取先出现的。
   *  分数设计：完全相等 1000+长度 > 别名 500+长度 > 路径段前缀 = 长度。
   *  长度参与比较，是为了让 /contests/with/x 稳定压过 /contests。 */
  function navScore(href) {
    const p = PATH || '/';
    if (href === '/') return p === '/' ? 1000 : -1;
    if (p === href) return 1000 + href.length;
    // 别名的几种写法：提交页可能落在 /submissions、/my、/problemset/status、/contest/x/status
    if (href === '/submissions') {
      if (/^\/(submissions|my)(\/|$)/.test(p)) return 500 + href.length;
      if (/^\/problemset\/status/.test(p)) return 500 + href.length;
      if (/\/status(\/|$)/.test(p)) return 500 + href.length;
      return -1;
    }
    if (href === '/problemset') {
      return /^\/problemset(\/|$)/.test(p) ? 500 + href.length : -1;
    }
    // 其余只认「整段前缀」：/contests 不能命中 /contests/with/x
    if (p.indexOf(href + '/') === 0) return href.length;
    return -1;
  }

  /** 抽屉 / 桌面左栏共用的用户卡（同一个 DOM 片段两份，靠 data 属性一起更新） */
  function userCardHTML(handle, initial) {
    if (!handle) {
      return '<div class="cfm-drawer-id">' +
        '<span class="cfm-ava" data-cfm-user-ava>' + svg('user', 22) + '</span>' +
        '<span class="cfm-drawer-text">' +
          '<span class="cfm-drawer-name" data-cfm-user-name>未登录</span>' +
          '<span class="cfm-drawer-sub" data-cfm-user-sub>登录以同步提交与收藏</span>' +
        '</span>' +
      '</div>';
    }
    return '<a class="cfm-drawer-id" href="/profile/' + encodeURIComponent(handle) + '">' +
      '<span class="cfm-ava" id="cfmAva" data-cfm-user-ava>' + esc(initial) + '</span>' +
      '<span class="cfm-drawer-text">' +
        '<span class="cfm-drawer-name" id="cfmDrawerName" data-cfm-user-name>' + esc(handle) + '</span>' +
        '<span class="cfm-drawer-sub" id="cfmDrawerSub" data-cfm-user-sub>Codeforces</span>' +
      '</span>' +
    '</a>';
  }

  /** 官方外壳节点：CSS 里已经 display:none，但节点还在就会继续被 CF 的脚本/定时器摆弄
   *  —— #body > div.side-bell 的 opacity 就是被它自己的计时器反复改（页面一直在闪）。
   *  直接摘掉更彻底：detectHandle 已经跑过，导航也不依赖这些节点了。 */
  function pruneLegacyChrome() {
    $$('#header, #footer, .menu-box, .mobile-toolbar, .side-bell, .lang-chooser > img').forEach((n) => {
      if (n.closest('.cfm-drawer, .cfm-rail, .cfm-sidebar-wrap')) return;
      n.remove();
    });
    // 精灵图四角只剥壳，容器还要用
    $$('.lt, .rt, .lb, .rb, .ilt, .irt, .ilb, .irb').forEach((n) => n.remove());
    // 移动版的外壳抽屉：里面还有侧栏就留给 adaptSidebar 处理，空的直接删
    $$('#swipe-sidebar').forEach((n) => {
      if (!n.querySelector('#sidebar, .cfm-sidebar-wrap')) n.remove();
    });
  }

  /** 官方角落通知（jGrowl）的容器挂在哪儿都有可能：body、#body，甚至某个壳里。
   *  祖先只要带 transform / filter / will-change，position:fixed 就会退化成本地定位
   *  —— 又变成「注入在页面里的一块」。统一提到 body 直接子级最稳。 */
  /** jGrowl 收尾：通知淡出/收拢后常留一个空壳（我们覆盖了它动画相关的样式，
   *  官方的 height/margin 收拢动画对 inline 才生效，padding 被 !important 钉住，
   *  于是内容没了、框还在）。这里把空壳和空容器一起清掉：
   *  · 通知：没有文本 / inline opacity 已到 0 / 高度 <6px → 移除；
   *  · 容器：一个可见通知都不剩 → 挂 .cfm-jg-empty 整体藏起（新通知来了自动恢复）。 */
  function pruneCornerNotices() {
    $$('div.jGrowl').forEach((box) => {
      let visible = 0;
      let boxHidden = false;
      try { boxHidden = getComputedStyle(box).display === 'none'; } catch (e) { /* ignore */ }
      $$('.jGrowl-notification', box).forEach((n) => {
        const empty = !(n.textContent || '').trim();
        let faded = false;
        try {
          const op = parseFloat(n.style.opacity);
          faded = op === 0 || n.style.display === 'none';
        } catch (e) { /* ignore */ }
        // collapsed 只在容器可见时有意义：容器藏起时新插入的通知高度必然是 0，
        // 不能因此把它当空壳删掉（否则新通知永远无法让容器恢复显示）
        let collapsed = false;
        try { collapsed = !boxHidden && n.getBoundingClientRect().height < 6; } catch (e) { /* ignore */ }
        if (empty || faded || collapsed) n.remove();
        else visible++;
      });
      box.classList.toggle('cfm-jg-empty', visible === 0);
    });
  }

  let jgMo = null;
  function hoistCornerNotices() {
    $$('div.jGrowl, #jGrowl').forEach((n) => {
      if (n.parentNode && n.parentNode !== document.body) document.body.appendChild(n);
    });
    pruneCornerNotices();
    // 通知的收拢动画改的是 inline style（attributes 变化），全局 observer 只看
    // childList 抓不到 —— 给容器单独挂一个只盯 style/子节点的轻量观察器
    if (!jgMo) {
      jgMo = new MutationObserver(() => setTimeout(pruneCornerNotices, 60));
    }
    $$('div.jGrowl').forEach((box) => {
      if (box.dataset.cfmJgMo) return;
      box.dataset.cfmJgMo = '1';
      jgMo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    });
  }

  function buildShell() {
    if (elBar || !document.body) return;

    elBar = h(
      '<header class="cfm-bar">' +
        '<button class="cfm-icon-btn" id="cfmMenuBtn" aria-label="打开菜单">' + svg('menu', 22) + '</button>' +
        '<a class="cfm-bar-logo" href="/" aria-label="Codeforces 首页">' +
          '<img src="/images/codeforces-logo.png" alt="Codeforces">' +
        '</a>' +
        '<div class="cfm-bar-title" id="cfmBarTitle"></div>' +
        '<button class="cfm-icon-btn" id="cfmThemeBtn" aria-label="切换主题"></button>' +
      '</header>'
    );
    document.body.appendChild(elBar);
    setBarTitle(pageTitle());

    const handle = detectHandle();
    HANDLE = handle;
    const initial = handle ? handle.slice(0, 1).toUpperCase() : '?';

    const hq = handle ? encodeURIComponent(handle) : '';
    // 先把所有链接和匹配度算出来，只有分数最高的那一条高亮
    const navRows = [];
    for (const g of NAV_GROUPS) {
      for (const it of g.items) {
        // 未登录时把「我的」下的页面指到登录页，避免 404
        const href = it[0].indexOf('{h}') >= 0
          ? (handle ? it[0].replace('{h}', hq) : '/enter')
          : it[0];
        navRows.push({ g: g.title, it, href, score: navScore(href) });
      }
    }
    const bestScore = navRows.reduce((m, r) => (r.score > m ? r.score : m), -1);
    const bestHref = (navRows.find((r) => r.score === bestScore) || {}).href || '';
    let navHTML = '';
    let lastGroup = '';
    for (const r of navRows) {
      if (r.g !== lastGroup) {
        if (lastGroup) navHTML += '</div>';
        navHTML += '<div class="cfm-nav-group"><div class="cfm-nav-title">' + esc(r.g) + '</div>';
        lastGroup = r.g;
      }
      const on = bestScore > 0 && r.href === bestHref ? ' on' : '';
      navHTML +=
        '<a class="cfm-nav-item' + on + '" href="' + r.href + '">' +
          '<span class="cfm-nav-ico">' + svg(r.it[3], 19) + '</span>' +
          '<span>' + esc(r.it[1]) + '</span>' +
          '<span class="cfm-nav-en">' + esc(r.it[2]) + '</span>' +
        '</a>';
    }
    if (lastGroup) navHTML += '</div>';
    if (handle) {
      navHTML += '<div class="cfm-nav-group"><a class="cfm-nav-item" href="/logout">' +
        '<span class="cfm-nav-ico">' + svg('logout', 19) + '</span><span>退出登录</span></a></div>';
    } else {
      navHTML = '<div class="cfm-auth-row">' +
        '<a class="cfm-btn block" href="/enter">登录</a>' +
        '<a class="cfm-btn block primary" href="/register">注册</a>' +
      '</div>' + navHTML;
    }

    elDrawer = h(
      '<aside class="cfm-drawer" id="cfmDrawer" aria-hidden="true">' +
        '<div class="cfm-drawer-head">' +
          userCardHTML(handle, initial) +
          '<button class="cfm-icon-btn" id="cfmDrawerClose" aria-label="关闭菜单" style="margin-left:auto">' + svg('close', 20) + '</button>' +
        '</div>' +
        navHTML +
        '<div class="cfm-drawer-foot">Codeforces Mobile · Reforged v' + CFM_VER + '<br>官方样式已剥离 · 全站自绘</div>' +
      '</aside>'
    );

    // 桌面左栏：和抽屉同一套导航，常驻在左侧（CSS 里手机上 display:none）
    elRail = h(
      '<aside class="cfm-rail" id="cfmRail" aria-label="站点导航">' +
        '<div class="cfm-drawer-head">' + userCardHTML(handle, initial).replace(/\sid="[^"]*"/g, '') + '</div>' +
        '<div class="cfm-rail-nav">' + navHTML + '</div>' +
        '<div class="cfm-rail-foot">Codeforces · Reforged v' + CFM_VER + '<br>官方样式已剥离</div>' +
      '</aside>'
    );

    elBackdrop = h('<div class="cfm-backdrop" id="cfmBackdrop"></div>');
    elSheetBack = h('<div class="cfm-backdrop" id="cfmSheetBackdrop"></div>');
    elSheet = h('<section class="cfm-sheet" id="cfmSheet" aria-hidden="true"></section>');

    elFab = h('<button class="cfm-fab" aria-label="回到顶部">' + svg('up', 20) + '</button>');
    elToast = h('<div class="cfm-toast"></div>');
    elLightbox = h('<div class="cfm-lightbox"></div>');

    document.body.appendChild(elBackdrop);
    document.body.appendChild(elDrawer);
    document.body.appendChild(elSheetBack);
    document.body.appendChild(elSheet);
    document.body.appendChild(elFab);
    document.body.appendChild(elToast);
    document.body.appendChild(elLightbox);

    // 桌面左栏必须落在 #body 里才能参与三栏栅格
    const bodyWrap = $('#body');
    if (bodyWrap) bodyWrap.insertBefore(elRail, bodyWrap.firstChild);

    // 官方外壳只隐藏太浪费：这些节点（尤其是 side-bell）还挂着 CF 的定时器/动画，
    // 会在后台反复改样式触发重排。直接摘掉，DOM 更小、也没有无谓的重绘。
    pruneLegacyChrome();

    $('#cfmMenuBtn', elBar).addEventListener('click', openDrawer);
    const closeBtn = $('#cfmDrawerClose', elDrawer);
    if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
    $('#cfmThemeBtn', elBar).addEventListener('click', cycleTheme);
    elBackdrop.addEventListener('click', closeDrawer);
    elSheetBack.addEventListener('click', closeSheet);
    elFab.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    elLightbox.addEventListener('click', () => elLightbox.classList.remove('on'));
    elDrawer.addEventListener('click', (e) => { if (e.target.closest('a')) setTimeout(closeDrawer, 60); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeDrawer(); closeSheet(); elLightbox.classList.remove('on'); }
    });

    let sx = 0, sy = 0, dragging = false;
    elDrawer.addEventListener('touchstart', (e) => {
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dragging = true;
    }, { passive: true });
    elDrawer.addEventListener('touchmove', (e) => {
      if (!dragging) return;
      const dx = e.touches[0].clientX - sx;
      const dy = Math.abs(e.touches[0].clientY - sy);
      if (dx < -40 && dy < 50) { dragging = false; closeDrawer(); }
    }, { passive: true });

    window.addEventListener('scroll', onScroll, { passive: true });
    if (mqWide && mqWide.addEventListener) {
      mqWide.addEventListener('change', () => {
        safe(layoutColumns, 'layoutColumns');
        safe(syncAccOpen, 'syncAccOpen');
      });
    }
    applyScheme();
  }

  function openDrawer() {
    if (!elDrawer) return;
    elDrawer.classList.add('on');
    elBackdrop.classList.add('on');
    elDrawer.setAttribute('aria-hidden', 'false');
  }
  function closeDrawer() {
    if (!elDrawer) return;
    elDrawer.classList.remove('on');
    elBackdrop.classList.remove('on');
    elDrawer.setAttribute('aria-hidden', 'true');
  }

  /** 底部弹层：body 与 footer 由调用方给 HTML，返回容器方便绑事件 */
  function openSheet(title, bodyHTML, footHTML) {
    if (!elSheet) return null;
    elSheet.innerHTML =
      '<div class="cfm-sheet-head">' +
        '<span>' + esc(title) + '</span>' +
        '<button class="cfm-icon-btn" id="cfmSheetClose" aria-label="关闭" style="margin-left:auto">' + svg('close', 20) + '</button>' +
      '</div>' +
      '<div class="cfm-sheet-body" id="cfmSheetBody">' + bodyHTML + '</div>' +
      (footHTML ? '<div class="cfm-sheet-foot" id="cfmSheetFoot">' + footHTML + '</div>' : '');
    elSheet.classList.add('on');
    elSheetBack.classList.add('on');
    elSheet.setAttribute('aria-hidden', 'false');
    const cb = $('#cfmSheetClose', elSheet);
    if (cb) cb.addEventListener('click', closeSheet);
    return elSheet;
  }
  function closeSheet() {
    if (!elSheet) return;
    elSheet.classList.remove('on');
    elSheetBack.classList.remove('on');
    elSheet.setAttribute('aria-hidden', 'true');
  }

  let fabVisible = false;
  function onScroll() {
    const show = window.scrollY > 480;
    if (show === fabVisible) return;
    fabVisible = show;
    if (elFab) elFab.classList.toggle('on', show);
  }

  let toastTimer = null;
  function toast(msg, ms) {
    if (!elToast) return;
    elToast.textContent = msg;
    elToast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.remove('on'), ms || 2200);
  }

  function openLightbox(src) {
    if (!elLightbox) return;
    elLightbox.innerHTML = '<img src="' + esc(src) + '" alt="">';
    elLightbox.classList.add('on');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fallthrough */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  7. 通用增强
   * ══════════════════════════════════════════════════════════════════════════ */

  /** CF 的测试详情是「隐藏模板 → JS clone → 填值」；模板和克隆体都别二次增强。 */
  function isTestDetailNode(n) {
    return !!(n && n.closest('.test-for-popup-proto, .test-for-popup, .next-or-prev-prototype, .tests-placeholder, .testResultBoxPrototype'));
  }

  /** 7.1 数据表统一装进 .cfm-tbl（横滑 + 吸附表头 + 滑动提示） */
  function enhanceTables() {
    $('#pageContent table').forEach((t) => {
      if (t.dataset.cfmTbl) return;
      if (isTestDetailNode(t)) return;
      if (t.closest('.cfm-tbl')) { t.dataset.cfmTbl = '1'; return; }
      if (t.closest('[style*="display: none"]')) return;
      const dt = t.closest('.datatable');
      if (dt && dt.style.display === 'none') return;

      const cols = t.rows[0] ? t.rows[0].cells.length : 0;
      if (cols < 2) return;

      t.dataset.cfmTbl = '1';
      const wrap = document.createElement('div');
      wrap.className = 'cfm-tbl';
      if (cols >= 5) wrap.classList.add('cfm-tbl--wide');
      if (t.classList.contains('standings')) wrap.classList.add('cfm-tbl--boxed');

      t.parentNode.insertBefore(wrap, t);
      wrap.appendChild(t);
      watchTableOverflow(wrap);
    });
  }

  function watchTableOverflow(wrap) {
    if (wrap.dataset.cfmHintWatched) return;
    wrap.dataset.cfmHintWatched = '1';
    let hint = null;
    const check = () => {
      const need = wrap.scrollWidth > wrap.clientWidth + 4;
      if (need && !hint) {
        hint = h('<div class="cfm-scrollhint">' + svg('chevron', 14) +
          '<span>表格可左右滑动</span></div>');
        if (wrap.classList.contains('cfm-tbl--boxed')) wrap.parentNode.insertBefore(hint, wrap);
        else wrap.parentNode.insertBefore(hint, wrap.nextSibling);
      } else if (!need && hint) {
        hint.remove(); hint = null;
      }
    };
    requestAnimationFrame(check);
    window.addEventListener('resize', () => setTimeout(check, 120), { passive: true });
  }

  /** 7.2 双击 → 单击（兜底：任何表格里带 ondblclick 的格子） */
  function fixDblClickOnly() {
    if (!isTouch) return;
    $$('table [ondblclick]').forEach((node) => {
      if (node.dataset.cfmDblFixed) return;
      node.dataset.cfmDblFixed = '1';
      const code = node.getAttribute('ondblclick');
      if (!node.getAttribute('onclick') && code) node.setAttribute('onclick', code);
      node.removeAttribute('ondblclick');
    });
  }

  /** 7.3 榜单格子：单击直达提交 / 唤起历史 */
  function fixStandingsTaps() {
    $$('table.standings').forEach((table) => {
      if (table.dataset.cfmTap) return;
      table.dataset.cfmTap = '1';

      table.addEventListener('click', (e) => {
        const td = e.target.closest('td[problemId]');
        if (!td) return;
        if (e.target.closest('a')) return;
        if (e.ctrlKey || e.metaKey) return;
        e.stopPropagation();
        e.preventDefault();
        openStandingsCell(td);
      }, true);

      let lpTimer = null, moved = false;
      table.addEventListener('touchstart', (e) => {
        const td = e.target.closest('td[problemId]');
        if (!td) return;
        moved = false;
        const x = e.touches[0].clientX, y = e.touches[0].clientY;
        clearTimeout(lpTimer);
        lpTimer = setTimeout(() => {
          if (moved) return;
          const title = (td.getAttribute('title') || '').trim();
          if (title) toast(title, 2600);
        }, 460);
        const onMove = (ev) => {
          if (Math.abs(ev.touches[0].clientX - x) > 12 || Math.abs(ev.touches[0].clientY - y) > 12) moved = true;
        };
        const onEnd = () => {
          clearTimeout(lpTimer);
          td.removeEventListener('touchmove', onMove);
          td.removeEventListener('touchend', onEnd);
          td.removeEventListener('touchcancel', onEnd);
        };
        td.addEventListener('touchmove', onMove, { passive: true });
        td.addEventListener('touchend', onEnd);
        td.addEventListener('touchcancel', onEnd);
      }, { passive: true });
    });
  }

  function openStandingsCell(td) {
    const sid = td.getAttribute('acceptedSubmissionId') || td.getAttribute('submissionId');
    const base = contestBase();
    if (sid && base) { location.href = base + '/submission/' + sid; return; }
    // 没有提交 ID（未通过 / 赛后）：唤起 CF 自带的历史弹层
    const ev = new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window });
    td.dispatchEvent(ev);
    if (!base) toast('这里没有可打开的提交');
  }

  /** 7.4 榜单顶部那句「请双击单元格」改成符合新交互的说明 */
  function fixStandingsHints() {
    $$('#pageContent div').forEach((div) => {
      if (div.dataset.cfmHint) return;
      const txt = (div.textContent || '').trim();
      if (!txt || txt.length > 240) return;
      if (txt.indexOf('double click into cells') < 0 && txt.indexOf('ctrl+click') < 0) return;
      div.dataset.cfmHint = '1';
      div.style.cssText = 'width:auto;margin:0 0 10px;font-size:12px;line-height:1.6;color:var(--tx3);text-align:left;';
      div.textContent = '单击格子即可打开该次提交（有 AC 记录时直达代码），长按查看该格的判定信息。';
    });
  }

  /** 7.5 榜单：只做加法减法，绝不改列结构
   *  v2.5~v2.8 走的是「合并三格 → 裁/补齐 cell → 插 colgroup → table-layout:fixed」，
   *  每一步都可能和真实结构对不上（team 赛 / IOI 榜 / 少格行），一错就整表错位。
   *  现在一个 cell 都不增不删（除了把 Hacks 列整体隐藏），列对齐完全交给浏览器：
   *  原生表格的列宽是全局算的，表头和每一行天然对齐，少 cell 的行只会在右侧留空。
   *  这里只干两件不改变列数的事：
   *   ① 选手列内容包一层 span —— 省略号只对块级元素生效；
   *   ② 隐藏用不上的 Hacks(*) 列（表头表体一起，列数一致所以不会错位）。
   *  不做冻结列：横向吸附要先量列宽，而浏览器对列宽会四舍五入，
   *  差半个像素就是「表头和表体压边」。 */
  function prepareStandings() {
    $$('table.standings').forEach((table) => {
      if (table.dataset.cfmSt) return;
      const head = table.rows[0];
      if (!head || head.cells.length < 3) return;
      table.dataset.cfmSt = '1';

      const rows = Array.prototype.slice.call(table.rows);
      const n = head.cells.length;
      // team / IOI 榜有用 colspan 合并格的：这种表一列都不动
      const hasSpan = rows.some((r) => Array.prototype.some.call(r.cells, (c) => (c.colSpan || 1) > 1));
      // 带合并格的榜单（team / IOI）整体跳过：列宽和列数都跟常规榜不一样
      if (hasSpan) { table.classList.add('cfm-st-raw'); return; }

      if (!hasSpan) {
        // 少 cell 的行只能在**尾部**补空格 —— 补在尾部不会让任何一列左移。
        // （旧版是在头部插格、再删三格，一旦行长度不一致就整行错位。）
        rows.forEach((r) => {
          while (r.cells.length < n) r.appendChild(document.createElement('td'));
        });
        const hide = [];
        Array.prototype.forEach.call(head.cells, (th, i) => {
          if ((th.textContent || '').trim() === '*' ||
              (th.getAttribute('title') || '').toLowerCase() === 'hacks') hide.push(i);
        });
        if (hide.length) {
          rows.forEach((r) => {
            hide.forEach((i) => {
              const c = r.cells[i];
              if (!c) return;
              c.style.display = 'none';
              c.dataset.cfmHidden = '1';
            });
          });
        }
      }

      // CF 在 th 上写了 width:2em / 4em / 5em 这种内联宽度：auto 布局下它们会
      // 把除了「选手」外的每一列都钉死，多出来的宽度全灌进选手列（桌面能撑到 600px+）。
      // 清掉，让浏览器按内容重新分配。
      Array.prototype.forEach.call(head.cells, (th) => {
        th.style.width = '';
        th.removeAttribute('width');
      });

      // 选手列包一层 span，长 handle 才会出省略号而不是把整表撑开
      rows.forEach((r, ri) => {
        if (ri === 0) return;
        const td = r.cells[1];
        if (!td || td.querySelector('.cfm-st-name')) return;
        const sp = document.createElement('span');
        sp.className = 'cfm-st-name';
        while (td.firstChild) sp.appendChild(td.firstChild);
        td.appendChild(sp);
      });
    });
  }

  function prepareAllStandings() {
    prepareStandings();
  }

  /** 7.5d 「我的比赛」(/contests/with/<handle>) 专属版式
   *  六列：Contest / Start time / Rank / Solved / Rating change / New rating。
   *  CF 给这些 th 写死了内联宽度（22em / 12em …），合计 700px 以上，窄屏只能横滑，
   *  右端那列 New rating 永远看不见 —— 就是「表格右侧被截断」。而且滑动条被我们藏了，
   *  用户根本不知道能滑。
   *  这里不猜列序：按表头文案给每格打 data-k，样式只认 data-k，
   *  以后 CF 调列顺序 / 加列都不会错位。窄屏直接变「一场一张卡」，不横滑。 */
  const MYC_MAP = [
    [/^#?\s*(contest|name)$/i, 'contest'],
    [/^start/i, 'start'],
    [/^rank$/i, 'rank'],
    [/^solved$/i, 'solved'],
    [/^rating\s*change$/i, 'delta'],
    [/^new\s*rating$/i, 'rating']
  ];

  function adaptMyContests() {
    $$('#pageContent table').forEach((table) => {
      if (table.dataset.cfmMyc) return;
      const head = table.rows[0];
      if (!head || head.cells.length < 4) return;
      const titles = Array.prototype.map.call(head.cells, (th) =>
        (th.textContent || '').replace(/\s+/g, ' ').trim());
      // 认表不认页：同时出现 New rating 与 Rating change 的才是这张表
      if (!titles.some((t) => /^new\s*rating$/i.test(t))) return;
      if (!titles.some((t) => /^rating\s*change$/i.test(t))) return;

      table.dataset.cfmMyc = '1';
      table.classList.add('cfm-myc');
      const keys = titles.map((t) => {
        for (let i = 0; i < MYC_MAP.length; i++) if (MYC_MAP[i][0].test(t)) return MYC_MAP[i][1];
        return '';
      });
      Array.prototype.forEach.call(table.rows, (row, ri) => {
        if (row.cells.length !== keys.length) return;
        Array.prototype.forEach.call(row.cells, (c, i) => {
          // 认不出的列给 x：卡片式布局里它独占一行，不会把栅格挤乱
          c.setAttribute('data-k', keys[i] || 'x');
          if (ri === 0) { c.style.width = ''; c.removeAttribute('width'); return; }
          // ICPC / 未 rated 的行只有 &nbsp;：清干净，卡片上的「→」才不会孤零零挂着
          const t = (c.textContent || '').replace(/\s+/g, '');
          if (!t) c.textContent = '';
        });
      });
    });
  }

  /** 7.6 代码块复制按钮 */
  function enhanceCodeBlocks() {
    $('#pageContent pre').forEach((pre) => {
      if (pre.dataset.cfmCopy) return;
      if (pre.closest('.sample-test')) return;
      if (pre.closest('#facebox')) return;
      // 测试详情模板：CF 自己会克隆并 setupCopyButtons。提前包 .cfm-codecard 会
      // 把模板里的 ? 占位和「复制」一起带进弹层，且和 CF 的 Copy 按钮重复。
      if (isTestDetailNode(pre)) return;
      pre.dataset.cfmCopy = '1';
      const box = document.createElement('div');
      box.className = 'cfm-codecard';
      pre.parentNode.insertBefore(box, pre);
      box.appendChild(pre);

      const btn = h('<button class="cfm-copy" type="button">复制</button>');
      btn.addEventListener('click', async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const ok = await copyText(pre.innerText.replace(/\u00a0/g, ' '));
        btn.textContent = ok ? '已复制' : '复制失败';
        setTimeout(() => { btn.textContent = '复制'; }, 1400);
      });
      box.appendChild(btn);
    });
  }

  /** 7.7 题面图片点击放大 */
  function enhanceImages() {
    $$('.ttypography img, .problem-statement img').forEach((img) => {
      if (img.dataset.cfmLb) return;
      if (img.closest('a')) return;
      if (/icon|emoji/i.test(img.className || '')) return;
      img.dataset.cfmLb = '1';
      img.addEventListener('click', () => openLightbox(img.currentSrc || img.src));
    });
  }

  /** 7.8 通用 [title] 长按提示（移动端没有 hover） */
  function enhanceTitles() {
    if (!isTouch) return;
    let timer = null, moved = false, startX = 0, startY = 0, cur = null;

    document.addEventListener('touchstart', (e) => {
      const t = e.target.closest('[title]');
      if (!t || t.closest('a[href]') || t.closest('.standings')) return;
      cur = t; moved = false;
      startX = e.touches[0].clientX; startY = e.touches[0].clientY;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (moved || !cur) return;
        const txt = (cur.getAttribute('title') || '').trim();
        if (txt) toast(txt, 2600);
      }, 480);
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!cur) return;
      if (Math.abs(e.touches[0].clientX - startX) > 12 || Math.abs(e.touches[0].clientY - startY) > 12) {
        moved = true; clearTimeout(timer);
      }
    }, { passive: true });

    document.addEventListener('touchend', () => { clearTimeout(timer); cur = null; }, { passive: true });
    document.addEventListener('touchcancel', () => { clearTimeout(timer); cur = null; }, { passive: true });
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  8. 页面级适配
   * ══════════════════════════════════════════════════════════════════════════ */

  /** 8.1 整理 CF 的 .datatable 结构（去四角、标题栏变 flex） */
  function normalizeDataTables() {
    $$('#pageContent .datatable').forEach((dt) => {
      if (dt.dataset.cfmNorm) return;
      dt.dataset.cfmNorm = '1';
      dt.style.background = 'transparent';
      dt.style.padding = '0';
      dt.style.margin = '0 0 12px';
      Array.prototype.slice.call(dt.children).forEach((c) => {
        if (/^(lt|rt|lb|rb|ilt|irt|ilb|irb)$/.test(c.className)) { c.remove(); return; }
        if (/background-color/i.test(c.getAttribute('style') || '')) {
          c.style.backgroundColor = 'transparent';
        }
      });
      // 有 rowCount 的那条就是标题栏
      const counter = dt.querySelector('.rowCount');
      if (counter) {
        let bar = counter;
        let guard = 0;
        while (bar && bar.parentElement && bar.parentElement !== dt && guard++ < 8) bar = bar.parentElement;
        if (bar && bar.parentElement !== dt) bar = null;
        if (bar && bar !== dt) {
          bar.classList.add('cfm-listhead');
          bar.style.cssText += ';padding:10px 12px;font-size:15px;font-weight:700;position:static;';
        }
      }
    });

    $$('#pageContent .datatable .filter input').forEach((inp) => {
      inp.setAttribute('style',
        'height:32px;min-height:32px;width:150px;font-size:14px;border-radius:0;padding:0 8px 0 28px;' +
        'border:1px solid var(--ln2);background:var(--sf);color:var(--tx);box-shadow:none');
    });
    $$('#pageContent .datatable .filter img, #pageContent .datatable .closed').forEach((img) => {
      img.setAttribute('style', 'width:20px;height:20px;opacity:.6;padding:8px;margin-right:2px;vertical-align:middle');
    });
    // 标题栏右侧那一坨原来是 absolute 定位，现在由 flex 接管
    $$('#pageContent .datatable .cfm-listhead > div[style*="position:absolute"]').forEach((box) => {
      box.setAttribute('style', 'position:static;margin-left:auto;display:flex;align-items:center;gap:4px;');
    });
  }

  /** 8.2 题库列表 → 卡片流 */
  function adaptProblemset() {
    const table = $('#pageContent table.problems');
    if (!table || table.dataset.cfmCards) return;

    const rows = Array.prototype.slice.call(table.rows).filter((tr) =>
      tr.querySelector('a[href*="/problemset/problem/"], a[href*="/problemset/acmsguru/problem/"]'));
    if (!rows.length) return;

    table.dataset.cfmCards = '1';
    const dt = table.closest('.datatable');
    const anchorNode = dt || table;
    const list = document.createElement('div');
    list.className = 'cfm-plist';

    rows.forEach((tr) => {
      // 题号列也有一个同样的链接，题名要取非题号列里的那个
      const link = tr.querySelector('td:not(.id) a[href*="/problem"]') ||
                   tr.querySelector('a[href*="/problem"]');
      if (!link) return;
      const href = link.getAttribute('href');
      const name = link.textContent.replace(/\s+/g, ' ').trim();

      const idCell = tr.querySelector('td.id') || tr.cells[0];
      const pid = idCell ? idCell.textContent.replace(/\s+/g, '').trim() : '';

      const ratingEl = tr.querySelector('.ProblemRating');
      const rating = ratingEl ? parseInt(ratingEl.textContent.replace(/[^\d]/g, ''), 10) : NaN;

      const seenTag = {};
      const tags = [];
      $$('a[href*="tags="]', tr).forEach((a) => {
        const h2 = a.getAttribute('href') || a.textContent.trim();
        const label = a.textContent.trim();
        if (!label || seenTag[h2]) return;
        seenTag[h2] = 1;
        tags.push(label);
      });

      const lastCell = tr.cells[tr.cells.length - 1];
      const solved = lastCell ? (lastCell.textContent.match(/(\d+)/) || [])[1] : '';

      let side = '';
      if (!isNaN(rating)) side += '<span class="cfm-rate ' + diffClass(rating) + '">' + rating + '</span>';
      if (solved) side += '<span class="cfm-p-solved">✓ ' + esc(formatNum(solved)) + '</span>';

      list.appendChild(h(
        '<a class="cfm-p" href="' + esc(href) + '">' +
          '<div class="cfm-p-id">' + esc(pid) + '</div>' +
          '<div class="cfm-p-main">' +
            '<div class="cfm-p-name">' + esc(name) + '</div>' +
            (tags.length ? '<div class="cfm-p-tags">' + tags.map((t) =>
              '<span class="cfm-chip">' + esc(t) + '</span>').join('') + '</div>' : '') +
          '</div>' +
          '<div class="cfm-p-side">' + side + '</div>' +
        '</a>'
      ));
    });

    if (!list.children.length) return;

    // 列表头（「Problems」标题 + 搜索/过滤）原本在 .datatable 里，
    // 而 .datatable 紧接着要被隐藏，所以先把它拎出来，否则搜索入口会一起消失。
    const head = dt ? dt.querySelector('.cfm-listhead') : null;
    if (head) anchorNode.parentNode.insertBefore(head, anchorNode);
    anchorNode.parentNode.insertBefore(list, head ? head.nextSibling : anchorNode);
    anchorNode.style.display = 'none';
    if (head) addListSearch(head, list, '.cfm-p', '搜索题目 / 标签');

  }

  /**
   * 搜索：CF 原生的放大镜输入框在触屏上又小又隐蔽（还得先点图标才出现），
   * 所以额外在列表头里放一个常驻搜索框，两者共用一个过滤函数。
   */
  function filterCards(list, itemSel, head, q) {
    const kw = String(q || '').trim().toLowerCase();
    let shown = 0;
    $$(itemSel, list).forEach((el) => {
      const hit = !kw || (el.textContent || '').toLowerCase().indexOf(kw) >= 0;
      el.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    const counter = head.querySelector('.rowCount');
    if (counter) counter.textContent = String(shown);
    const empty = head.parentNode.querySelector('.cfm-empty');
    if (!shown && kw) {
      if (!empty) {
        const e = h('<div class="cfm-empty">没有匹配的条目</div>');
        list.parentNode.insertBefore(e, list.nextSibling);
      }
    } else if (empty) {
      empty.remove();
    }
  }

  function addListSearch(head, list, itemSel, placeholder) {
    if (!head || head.dataset.cfmSearch) return;
    head.dataset.cfmSearch = '1';
    head.style.flexWrap = 'wrap';
    head.style.rowGap = '8px';

    const box = h(
      '<div class="cfm-search">' + svg('search', 18) +
        '<input type="search" enterkeyhint="search" placeholder="' + esc(placeholder || '搜索') + '" aria-label="搜索"></div>'
    );
    const inp = $('input', box);
    let timer = null;
    inp.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => filterCards(list, itemSel, head, inp.value), 120);
    });

    // 原生那个（点开放大镜后会出现）也接上，避免两套行为不一致
    const native = head.querySelector('.filter input');
    if (native && !native.dataset.cfmFilter) {
      native.dataset.cfmFilter = '1';
      native.addEventListener('input', () => filterCards(list, itemSel, head, native.value));
    }

    // 搜索框放在标题行下面一行
    const abs = head.querySelector('div[style*="position:absolute"], div[style*="static"]');
    if (abs && abs.parentElement === head) head.appendChild(box);
    else head.appendChild(box);
  }

  function diffClass(r) {
    if (r < 1200) return 'cfm-d1';
    if (r < 1400) return 'cfm-d2';
    if (r < 1600) return 'cfm-d3';
    if (r < 1900) return 'cfm-d4';
    if (r < 2200) return 'cfm-d5';
    if (r < 2400) return 'cfm-d6';
    if (r < 2600) return 'cfm-d7';
    return 'cfm-d8';
  }

  function formatNum(s) {
    const n = parseInt(String(s).replace(/\D/g, ''), 10);
    if (!isFinite(n)) return String(s);
    if (n < 10000) return String(n);
    return Math.round(n / 1000) + 'k';
  }

  /** 8.3 提交记录表 → 卡片 */
  function adaptStatusTable() {
    $$('#pageContent table.status-frame-datatable, #pageContent table.status-frame').forEach((table) => {
      if (table.dataset.cfmCards) return;
      const headRow = table.rows[0];
      if (!headRow || headRow.cells.length < 6 || !headRow.querySelector('th')) return;

      const heads = Array.prototype.map.call(headRow.cells, (c) => c.textContent.trim().toLowerCase());
      if (!heads.some((t) => t.indexOf('verdict') >= 0)) return;

      const idx = {};
      heads.forEach((t, i) => {
        if (/^#/.test(t)) idx.id = i;
        else if (t.indexOf('when') >= 0) idx.when = i;
        else if (t.indexOf('who') >= 0) idx.who = i;
        else if (t.indexOf('problem') >= 0) idx.problem = i;
        else if (t.indexOf('lang') >= 0) idx.lang = i;
        else if (t.indexOf('verdict') >= 0) idx.verdict = i;
        else if (t.indexOf('time') === 0) idx.ms = i;
        else if (t.indexOf('memory') >= 0) idx.mem = i;
      });
      if (idx.verdict == null) return;

      const rows = Array.prototype.slice.call(table.rows, 1).filter((tr) => tr.cells.length === heads.length);
      if (!rows.length) return;

      table.dataset.cfmCards = '1';
      const list = document.createElement('div');
      list.className = 'cfm-sub-list';

      rows.forEach((tr) => {
        const cells = tr.cells;
        const value = (i) => (i != null && cells[i] ? cells[i].textContent.replace(/\s+/g, ' ').trim() : '');

        const link = tr.querySelector('a[href*="/submission/"]');
        const href = link ? link.getAttribute('href') : '';

        const verdict = value(idx.verdict);
        const tone = verdictTone(verdict);

        const probCell = idx.problem != null ? cells[idx.problem] : null;
        const probText = probCell ? probCell.textContent.replace(/\s+/g, ' ').trim() : '';
        const probHref = probCell && probCell.querySelector('a') ? probCell.querySelector('a').getAttribute('href') : '';

        const card = h(
          '<div class="cfm-sub ' + tone + '">' +
            '<div class="cfm-sub-top">' +
              '<span class="cfm-verdict ' + tone + '">' + esc(verdict || '—') + '</span>' +
              '<span class="cfm-sub-id">#' + esc(value(idx.id)) + '</span>' +
            '</div>' +
            '<div class="cfm-sub-prob">' + esc(probText || '—') + '</div>' +
            '<div class="cfm-sub-meta">' +
              [idx.who, idx.when, idx.lang, idx.ms, idx.mem]
                .map((i) => (i != null ? value(i) : ''))
                .filter((t) => t && !/^0\s*(KB|MB|B|ms|s)$/i.test(t))
                .map((t) => '<span>' + esc(t) + '</span>')
                .join('') +
            '</div>' +
          '</div>'
        );

        const probAnchor = card.querySelector('.cfm-sub-prob');
        if (probAnchor && probHref) {
          probAnchor.innerHTML = '<a href="' + esc(probHref) + '">' + esc(probText) + '</a>';
        }

        card.addEventListener('click', (e) => {
          if (e.target.closest('a')) return;
          if (href) location.href = href;
        });

        list.appendChild(card);
      });

      const dt = table.closest('.datatable');
      const host = dt || table;
      const head = dt ? dt.querySelector('.cfm-listhead') : null;
      if (head) host.parentNode.insertBefore(head, host);
      host.parentNode.insertBefore(list, head ? head.nextSibling : host);
      host.style.display = 'none';
      if (head) addListSearch(head, list, '.cfm-sub', '搜索提交 / 用户 / 题号');
    });
  }

  function verdictTone(v) {
    const s = (v || '').toLowerCase();
    if (!s) return 'gray';
    if (s.indexOf('accepted') >= 0 || s === 'ok') return 'good';
    if (s.indexOf('wrong') >= 0 || s.indexOf('runtime') >= 0 || s.indexOf('compilation') >= 0 ||
        s.indexOf('memory') >= 0 || s.indexOf('idleness') >= 0 || s.indexOf('presentation') >= 0) return 'bad';
    if (s.indexOf('time limit') >= 0 || s.indexOf('testing') >= 0 || s.indexOf('waiting') >= 0 ||
        s.indexOf('challenged') >= 0 || s.indexOf('skipped') >= 0 || s.indexOf('partial') >= 0) return 'warn';
    return 'gray';
  }

  /** 8.4 侧栏 → 折叠卡片
   *  真实 CF 的侧栏有两种挂法：#body > #sidebar，或 #body > #swipe-sidebar > #sidebar。
   *  这里统一揉成「#body 的最后一个孩子」.cfm-sidebar-wrap —— 桌面三栏栅格靠它占右列。 */
  function adaptSidebar() {
    const body = $('#body') || document.body;
    let wrap = $('.cfm-sidebar-wrap', body);
    const sidebar = $('#sidebar');

    if (!wrap && (sidebar || $('#swipe-sidebar'))) {
      const src = sidebar || $('#swipe-sidebar');
      wrap = document.createElement('div');
      wrap.className = 'cfm-sidebar-wrap';
      src.parentNode.insertBefore(wrap, src.nextSibling);
      while (src.firstChild) wrap.appendChild(src.firstChild);
      if (src.id === 'sidebar') src.remove();
      // 万一把 #sidebar 整个搬进来了，把这层壳拆掉
      const inner = wrap.querySelector('#sidebar');
      if (inner) {
        while (inner.firstChild) inner.parentNode.insertBefore(inner.firstChild, inner);
        inner.remove();
      }
    }
    if (!wrap) return;
    if (wrap.parentNode !== body) body.appendChild(wrap);

    // swipe 外壳（含它自己的按钮）此时已经空了
    const swipe = $('#swipe-sidebar');
    if (swipe && !swipe.contains(wrap)) swipe.remove();

    $$('.roundbox', wrap).forEach((box) => {
      if (box.closest('.cfm-acc') || box.parentElement.closest('.roundbox')) return;
      const cap = box.querySelector('.caption.titled, .caption');
      let label = cap ? cap.textContent.replace(/[→\s]+/g, ' ').trim() : '';
      if (!label) {
        const firstLink = box.querySelector('a');
        label = firstLink ? firstLink.textContent.replace(/\s+/g, ' ').trim() : '侧栏信息';
      }
      const details = document.createElement('details');
      details.className = 'cfm-acc';
      const summary = document.createElement('summary');
      summary.innerHTML = '<span class="cfm-acc-label">' + esc(label) + '</span>';
      const accBody = document.createElement('div');
      accBody.className = 'cfm-acc-body';
      accBody.appendChild(box);
      details.appendChild(summary);
      details.appendChild(accBody);
      wrap.appendChild(details);
    });

    syncAccOpen();
  }

  /** 桌面侧栏是常驻右列，折叠块默认展开；手机仍然收着 */
  const mqWide = (typeof window.matchMedia === 'function') ? window.matchMedia('(min-width: 1000px)') : null;
  function syncAccOpen() {
    const wide = !!(mqWide && mqWide.matches);
    $$('.cfm-sidebar-wrap > .cfm-acc').forEach((d) => { if (wide) d.open = true; });
  }

  /** 8.4b 排序方式表单：float:right 的老写法在小屏上会堆成一列 */
  function polishSortForms() {
    $$('#pageContent form.choose-order').forEach((f) => {
      if (f.dataset.cfmSort) return;
      f.dataset.cfmSort = '1';
      f.classList.add('cfm-order');
      const holder = f.parentElement;
      if (holder && holder.parentElement) {
        holder.style.setProperty('float', 'none', 'important');
        holder.style.display = 'block';
        holder.style.marginLeft = '0';
      }
    });
    $$('#pageContent div[style*="float: right"], #pageContent div[style*="float:right"]').forEach((d) => {
      if (d.dataset.cfmFloat) return;
      d.dataset.cfmFloat = '1';
      d.style.setProperty('float', 'none', 'important');
      d.style.display = 'block';
      d.style.marginLeft = '0';
    });
  }

  /* ══════════════════════════════════════════════════════════════════════════
   *  8.4  个人页重写：hero → 数字条 → rating 曲线 → 提交热力图
   *
   *  官方那两张图是照桌面比例画的：rating 用 canvas 拉满 1000px，390px 屏上被
   *  压成一条几乎平的线、日期标签互相叠；热力图则横向溢出、格子挤到 2px。
   *  这里整块接管：数据走 CF API（user.info / user.rating / user.status），
   *  图形自己画（SVG + CSS Grid），按容器宽度重排，点一下给读数。
   * ══════════════════════════════════════════════════════════════════════════ */

  const PROF_RE = /^\/profile\/([^/?#]+)\/?$/;
  const CFM_VER = '3.2';
  const DAY_MS = 86400000;
  const RATING_BANDS = [1200, 1400, 1600, 1900, 2100, 2400];
  const MONTH_CN = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

  function profilePageHandle() {
    const m = PATH.match(PROF_RE);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  function fmtNum(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function dayStart(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }
  function dayKey(ms) {
    const d = new Date(ms);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function dateLabel(ms) {
    const d = new Date(ms);
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate());
  }

  function cacheGet(key, ttl) {
    try {
      const c = JSON.parse(kv.get(key, 'null') || 'null');
      if (c && c.t && Date.now() - c.t < ttl) return c.v;
    } catch (e) { /* ignore */ }
    return null;
  }
  function cacheSet(key, v) {
    try { kv.set(key, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* 超配额就算了 */ }
  }

  /* ---- 8.4a 把官方那两张图整块摘掉 -------------------------------------- */

  /* 上一版为什么漏？
     1. 旧判定里 `box.querySelector('form, input, textarea, select')` 一票否决 ——
        官方贡献图自带「choose year」的年头下拉，于是整块永远判不出来；
     2. 只扫 #pageContent 的直接子节点，图要是被包了一层壳就逃掉了；
     3. 只给 8 次补扫机会，图在 load 之后才注入时就再也不管了。
     现在改成：按「图的画法」认图（canvas / 稠密 svg / 年头下拉 / 几百个底色块 / 标题），
     最内层优先删，再把只剩标题的空壳一起清掉。 */

  const YEAR_OPT_RE = /^(19|20)\d{2}$|^(all|last)\b|year/i;
  const OWN_SEL = '.cfm-prof-card,.cfm-prof-stats,.cfm-prof-hero,.cfm-rail,.cfm-sidebar-wrap,' +
    '.cfm-drawer,.cfm-bar,.cfm-sheet,#cfmRail,.cfm-hscroll,.cfm-hrt-tip';

  // 官方侧栏里的东西哪怕被我们包了一层，也还是「官方内容」，不能当成自己的 UI 放过
  function isOwnUI(el) {
    if (!el || !el.closest) return false;
    if (el.closest('#sidebar')) return false;
    return !!el.closest(OWN_SEL);
  }

  function depthOf(el) {
    let d = 0;
    let n = el;
    while ((n = n.parentElement)) d += 1;
    return d;
  }

  /** 这一块里有没有「官方图表」的特征，返回命中的特征名（空串 = 不是图） */
  function chartKindIn(box) {
    if (!box || box.nodeType !== 1) return '';
    if (isOwnUI(box)) return '';
    // 包着我们自己卡片的壳别碰：里面的 .cfm-heat 会被下面的色块计数误判
    if (box.querySelector('[data-cfm-own]')) return '';
    if (box.querySelector('canvas')) return 'canvas';

    const svg = box.querySelector('svg');
    if (svg && svg.querySelectorAll('*').length > 12) return 'svg';

    // 「choose year」——官方热力图独有的年头下拉，比数方块可靠得多
    const sel = box.querySelector('select');
    if (sel) {
      const years = Array.prototype.filter.call(sel.options || [], (o) =>
        YEAR_OPT_RE.test((o.textContent || '').trim()));
      if (years.length >= 2) return 'year-select';
    }

    // 各个版本的热力图都是画成一堆小方块：内联底色 / .day / .cell / 日历格
    // （再加一条「几乎没字」的条件，免得把带斑马纹的正文表格当成热力图端走）
    const cells = box.querySelectorAll(
      '[style*="background"],.day,.cell,td[class*="cell"],[class*="calendar"],[class*="heat"]');
    if (cells.length > 40 && (box.textContent || '').replace(/\s+/g, '').length < 120) return 'cells';

    const cap = box.querySelector('.caption,.titled,h3,h2');
    const txt = cap ? cap.textContent.replace(/\s+/g, ' ').trim() : '';
    if (txt) {
      if (/contribution|heat-?map|calendar|activity/i.test(txt)) return 'caption';
      if (/rating|graph/i.test(txt) && !box.querySelector('a[href*="/contest/"]')) return 'caption';
    }
    return '';
  }

  /** 图被摘走之后，CF 那个「只剩一个标题」的 roundbox 空壳 */
  function isGhostBlock(box) {
    if (!box || box.nodeType !== 1) return false;
    if (box.matches('#pageContent,#sidebar,.userbox,.second-level-menu,.content-with-sidebar')) return false;
    if (isOwnUI(box)) return false;
    if (box.querySelector('img,canvas,svg,a,input,button,textarea,table,li,pre,code,iframe')) return false;
    return (box.textContent || '').replace(/\s+/g, '').length <= 40;
  }

  function legacyRoots() {
    const out = [];
    ['#pageContent', '#sidebar', '.content-with-sidebar'].forEach((s) => {
      const el = $(s);
      if (el && out.indexOf(el) < 0) out.push(el);
    });
    return out;
  }

  /** 重活：删图。只有个人页才有官方图表，其他页面直接不碰（比赛页的 rating 变化图是有用的） */
  function stripLegacyCharts() {
    if (!profilePageHandle()) return 0;
    const roots = legacyRoots();
    if (!roots.length) return 0;

    let n = 0;
    const cands = [];
    roots.forEach((root) => {
      Array.prototype.forEach.call(root.children, (b) => cands.push(b));
      $$('.roundbox, .titled, table', root).forEach((b) => cands.push(b));
    });

    // 最内层优先：先摘真正的图块，外层才不会连带把正文一起端走
    cands.sort((a, b) => depthOf(b) - depthOf(a));
    const seen = new Set();
    cands.forEach((box) => {
      if (seen.has(box) || !document.contains(box)) return;
      seen.add(box);
      if (box.matches('.userbox,.info,.second-level-menu')) return;
      if (!chartKindIn(box)) return;
      box.remove();
      n += 1;
    });

    // 空壳补刀：删完之后只剩「Contribution」一行字的 roundbox
    roots.forEach((root) => {
      Array.prototype.slice.call(root.children).forEach((box) => {
        if (!document.contains(box) || !isGhostBlock(box)) return;
        box.remove();
        n += 1;
      });
    });
    return n;
  }

  /** 廉价预检：没有图元就不用跑全量判定（观察器每次攒批都会调一次） */
  function legacyProbe() {
    const roots = legacyRoots();
    for (const root of roots) {
      const hits = root.querySelectorAll('canvas,svg,select');
      for (const el of hits) if (!isOwnUI(el)) return true;
      let c = 0;
      const tinted = root.querySelectorAll('[style*="background"],[class*="calendar"],[class*="heat"]');
      for (const el of tinted) { if (!isOwnUI(el) && ++c > 40) return true; }
    }
    return false;
  }

  // 图是页面后期注入的，一次扫描拦不住；但也不能无限扫 —— 1.2s 一次 + 廉价预检足够
  let lastStrip = 0;
  function sweepLegacyCharts() {
    if (!profilePageHandle()) return 0;
    const now = Date.now();
    if (now - lastStrip < 1200) return 0;
    lastStrip = now;
    if (!legacyProbe()) return 0;
    return stripLegacyCharts();
  }

  // 排查用：控制台里 cfmClean() 可以手动再清一次，返回删掉的块数
  try {
    window.cfmClean = () => {
      lastStrip = 0;
      return stripLegacyCharts();
    };
  } catch (e) { /* ignore */ }

  /* ---- 8.4b 数字：优先 API，读不到就退回去解析 .info --------------------- */

  function parseInfoNumbers() {
    const out = { rating: null, maxRating: null, contribution: null };
    $$('#pageContent .info li').forEach((li) => {
      const t = li.textContent.replace(/\s+/g, ' ').trim();
      let m;
      if (out.rating == null && (m = t.match(/(?:contest\s+)?rating[^\d-]*(-?\d+)/i))) out.rating = +m[1];
      if (out.maxRating == null && (m = t.match(/max[^\d]*(\d+)/i))) out.maxRating = +m[1];
      if (out.contribution == null && (m = t.match(/contribution[^\d+-]*([+-]?\d+)/i))) out.contribution = +m[1];
    });
    return out;
  }

  function fillProfStats(el, d) {
    if (!el) return;
    const cells = [
      ['当前 Rating', d.rating != null ? String(d.rating) : '—', d.rating != null ? rankClassOf(d.rating) : ''],
      ['最高 Rating', d.maxRating != null ? String(d.maxRating) : '—', d.maxRating != null ? rankClassOf(d.maxRating) : ''],
      ['贡献', d.contribution != null ? (d.contribution > 0 ? '+' : '') + d.contribution : '—', ''],
      ['参赛场次', d.contests != null ? fmtNum(d.contests) : '—', '']
    ];
    el.innerHTML = cells.map((c) =>
      '<div class="cfm-prof-stat"><div class="k">' + esc(c[0]) + '</div>' +
      '<div class="v ' + c[2] + '">' + esc(c[1]) + '</div></div>'
    ).join('');
  }

  /* ---- 8.4c 骨架：hero / 数字条 / 两张图各一张卡 ------------------------- */

  function profShell(handle) {
    const pc = $('#pageContent');
    if (!pc) return null;

    const box = $('.userbox', pc);
    if (box) box.classList.add('cfm-prof-hero');

    const old = $('.cfm-prof-stats', pc);
    if (old) {
      return {
        stats: old,
        rate: $('.cfm-prof-rate', pc),
        heat: $('.cfm-prof-heat', pc),
        rateHeat: $('.cfm-prof-rateheat', pc)
      };
    }

    const stats = h(
      '<div class="cfm-prof-stats" data-cfm-chart-host="1" data-cfm-own="1">' +
      '</div>'
    );

    const rateCard = h(
      '<section class="cfm-prof-card cfm-prof-rate" data-cfm-chart-host="1" data-cfm-own="1">' +
        '<div class="hd"><h3>Rating 曲线</h3><span class="meta" data-cfm-rt-meta>加载中…</span></div>' +
        '<div class="bd">' +
          '<div class="cfm-chart-wrap" data-cfm-chart="rating"><div class="cfm-skel"></div></div>' +
          '<div class="cfm-rt-list"></div>' +
        '</div>' +
      '</section>'
    );

    const heatCard = h(
      '<section class="cfm-prof-card cfm-prof-heat" data-cfm-chart-host="1" data-cfm-own="1">' +
        '<div class="hd"><h3>提交热力图</h3>' +
          '<select class="cfm-year" data-cfm-year="sub" aria-label="选择年份"></select>' +
        '</div>' +
        '<div class="bd">' +
          '<div class="cfm-heat-stats">加载中…</div>' +
          '<div class="cfm-heat cfm-heat--sub"></div>' +
          '<div class="cfm-heat-detail"></div>' +
          '<div class="cfm-heat-legend">' +
            '<span class="lbl">少</span><i></i><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><i class="lv4"></i><span class="lbl">多</span>' +
          '</div>' +
        '</div>' +
      '</section>'
    );

    const rateHeatCard = h(
      '<section class="cfm-prof-card cfm-prof-rateheat" data-cfm-chart-host="1" data-cfm-own="1">' +
        '<div class="hd"><h3>Rating-Based Heatmap</h3>' +
          '<select class="cfm-year" data-cfm-year="rate" aria-label="选择年份"></select>' +
        '</div>' +
        '<div class="bd">' +
          '<div class="cfm-heat-stats">加载中…</div>' +
          '<div class="cfm-heat cfm-heat--rating"></div>' +
          '<div class="cfm-heat-legend">' +
            '<span class="lbl">题目难度</span>' +
            '<i class="rk rk-gray"></i><span>&lt;1200</span>' +
            '<i class="rk rk-green"></i><span>1200</span>' +
            '<i class="rk rk-cyan"></i><span>1400</span>' +
            '<i class="rk rk-blue"></i><span>1600</span>' +
            '<i class="rk rk-violet"></i><span>1900</span>' +
            '<i class="rk rk-orange"></i><span>2100</span>' +
            '<i class="rk rk-red"></i><span>2400+</span>' +
          '</div>' +
        '</div>' +
      '</section>'
    );

    const anchor = box || pc.firstElementChild;
    if (!anchor || !anchor.parentNode) {
      pc.appendChild(stats); pc.appendChild(rateCard); pc.appendChild(heatCard); pc.appendChild(rateHeatCard);
    } else {
      let ref = anchor;
      [stats, rateCard, heatCard, rateHeatCard].forEach((n) => {
        ref.parentNode.insertBefore(n, ref.nextSibling);
        ref = n;
      });
    }

    return { stats, rate: rateCard, heat: heatCard, rateHeat: rateHeatCard };
  }

  /* ---- 8.4d rating 曲线：SVG 折线 + 分数段参考线 + 点选读数 -------------- */

  function renderRatingChart(wrap, list) {
    const last = list && list.length ? list[list.length - 1] : null;
    if (!list || list.length < 2) {
      wrap.innerHTML = '<div class="cfm-empty">还没有 rating 记录 —— 打一场 rated 比赛就有了。</div>';
      return;
    }

    const W = Math.max(240, Math.round(wrap.clientWidth || 300));
    const compact = W < 430;
    const wide = W >= 700;
    const H = wide ? 240 : (compact ? 148 : 196);
    const padL = wide ? 44 : (compact ? 30 : 36);
    const padR = wide ? 52 : (compact ? 34 : 42);
    const padT = 12;
    const padB = wide ? 26 : 20;
    const iw = W - padL - padR;
    const ih = H - padT - padB;

    const t0 = list[0].t;
    const t1 = list[list.length - 1].t;
    let lo = Infinity;
    let hi = -Infinity;
    list.forEach((p) => { if (p.r < lo) lo = p.r; if (p.r > hi) hi = p.r; });
    lo = Math.floor((lo - 60) / 100) * 100;
    hi = Math.ceil((hi + 60) / 100) * 100;
    if (hi - lo < 300) { lo -= 100; hi += 100; }

    const X = (t) => padL + (t1 === t0 ? iw / 2 : ((t - t0) / (t1 - t0)) * iw);
    const Y = (r) => padT + (1 - (r - lo) / (hi - lo)) * ih;
    const rk = rankClassOf(last.r) || 'user-gray';

    let s = '<svg class="cfm-chart-svg ' + rk + (wide ? ' cfm-chart-svg--wide' : '') + '" width="' + W + '" height="' + H +
      '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="rating 变化曲线">';

    // 分数段参考线（1200 / 1400 / … 就是 CF 的段位分界）
    let bands = 0;
    RATING_BANDS.forEach((b) => {
      if (b <= lo || b >= hi) return;
      bands += 1;
      const y = Y(b).toFixed(1);
      s += '<line class="cfm-chart-grid" x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>';
      s += '<text class="cfm-chart-ax" x="' + (padL - 4) + '" y="' + (+y + 3).toFixed(1) + '" text-anchor="end">' + b + '</text>';
    });
    if (!bands) {
      [lo, hi].forEach((b) => {
        const y = Y(b).toFixed(1);
        s += '<line class="cfm-chart-grid" x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '"/>';
        s += '<text class="cfm-chart-ax" x="' + (padL - 4) + '" y="' + (+y + 3).toFixed(1) + '" text-anchor="end">' + b + '</text>';
      });
    }

    // 折线 + 面积
    let d = '';
    list.forEach((p, i) => {
      d += (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p.r).toFixed(1);
    });
    s += '<path class="cfm-chart-area" d="' + d + 'L' + X(t1).toFixed(1) + ' ' + (H - padB) +
      'L' + X(t0).toFixed(1) + ' ' + (H - padB) + 'Z"/>';
    s += '<path class="cfm-chart-line" d="' + d + '"/>';

    list.forEach((p) => {
      s += '<circle class="cfm-chart-dot" cx="' + X(p.t).toFixed(1) + '" cy="' + Y(p.r).toFixed(1) + '" r="' + (wide ? 2.6 : 1.8) + '"/>';
    });
    s += '<circle class="cfm-chart-now" cx="' + X(t1).toFixed(1) + '" cy="' + Y(last.r).toFixed(1) + '" r="' + (wide ? 4.2 : 3.4) + '"/>';
    s += '<text class="cfm-chart-nowlbl" x="' + (X(t1) + 6).toFixed(1) + '" y="' + (Y(last.r) + 3.4).toFixed(1) + '">' +
      last.r + '</text>';

    // 横轴：按索引均分，最多 5 个，避免手机上标签叠在一起
    const ticks = wide ? 5 : (compact ? 3 : 4);
    for (let i = 0; i < ticks; i++) {
      const idx = Math.round((list.length - 1) * (i / (ticks - 1)));
      const p = list[idx];
      const x = X(p.t);
      const anchor = i === 0 ? 'start' : (i === ticks - 1 ? 'end' : 'middle');
      s += '<text class="cfm-chart-ax" x="' + x.toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '">' +
        new Date(p.t).getFullYear() + '</text>';
    }
    s += '</svg><div class="cfm-chart-tip" aria-hidden="true"></div>';
    wrap.innerHTML = s;
    wrap.dataset.cfmW = String(W);
    wrap._cfmList = list;   // 宽度变了要按同一份数据重画

    // 点选：手指或鼠标滑到哪一点，就报那一场
    const tip = wrap.querySelector('.cfm-chart-tip');
    const pts = list.map((p) => ({ x: X(p.t), y: Y(p.r), p }));
    const show = (clientX) => {
      const rect = wrap.getBoundingClientRect();
      const x = clientX - rect.left;
      let best = pts[0];
      let bd = Infinity;
      pts.forEach((q) => { const dd = Math.abs(q.x - x); if (dd < bd) { bd = dd; best = q; } });
      const p = best.p;
      const delta = p.r - (p.o != null ? p.o : p.r);
      tip.innerHTML =
        '<b>' + esc(p.name || 'Contest') + '</b>' +
        '<span>' + dateLabel(p.t) + ' · ' + p.r +
        (delta ? '（' + (delta > 0 ? '+' : '') + delta + '）' : '') + '</span>';
      const w = tip.offsetWidth || 120;
      const left = Math.max(6, Math.min(W - w - 6, best.x - w / 2));
      tip.style.left = left + 'px';
      tip.style.top = Math.max(0, best.y - tip.offsetHeight - 10) + 'px';
      tip.classList.add('on');
    };
    const hide = () => tip.classList.remove('on');

    wrap.addEventListener('pointerdown', (e) => { show(e.clientX); }, { passive: true });
    wrap.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || e.buttons) show(e.clientX);
    }, { passive: true });
    wrap.addEventListener('pointerleave', hide);
    wrap.addEventListener('pointercancel', hide);
  }

  function renderRecentContests(listEl, list) {
    if (!listEl) return;
    if (!list || !list.length) { listEl.innerHTML = ''; return; }
    const last = list.slice(-4).reverse();
    listEl.innerHTML = last.map((p) => {
      const delta = p.r - (p.o != null ? p.o : p.r);
      const cls = delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat');
      const dTxt = delta === 0 ? '±0' : (delta > 0 ? '+' : '') + delta;
      return '<a class="cfm-rt-item" href="/contest/' + encodeURIComponent(p.id || '') + '">' +
        '<span class="cfm-rt-name">' + esc(p.name || 'Contest') + '</span>' +
        '<span class="cfm-rt-rank">#' + esc(p.rank != null ? p.rank : '—') + '</span>' +
        '<span class="cfm-rt-delta ' + cls + '">' + esc(dTxt) + '</span>' +
      '</a>';
    }).join('');
  }

  /* ---- 8.4e 热力图公共件：年度选择 / 日历窗口 / 格子尺寸 ----------------- */

  /** 数据里出现过的年份 + 今年（今年一定要有，哪怕还没提交） */
  function heatYears(agg) {
    const set = {};
    if (agg && agg.days) for (const k in agg.days) { const y = parseInt(k, 10); if (y > 2000) set[y] = 1; }
    set[new Date().getFullYear()] = 1;
    return Object.keys(set).map(Number).sort((a, b) => b - a);
  }

  function heatYearOptions(agg, value) {
    let out =
      '<option value="r12"' + (value === 'r12' ? ' selected' : '') + '>最近 12 个月</option>' +
      '<option value="r26"' + (value === 'r26' ? ' selected' : '') + '>最近半年</option>';
    heatYears(agg).forEach((y) => {
      out += '<option value="y' + y + '"' + (value === 'y' + y ? ' selected' : '') + '>' + y + ' 年</option>';
    });
    return out;
  }

  function heatSelOf(v) {
    if (v === 'r26') return { kind: 'rolling', weeks: 26 };
    if (/^y(\d{4})$/.test(String(v || ''))) return { kind: 'year', year: +String(v).slice(1) };
    return { kind: 'rolling', weeks: 53 };
  }

  /** 把「最近 N 周 / 某个自然年」翻译成 [start, weeks] */
  function heatWindow(sel, today) {
    if (sel.kind === 'year') {
      const y = sel.year;
      const yStart = new Date(y, 0, 1).getTime();
      const yEnd = new Date(y, 11, 31).getTime();
      const start = yStart - ((new Date(yStart).getDay() + 6) % 7) * DAY_MS;
      return {
        start,
        weeks: Math.ceil(((yEnd - start) / DAY_MS + 1) / 7),
        year: y, yStart, yEnd
      };
    }
    const weeks = sel.weeks || 53;
    const dow = (new Date(today).getDay() + 6) % 7;              // 周一 = 0
    const endSunday = today + (6 - dow) * DAY_MS;
    return { start: endSunday - (weeks * 7 - 1) * DAY_MS, weeks, year: null };
  }

  /** 格子尺寸按可用宽度算：放不下就先收缝，再收格子 */
  function heatCellSize(host, weeks) {
    const avail = Math.max(200, Math.round(host.clientWidth || (host.parentElement && host.parentElement.clientWidth) || 300));
    const labelW = 15;
    const pick = (g) => Math.floor((avail - labelW - (weeks - 1) * g) / weeks);
    let gap = 2;
    let cell = pick(gap);
    if (cell < 6) { gap = 1; cell = pick(gap); }
    cell = Math.max(4, Math.min(13, cell));
    return { cell, gap, labelW };
  }

  function heatMonthsHTML(win, cell, gap, labelW) {
    let out = '';
    let lastMonth = -1;
    let lastLabelX = -999;
    for (let w = 0; w < win.weeks; w++) {
      const ms = win.start + w * 7 * DAY_MS;
      const d = new Date(ms);
      const m = d.getMonth();
      if (m === lastMonth) continue;
      lastMonth = m;
      // 年视图里，跨年那几列属于上一年的尾巴，别标月份
      if (win.year != null && d.getFullYear() < win.year) continue;
      const left = labelW + w * (cell + gap);
      if (left - lastLabelX < 20) continue;        // 一年视图格子很窄，标签隔太近就跳过
      lastLabelX = left;
      out += '<span class="cfm-heat-m" style="left:' + left + 'px">' + MONTH_CN[m] + '</span>';
    }
    return out;
  }

  function heatShellHTML(cells, months) {
    return '<div class="cfm-heat-months" style="height:14px">' + months + '</div>' +
      '<div class="cfm-heat-body">' +
        '<div class="cfm-heat-wd">' +
          '<span style="grid-row:1">一</span><span style="grid-row:3">三</span><span style="grid-row:5">五</span>' +
        '</div>' +
        '<div class="cfm-heat-grid">' + cells + '</div>' +
      '</div>';
  }

  /* ---- 8.4f 提交热力图：CSS Grid，一周一列，绿色分档 --------------------- */

  function heatRender(card, agg, win) {
    const host = card.querySelector('.cfm-heat');
    const statsEl = card.querySelector('.cfm-heat-stats');
    const detailEl = card.querySelector('.cfm-heat-detail');
    if (!host) return;

    const days = (agg && agg.days) || {};
    const today = dayStart(Date.now());
    const sz = heatCellSize(host, win.weeks);

    // 分档用「这个人自己的分布」而不是绝对次数：
    // 一天 1 次的人和一天 30 次的人，都应该看到有层次的图，而不是一整片最深色
    const perDay = [];
    for (const k in days) if (days[k] && days[k][0] > 0) perDay.push(days[k][0]);
    perDay.sort((a, b) => a - b);
    const qt = (p) => (perDay.length ? perDay[Math.min(perDay.length - 1, Math.floor(p * perDay.length))] : 1);
    const th1 = Math.max(1, qt(0.35));
    const th2 = Math.max(th1 + 1, qt(0.62));
    const th3 = Math.max(th2 + 1, qt(0.85));
    const lvOf = (n) => (n <= 0 ? 0 : (n <= th1 ? 1 : (n <= th2 ? 2 : (n <= th3 ? 3 : 4))));

    let total = 0;
    let ac = 0;
    let activeDays = 0;
    let run = 0;
    let best = 0;
    let cells = '';

    for (let w = 0; w < win.weeks; w++) {
      for (let d = 0; d < 7; d++) {
        const ms = win.start + (w * 7 + d) * DAY_MS;
        if (win.year != null && (ms < win.yStart || ms > win.yEnd)) {
          cells += '<i class="cfm-heat-c lv0 out"></i>';
          continue;
        }
        if (ms > today) { cells += '<i class="cfm-heat-c lv0 out"></i>'; continue; }
        const k = dayKey(ms);
        const rec = days[k];
        const all = rec ? rec[0] : 0;
        const ok = rec ? rec[1] : 0;
        const lv = lvOf(all);
        total += all;
        ac += ok;
        if (all > 0) {
          activeDays += 1;
          run += 1;
          if (run > best) best = run;
        } else {
          run = 0;
        }
        cells += '<i class="cfm-heat-c lv' + lv + '" data-ms="' + ms + '" data-a="' + all + '" data-b="' + ok +
          '" title="' + dateLabel(ms) + ' · 提交 ' + all + ' · 通过 ' + ok + '"></i>';
      }
    }

    // 当前连续：从今天往回数（今天没交就从昨天数）
    let cur = 0;
    for (let i = 0; i < 400; i++) {
      const ms = today - i * DAY_MS;
      if (win.year != null && (ms < win.yStart || ms > win.yEnd)) break;
      const rec = days[dayKey(ms)];
      if (rec && rec[0] > 0) cur += 1;
      else if (i === 0) continue;
      else break;
    }

    host.style.setProperty('--cell', sz.cell + 'px');
    host.style.setProperty('--gap', sz.gap + 'px');
    host.innerHTML = heatShellHTML(cells, heatMonthsHTML(win, sz.cell, sz.gap, sz.labelW));

    if (statsEl) {
      const span = win.year != null ? win.year + ' 年' : (win.weeks >= 53 ? '近一年' : '近半年');
      statsEl.innerHTML =
        '<span><b>' + fmtNum(total) + '</b> 次提交</span>' +
        '<span><b>' + fmtNum(ac) + '</b> 次通过</span>' +
        '<span><b>' + fmtNum(activeDays) + '</b> 个活跃日</span>' +
        '<span>最长连续 <b>' + best + '</b> 天</span>' +
        '<span>当前连续 <b>' + cur + '</b> 天</span>' +
        (agg && agg.capped ? '<span class="cfm-heat-note">近 ' + fmtNum(agg.total) + ' 次提交</span>' : '');
      statsEl.setAttribute('title', span + ' · 每天提交次数（含未通过）');
    }

    // 默认读数：今天；今天没提交就找窗口内最近有提交的一天
    let sel = today;
    if (!days[dayKey(sel)] || (win.year != null && (sel < win.yStart || sel > win.yEnd))) {
      sel = 0;
      for (let i = 0; i < win.weeks * 7; i++) {
        const ms = today - i * DAY_MS;
        if (win.year != null && (ms < win.yStart || ms > win.yEnd)) continue;
        if (days[dayKey(ms)] && days[dayKey(ms)][0] > 0) { sel = ms; break; }
      }
      if (!sel) sel = (win.year != null ? win.yEnd : today);
    }
    const paintSel = (ms) => {
      $$('.cfm-heat-c[aria-current]', host).forEach((n) => n.removeAttribute('aria-current'));
      const c = host.querySelector('.cfm-heat-c[data-ms="' + ms + '"]');
      if (c) c.setAttribute('aria-current', 'true');
      const rec = days[dayKey(ms)];
      if (detailEl) {
        detailEl.innerHTML = rec && rec[0]
          ? '<b>' + dateLabel(ms) + '</b> · 提交 ' + rec[0] + ' 次，通过 ' + rec[1] + ' 次'
          : '<b>' + dateLabel(ms) + '</b> · 没有提交';
      }
    };
    paintSel(sel);

    if (!host._cfmBound) {
      host._cfmBound = true;
      host.addEventListener('click', (e) => {
        const c = e.target.closest('.cfm-heat-c');
        if (!c || !c.dataset.ms) return;
        host._cfmPaint(+c.dataset.ms);
      });
    }
    host._cfmPaint = paintSel;
  }

  /* ---- 8.4g Rating-Based Heatmap：格子 = 当天过的最难题的难度色 ----------- */

  function problemHref(p) {
    const cid = p[1] || 0;
    const idx = encodeURIComponent(p[2] || '');
    // Gym 的 contestId 都是六位数，路由是 /gym/<id>/problem/<index>
    return (cid >= 100000 ? '/gym/' : '/contest/') + cid + '/problem/' + idx;
  }

  function ratingHeatRender(card, agg, win) {
    const host = card.querySelector('.cfm-heat');
    const statsEl = card.querySelector('.cfm-heat-stats');
    if (!host) return;

    const solved = (agg && agg.solved) || {};
    const today = dayStart(Date.now());
    const sz = heatCellSize(host, win.weeks);

    let cells = '';
    let cnt = 0;
    let activeDays = 0;
    let sum = 0;
    let rated = 0;
    let hardest = null;

    for (let w = 0; w < win.weeks; w++) {
      for (let d = 0; d < 7; d++) {
        const ms = win.start + (w * 7 + d) * DAY_MS;
        if (win.year != null && (ms < win.yStart || ms > win.yEnd)) {
          cells += '<i class="cfm-heat-c out"></i>';
          continue;
        }
        if (ms > today) { cells += '<i class="cfm-heat-c out"></i>'; continue; }

        const list = solved[dayKey(ms)];
        if (!list || !list.length) {
          cells += '<i class="cfm-heat-c" data-ms="' + ms + '" aria-label="' + dateLabel(ms) + ' · 没有过题"></i>';
          continue;
        }
        // 数组已按难度降序，第一项就是当天最难
        const top = list[0];
        const rk = top[0] == null ? 'rk-gray' : rankClassOf(top[0]).replace('user-', 'rk-');
        cnt += list.length;
        activeDays += 1;
        list.forEach((p) => { if (p[0] != null) { sum += p[0]; rated += 1; if (hardest == null || p[0] > hardest) hardest = p[0]; } });
        cells += '<i class="cfm-heat-c ' + rk + '" data-ms="' + ms + '" data-n="' + list.length +
          '" aria-label="' + dateLabel(ms) + ' · ' + list.length + ' 题"></i>';
      }
    }

    host.style.setProperty('--cell', sz.cell + 'px');
    host.style.setProperty('--gap', sz.gap + 'px');
    host.innerHTML = heatShellHTML(cells, heatMonthsHTML(win, sz.cell, sz.gap, sz.labelW)) +
      '<div class="cfm-hrt-tip" aria-hidden="true"></div>';

    if (statsEl) {
      const span = win.year != null ? win.year + ' 年' : (win.weeks >= 53 ? '近一年' : '近半年');
      statsEl.innerHTML =
        '<span><b>' + fmtNum(cnt) + '</b> 题通过</span>' +
        '<span><b>' + fmtNum(activeDays) + '</b> 个上分日</span>' +
        '<span>平均难度 <b>' + (rated ? Math.round(sum / rated) : '—') + '</b></span>' +
        '<span>最难 <b>' + (hardest == null ? '—' : hardest) + '</b></span>';
      statsEl.setAttribute('title', span + ' · 每天通过的最难题（颜色 = 该题难度）');
    }

    const tip = host.querySelector('.cfm-hrt-tip');
    const showTip = (ms, cell) => {
      const list = solved[dayKey(ms)] || [];
      let html = '<div class="d">' + dateLabel(ms) + ' · ' + list.length + ' 题</div>';
      if (!list.length) {
        html += '<div class="more">这天没有通过的题目</div>';
      } else {
        html += '<ul>' + list.slice(0, 6).map((p) => {
          const rk = p[0] == null ? 'rk-gray' : rankClassOf(p[0]).replace('user-', 'rk-');
          return '<li><i class="' + rk + '"></i>' +
            '<a href="' + problemHref(p) + '">' + esc(p[3] || (p[2] + '.')) + '</a>' +
            '<b>' + (p[0] == null ? '—' : p[0]) + '</b></li>';
        }).join('') + '</ul>';
        if (list.length > 6) html += '<div class="more">还有 ' + (list.length - 6) + ' 题</div>';
      }
      tip.innerHTML = html;
      tip.classList.add('on');

      const hr = host.getBoundingClientRect();
      const cr = cell.getBoundingClientRect();
      const tw = tip.offsetWidth || 150;
      const th = tip.offsetHeight || 60;
      let left = cr.left - hr.left + cr.width / 2 - tw / 2;
      left = Math.max(2, Math.min(host.clientWidth - tw - 2, left));
      let top = cr.top - hr.top - th - 6;
      if (top < 0) top = Math.min(host.clientHeight - th - 2, cr.bottom - hr.top + 6);
      tip.style.left = left + 'px';
      tip.style.top = Math.max(0, top) + 'px';
    };
    const hideTip = () => tip.classList.remove('on');

    if (!host._cfmBound) {
      host._cfmBound = true;
      host.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const c = e.target.closest('.cfm-heat-c');
        if (!c || !c.dataset.ms) return;
        host._cfmShowTip(+c.dataset.ms, c);
      });
      host.addEventListener('pointerdown', (e) => {
        const c = e.target.closest('.cfm-heat-c');
        if (!c || !c.dataset.ms) return;
        host._cfmShowTip(+c.dataset.ms, c);
      });
      host.addEventListener('pointerleave', () => {
        const t = host.querySelector('.cfm-hrt-tip');
        if (t) t.classList.remove('on');
      });
      host.addEventListener('click', (e) => {
        // 弹层里的链接要能点，别被下面的格子抢走
        if (e.target.closest('a')) return;
      });
    }
    host._cfmShowTip = showTip;
    hideTip();
  }

  /* ---- 8.4h 数据装载 + 接线 --------------------------------------------- */

  function loadRatingData(handle) {
    const key = 'prt:' + handle.toLowerCase();
    const c = cacheGet(key, 6 * 3600 * 1000);
    if (c) return Promise.resolve(c);
    return gmRequest({
      url: 'https://codeforces.com/api/user.rating?handle=' + encodeURIComponent(handle),
      timeout: 20000
    }).then((r) => {
      const j = JSON.parse(r.text);
      if (!j || j.status !== 'OK' || !Array.isArray(j.result)) throw new Error('rating');
      const v = j.result
        .filter((x) => x && x.ratingUpdateTimeSeconds && typeof x.newRating === 'number')
        .map((x) => ({
          t: x.ratingUpdateTimeSeconds * 1000,
          r: x.newRating,
          o: x.oldRating,
          rank: x.rank,
          id: x.contestId,
          name: x.contestName || ''
        }));
      cacheSet(key, v);
      return v;
    });
  }

  function loadSubsAgg(handle) {
    const key = 'psb2:' + handle.toLowerCase();
    const c = cacheGet(key, 12 * 3600 * 1000);
    if (c) return Promise.resolve(c);
    return gmRequest({
      url: 'https://codeforces.com/api/user.status?handle=' + encodeURIComponent(handle) + '&from=1&count=10000',
      timeout: 30000
    }).then((r) => {
      const j = JSON.parse(r.text);
      if (!j || j.status !== 'OK' || !Array.isArray(j.result)) throw new Error('status');
      const days = {};
      const solved = {};
      let ac = 0;
      j.result.forEach((s) => {
        const t = (s && s.creationTimeSeconds ? s.creationTimeSeconds : 0) * 1000;
        if (!t) return;
        const k = dayKey(t);
        const rec = days[k] || (days[k] = [0, 0]);
        rec[0] += 1;
        if (s.verdict !== 'OK') return;
        rec[1] += 1;
        ac += 1;
        const p = s.problem || {};
        if (!p.index) return;
        const cid = p.contestId || 0;
        const arr = solved[k] || (solved[k] = []);
        // 同一天同一题交多次 AC 只算一次
        if (arr.some((x) => x[1] === cid && x[2] === p.index)) return;
        const rt = typeof p.rating === 'number' ? p.rating : null;
        arr.push([rt, cid, p.index, String(p.name || (p.index + '.')).slice(0, 60)]);
      });
      // 每天按难度降序：第一项就是「当天过的最难题」
      for (const k in solved) solved[k].sort((a, b) => (b[0] || 0) - (a[0] || 0));
      const v = { days, solved, total: j.result.length, ac, capped: j.result.length >= 10000 };
      cacheSet(key, v);
      return v;
    });
  }

  function initProfileCharts() {
    const handle = profilePageHandle();
    if (!handle) return;
    const shell = profShell(handle);
    if (!shell) return;

    const info = parseInfoNumbers();
    fillProfStats(shell.stats, {
      rating: info.rating,
      maxRating: info.maxRating,
      contribution: info.contribution,
      contests: null
    });

    // 数字条已经在顶部展示，info 里重复的几行就没有必要了
    // （注意 KV 拆分后文本变成 "Contest rating3408 (max. …)"，中间没有空格也没有冒号）
    $$('#pageContent .info li').forEach((li) => {
      const t = li.textContent.replace(/\s+/g, ' ').trim();
      if (/^(contest\s*rating|max\s*rating|rating|contribution)(?:[\s\d(+]|$)/i.test(t)) {
        li.setAttribute('data-cfm-dup', '1');
      }
    });

    const rateWrap = shell.rate.querySelector('[data-cfm-chart]');
    const rateMeta = shell.rate.querySelector('[data-cfm-rt-meta]');
    const rtList = shell.rate.querySelector('.cfm-rt-list');

    loadRatingData(handle).then((list) => {
      renderRatingChart(rateWrap, list);
      renderRecentContests(rtList, list);
      if (rateMeta) {
        if (!list || !list.length) { rateMeta.textContent = '暂无比赛'; }
        else {
          const last = list[list.length - 1];
          const delta = last.r - (last.o != null ? last.o : last.r);
          rateMeta.textContent = list.length + ' 场 · 最近 ' + (delta > 0 ? '+' : '') + delta;
        }
      }
      fillProfStats(shell.stats, {
        rating: list && list.length ? list[list.length - 1].r : info.rating,
        maxRating: info.maxRating,
        contribution: info.contribution,
        contests: list ? list.length : null
      });
    }).catch(() => {
      rateWrap.innerHTML = '<div class="cfm-empty">rating 数据没取到（CF API 超时或被墙），下拉刷新再试。</div>';
      if (rateMeta) rateMeta.textContent = '加载失败';
    });

    /* 两张热力图共用一份提交数据，各自记自己的年份选择 */
    const SUB_KEY = 'heat:sub';
    const RATE_KEY = 'heat:rate';
    let subSel = kv.get(SUB_KEY, 'r12') || 'r12';
    let rateSel = kv.get(RATE_KEY, 'r12') || 'r12';
    let agg = null;

    const today = dayStart(Date.now());
    const paintSub = () => {
      if (!agg) return;
      heatRender(shell.heat, agg, heatWindow(heatSelOf(subSel), today));
    };
    const paintRate = () => {
      if (!agg) return;
      ratingHeatRender(shell.rateHeat, agg, heatWindow(heatSelOf(rateSel), today));
    };
    const paintYears = () => {
      const a = shell.heat.querySelector('[data-cfm-year]');
      const b = shell.rateHeat.querySelector('[data-cfm-year]');
      if (a) a.innerHTML = heatYearOptions(agg, subSel);
      if (b) b.innerHTML = heatYearOptions(agg, rateSel);
    };

    const subSelEl = shell.heat.querySelector('[data-cfm-year]');
    if (subSelEl) subSelEl.addEventListener('change', () => {
      subSel = subSelEl.value;
      try { kv.set(SUB_KEY, subSel); } catch (e) { /* ignore */ }
      paintSub();
    });
    const rateSelEl = shell.rateHeat.querySelector('[data-cfm-year]');
    if (rateSelEl) rateSelEl.addEventListener('change', () => {
      rateSel = rateSelEl.value;
      try { kv.set(RATE_KEY, rateSel); } catch (e) { /* ignore */ }
      paintRate();
    });

    loadSubsAgg(handle).then((a) => {
      agg = a;
      paintYears();
      paintSub();
      paintRate();
      // 官方那两块图是页面后期注入的，第一次扫描之后还会回来
      [900, 2600, 6000].forEach((t) => setTimeout(() => safe(stripLegacyCharts, 'stripLegacyCharts'), t));
    }).catch(() => {
      [shell.heat, shell.rateHeat].forEach((card) => {
        const statsEl = card.querySelector('.cfm-heat-stats');
        if (statsEl) statsEl.textContent = '提交数据没取到（CF API 超时或被墙），下拉刷新再试。';
      });
    });

    // 卡片宽度会随旋转 / 分栏变化；只在宽度真的变了时才重画
    if (typeof ResizeObserver === 'function') {
      let raf = 0;
      let lastSubW = 0;
      let lastRateW = 0;
      const ro = new ResizeObserver(() => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const w = rateWrap.clientWidth || 0;
          if (w && Math.abs(w - (+rateWrap.dataset.cfmW || 0)) >= 8) {
            const list = rateWrap._cfmList;
            if (list) renderRatingChart(rateWrap, list);
          }
          if (!agg) return;
          const h1 = shell.heat.querySelector('.cfm-heat');
          const h2 = shell.rateHeat.querySelector('.cfm-heat');
          const w1 = h1 ? h1.clientWidth : 0;
          const w2 = h2 ? h2.clientWidth : 0;
          if (w1 && Math.abs(w1 - lastSubW) >= 6) { lastSubW = w1; paintSub(); }
          if (w2 && Math.abs(w2 - lastRateW) >= 6) { lastRateW = w2; paintRate(); }
        });
      });
      ro.observe(rateWrap);
      const h1 = shell.heat.querySelector('.cfm-heat');
      const h2 = shell.rateHeat.querySelector('.cfm-heat');
      if (h1) ro.observe(h1);
      if (h2) ro.observe(h2);
    }
  }

  /** 个人页头像：CF 那套是「外框 88px + 内层背景图 / img 带位移」，
   *  不管它原来怎么摆，这里统一抽成一张背景层、居中裁切，永不偏。 */
  function rebaseAvatar() {
    const box = $('.title-photo');
    if (!box || box.dataset.cfmAva) return;
    let src = '';
    const img = box.querySelector('img[src]');
    if (img) src = img.getAttribute('src') || img.src || '';
    if (!src) {
      const cands = [box].concat(Array.prototype.slice.call(box.querySelectorAll('*')));
      for (const el of cands) {
        const style = (el.getAttribute('style') || '') + ' ';
        const computed = (function () { try { return getComputedStyle(el).backgroundImage || ''; } catch (e) { return ''; } })();
        const m = (style + computed).match(/url\((['"]?)([^'")]+)\1\)/);
        if (m && m[2]) { src = m[2]; break; }
      }
    }
    if (!src) return;
    box.dataset.cfmAva = '1';
    box.innerHTML = '<div class="cfm-ava-img" style="background-image:url(&quot;' + esc(src) + '&quot;)"></div>';
  }

  function adaptProfile() {
    safe(rebaseAvatar, 'rebaseAvatar');
    $$('#pageContent .info li').forEach((li) => {
      if (li.dataset.cfmKV) return;
      const txt = li.textContent.replace(/\s+/g, ' ').trim();
      const m = txt.match(/^([^:]{2,40}):\s*(.+)$/);
      if (!m) return;
      li.dataset.cfmKV = '1';
      li.innerHTML = '<b>' + esc(m[1]) + '</b><span>' + esc(m[2]) + '</span>';
    });
    // 只有主个人页才接管图表（/profile/xxx/blog 之类仍然走普通排版）
    if (profilePageHandle()) {
      safe(stripLegacyCharts, 'stripLegacyCharts');
      safe(initProfileCharts, 'initProfileCharts');
    }
  }

  /** 8.4b 顶栏自动收起：往下滑动时藏起来，往上滑或回到顶部再出现
   *  （顶栏是 fixed 的，不收起就会一直压住正文） */
  let barHideBound = false;
  function initBarAutoHide() {
    if (barHideBound || !elBar) return;
    barHideBound = true;
    let last = window.scrollY || 0;
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        if (!elBar) return;
        const y = window.scrollY || 0;
        const dy = y - last;
        if (y > 140 && dy > 6) elBar.classList.add('is-hidden');
        else if (dy < -6 || y < 80) elBar.classList.remove('is-hidden');
        last = y;
      });
    }, { passive: true });
  }

  /** 8.5a 比赛题目进度：已通过 / 尝试过（contest.status 一次，缓存 10 分钟）
   *  提交页 CF 会给每道题标状态，题目页没有；这里按同一套语义补上：
   *  列表里给题号上色 + 标题旁挂徽标，题目页标题旁挂徽标。 */
  function contestIdOf() {
    const base = contestBase();
    if (!base) return null;
    const m = base.match(/(\d+)$/);
    return m ? m[1] : null;
  }

  function statusChip(st) {
    const el = document.createElement('span');
    el.className = 'cfm-pstat ' + (st === 'ok' ? 'cfm-pstat--ok' : 'cfm-pstat--try');
    el.textContent = st === 'ok' ? '已通过' : '尝试未通过';
    return el;
  }

  function applyContestStatus(map) {
    if (!map) return;

    // 比赛页的题目列表
    $$('table.problems tr').forEach((tr) => {
      const link = tr.querySelector('td.id a') || tr.querySelector('td:first-child a');
      if (!link) return;
      const idx = (link.textContent || '').trim().toUpperCase();
      const st = map[idx];
      if (!st) return;
      tr.dataset.cfmPstat = st;
      link.classList.add(st === 'ok' ? 'cfm-has-ok' : 'cfm-has-try');
      const titleCell = tr.cells[1];
      if (titleCell && !titleCell.querySelector('.cfm-pstat')) {
        const a = titleCell.querySelector('a');
        if (a) a.insertAdjacentElement('afterend', statusChip(st));
      }
    });

    // 单题页面：标题旁
    const header = $('.problem-statement .header');
    const title = header && header.querySelector('.title');
    if (header && title && !header.querySelector('.cfm-pstat')) {
      const m = (title.textContent || '').trim().match(/^([A-Z][0-9]?)\s*\./);
      const st = m && map[m[1]];
      // 直接挂在标题文字后面，读起来就是「A. XXX 已通过」
      if (st) title.appendChild(statusChip(st));
    }
  }

  function initContestStatus() {
    const cid = contestIdOf();
    if (!cid || !HANDLE) return;
    const key = 'cstat:' + cid + ':' + HANDLE.toLowerCase();
    let cached = null;
    try { cached = JSON.parse(kv.get(key, 'null') || 'null'); } catch (e) { cached = null; }
    if (cached && cached.map) {
      applyContestStatus(cached.map);
      if (Date.now() - cached.t < 10 * 60 * 1000) return;
    }
    gmRequest({
      url: 'https://codeforces.com/api/contest.status?contestId=' + cid +
           '&handle=' + encodeURIComponent(HANDLE) + '&from=1&count=10000',
      timeout: 20000
    }).then((r) => {
      const j = JSON.parse(r.text);
      if (!j || j.status !== 'OK' || !Array.isArray(j.result)) return;
      const map = {};
      j.result.forEach((sub) => {
        const idx = sub && sub.problem && sub.problem.index;
        if (!idx) return;
        if (sub.verdict === 'OK') map[idx] = 'ok';          // AC 优先，别再被后面的 WA 覆盖
        else if (!map[idx]) map[idx] = 'try';
      });
      kv.set(key, JSON.stringify({ t: Date.now(), map }));
      applyContestStatus(map);
    }).catch(() => { /* 未参加 / 网络失败就静默 */ });
  }

  /** 8.5b 宽屏三栏：左（常驻导航）/ 中（正文）/ 右（官方侧栏）
   *  栅格打在 #body 上，桌面媒体查询负责列宽，这里只负责把三块放到该在的位置。 */
  function layoutColumns() {
    // 提交页 / 登录页上有 Cloudflare Turnstile。搬动 #pageContent 会把里面的
    // iframe 重新加载，验证状态直接丢掉（按钮就一直转圈）。这些页面保持
    // 官方单栏布局，三栏只在普通内容页生效。
    if (isSubmitPage || isAuthPage) {
      if (elRail) elRail.style.display = 'none';
      return;
    }
    const body = $('#body');
    const pc = $('#pageContent');
    if (!body || !pc) return;
    // 其它页面如果也挂了 iframe（验证码 / 播放器），同样不要搬它的祖先
    if (pc.querySelector('iframe, .cf-turnstile, [data-sitekey]')) return;

    if (elRail && elRail.parentNode !== body) body.insertBefore(elRail, body.firstChild);
    // 比赛页的 #pageContent 被包在一层 <div style="position: relative"> 里，
    // 不搬出来它就不是栅格子项（会被塞进 236px 的导航列）
    if (pc.parentNode !== body) body.appendChild(pc);

    // CF 有时把二级菜单直接挂在 #body 下（比赛页 / 个人页），网格里会变成一个占满全宽的怪行
    Array.prototype.slice.call(body.children).forEach((n) => {
      if (n.classList && n.classList.contains('second-level-menu')) pc.insertBefore(n, pc.firstChild);
    });

    const wrap = Array.prototype.slice.call(body.children).find((n) => n.classList && n.classList.contains('cfm-sidebar-wrap'));
    if (wrap) body.appendChild(wrap);   // 保证它排在最后，栅格列顺序才对

    // 腾空的旧壳层（原先把 #pageContent + #sidebar 包在一起的那层）会白占一格
    Array.prototype.slice.call(body.children).forEach((n) => {
      if (n === pc || n === wrap || n === elRail || n.tagName === 'SCRIPT') return;
      if (!n.textContent.replace(/\s+/g, '') && !n.querySelector('img, canvas, svg, input, iframe, video')) n.remove();
    });

    const wide = !!(mqWide && mqWide.matches);
    body.classList.toggle('cfm-cols', wide);
    body.classList.toggle('cfm-norail', wide && !wrap);
    if (wide) syncAccOpen();
  }

  /** ── 提交相关的小工具（8.6 ~ 8.8b 共用） ─────────────────────────────── */

  const POST_FRAME_NAME = 'cfm-post-frame';

  /** 同源隐藏 iframe：原生 form POST 打进去，CF 的 302 只会发生在 iframe 里，
   *  顶层页面永远留在原地。这样既保留原生表单的 Cookie / Sec-Fetch 语义
   *  （Cloudflare 不会把它当成 XHR 机器人），又不会出现「提交失败就退回主页」。 */
  function ensurePostFrame() {
    let f = document.querySelector('iframe[name="' + POST_FRAME_NAME + '"]');
    if (!f) {
      f = document.createElement('iframe');
      f.name = POST_FRAME_NAME;
      f.id = 'cfmPostFrame';
      f.setAttribute('aria-hidden', 'true');
      f.setAttribute('tabindex', '-1');
      f.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
      (document.body || document.documentElement).appendChild(f);
    }
    return f;
  }

  /** 把 form 原生 POST 到隐藏 iframe，等 iframe 落定后读它的 URL / 文本。
   *  返回 { ok, url, doc, text } 或 { ok:false, timeout:true }。 */
  function submitFormInFrame(form, timeoutMs) {
    return new Promise((resolve) => {
      // 每次提交都用全新的 iframe：旧 iframe 里还留着上一次的页面，
      // 轮询会立刻读到旧 URL 而误判。busy 守卫保证同一时刻只有一个提交。
      const stale = document.querySelector('iframe[name="' + POST_FRAME_NAME + '"]');
      if (stale) stale.remove();
      const frame = ensurePostFrame();
      let done = false;
      let timer = null;
      let poll = null;
      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poll);
        frame.removeEventListener('load', onLoad);
        try { form.removeAttribute('target'); } catch (e) { /* ignore */ }
        resolve(result);
      };
      const onLoad = () => {
        let url = '', doc = null, text = '';
        try {
          url = frame.contentWindow.location.href;
          doc = frame.contentDocument;
          text = doc && doc.body ? (doc.body.innerText || '').slice(0, 5000) : '';
        } catch (e) { /* cross-origin：读不到就交给超时兜底 */ }
        if (!url || url === 'about:blank') return;
        finish({ ok: true, url, doc, text, challenge: isChallengeResponse(url, text) });
      };
      frame.addEventListener('load', onLoad);
      try {
        form.setAttribute('target', POST_FRAME_NAME);
        // 原型上的 submit：绕过可能被 <input name="submit"> 遮蔽的 form.submit
        HTMLFormElement.prototype.submit.call(form);
      } catch (e) {
        finish({ ok: false, error: String(e) });
        return;
      }
      // CF 页面子资源很多，iframe 的 load 事件可能要等到所有图片/统计脚本
      // 结束才触发（实测能拖到几十秒）。URL 一旦从 about:blank 变成目标页就
      // 已经能判断落点了，所以再挂一个 180ms 的轻量轮询，别死等 load。
      let challengeAt = 0;
      poll = setInterval(() => {
        let url = '';
        try { url = frame.contentWindow.location.href; } catch (e) { return; }
        if (!url || url === 'about:blank') return;
        // 挑战页可能只是 Cloudflare 的短暂中转：等 1.8s 看它会不会自动过。
        // 一直停在那里才当成「需要用户完成验证」，避免把自动通过的流程打断。
        if (/[?&]__cf_chl_|\/cdn-cgi\/challenge-platform\//.test(url)) {
          if (!challengeAt) challengeAt = Date.now();
          if (Date.now() - challengeAt < 1800) return;
        } else {
          challengeAt = 0;
        }
        setTimeout(() => {
          let doc = null, text = '';
          try {
            doc = frame.contentDocument;
            text = doc && doc.body ? (doc.body.innerText || '').slice(0, 5000) : '';
          } catch (e) { /* ignore */ }
          finish({ ok: true, url, doc, text, challenge: isChallengeResponse(url, text) });
        }, 120);
      }, 180);
      timer = setTimeout(() => finish({ ok: false, timeout: true }), timeoutMs || 20000);
    });
  }

  function pathOf(u) {
    try { return new URL(u, location.origin).pathname; } catch (e) { return ''; }
  }
  function isHomePageUrl(u) {
    const p = pathOf(u);
    return p === '/' || p === '/enter' || p === '/register';
  }
  /** iframe 落到了 Cloudflare 挑战页（POST 被挑战时）：顶层要提示 /
   *  刷新，而不是把它当成功再导航过去。 */
  function isChallengeResponse(url, text) {
    if (/[?&]__cf_chl_/.test(url || '')) return true;
    if (/\/cdn-cgi\/challenge-platform\//.test(url || '')) return true;
    return /正在进行安全验证|Just a moment|Verifying you are human|Enable JavaScript and cookies to continue/i.test(text || '');
  }

  function csrfFromDoc(doc) {
    if (!doc || !doc.querySelector) return '';
    const meta = doc.querySelector('meta[name="X-Csrf-Token"]');
    if (meta && meta.getAttribute('content')) return meta.getAttribute('content');
    const inp = doc.querySelector('input[name="csrf_token"]');
    if (!inp) return '';
    return inp.value || inp.getAttribute('value') || '';
  }

  /** 最新 csrf：页面 DOM / meta 优先（服务端渲染的就是当前 session 的），
   *  页面全局 Codeforces.getCsrfToken() 次之（油猴版可用，插件隔离世界拿不到），
   *  最后才重新 GET 页面从 HTML 里抓。 */
  function freshCsrfToken(pageUrl, force) {
    const domTok = csrfFromDoc(document);
    return new Promise((resolve) => {
      // 页面刚加载不久时，服务端渲染的 token 就是当前 session 的，直接用，
      // 省掉一次整页 GET；页面挂久了（手机上很常见）才重新拉一次。
      // force=true：跳过缓存，强制重新 GET（POST 被 CF 退回后用新 token 重试）。
      let pageAge = Infinity;
      try { pageAge = Date.now() - (performance.timeOrigin || 0); } catch (e) { /* ignore */ }
      if (!force && domTok && pageAge < 10 * 60 * 1000) { resolve(domTok); return; }
      if (!force) {
        try {
          if (window.Codeforces && typeof window.Codeforces.getCsrfToken === 'function') {
            const t = window.Codeforces.getCsrfToken();
            if (t && pageAge < 10 * 60 * 1000) { resolve(String(t)); return; }
          }
        } catch (e) { /* ignore */ }
      }
      let ctrl = null;
      try { ctrl = typeof AbortController === 'function' ? new AbortController() : null; } catch (e) { /* ignore */ }
      let settled = false;
      const done = (tok) => { if (settled) return; settled = true; clearTimeout(timer); resolve(tok || domTok || null); };
      const timer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch (e) { /* ignore */ } done(domTok); }, 6000);
      fetch(pageUrl || location.href, {
        credentials: 'same-origin', cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      })
        .then((r) => (r.ok ? r.text() : ''))
        .then((html) => {
          if (!html) { done(domTok); return; }
          const doc = new DOMParser().parseFromString(html, 'text/html');
          done(csrfFromDoc(doc) || domTok);
        })
        .catch(() => done(domTok));
    });
  }

  function refreshCsrfInForm(form, pageUrl, force) {
    return freshCsrfToken(pageUrl, force).then((tok) => {
      if (!tok) return;
      const hid = form.querySelector('input[name="csrf_token"]');
      if (hid) hid.value = tok;
    });
  }

  /* ── 8.6 提交页：CodeMirror → 原生 textarea；从题面带入的代码 ─────────── */

  const PENDING_SUBMIT_KEY = 'cfm:pending-submit';
  function savePendingSubmit(data) {
    try { sessionStorage.setItem(PENDING_SUBMIT_KEY, JSON.stringify(data)); } catch (e) { /* ignore */ }
  }
  function takePendingSubmit() {
    try {
      const raw = sessionStorage.getItem(PENDING_SUBMIT_KEY);
      if (!raw) return null;
      sessionStorage.removeItem(PENDING_SUBMIT_KEY);
      const o = JSON.parse(raw);
      if (!o || !o.code || Date.now() - (o.at || 0) > 30 * 60 * 1000) return null;
      return o;
    } catch (e) { return null; }
  }

  /** 页面世界（Ace 在隔离世界里看不到）。CF 的提交页用的是 Ace。 */
  function setPageEditorCode(code, force) {
    try {
      const s = document.createElement('script');
      s.textContent = '(function(){try{' +
        'var c=' + JSON.stringify(String(code)) + ';' +
        'var force=' + (force ? 'true' : 'false') + ';' +
        'var el=document.getElementById("editor")||document.querySelector(".ace_editor");' +
        'if(window.ace&&el){try{var ed=ace.edit(el);if(force||!ed.getValue||ed.getValue()==="")ed.setValue(c,-1);}catch(e){}}' +
        'var t=document.getElementById("sourceCodeTextarea");if(t&&(force||!t.value)){t.value=c;}' +
        '}catch(e){}})();';
      (document.head || document.documentElement).appendChild(s);
      s.remove();
    } catch (e) { /* CSP 拦了也不影响 textarea 直接赋值 */ }
  }

  function setSelectValue(sel, val) {
    if (!sel || !sel.options) return false;
    const v = String(val || '').toUpperCase();
    let opt = Array.prototype.find.call(sel.options, (o) => String(o.value).toUpperCase() === v);
    if (!opt) {
      opt = Array.prototype.find.call(sel.options, (o) =>
        String(o.value).toUpperCase().replace(/^0+/, '') === v ||
        (String(o.textContent || '').toUpperCase().indexOf(v + ' ') === 0));
    }
    if (!opt) return false;
    if (String(sel.value) !== String(opt.value)) {
      sel.value = opt.value;
      try { sel.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) { /* ignore */ }
    }
    return true;
  }

  function showPendingBanner(form, data) {
    if (document.getElementById('cfmPendingBanner')) return;
    const back = data.problemUrl ? '<a href="' + esc(data.problemUrl) + '">返回题目</a>' : '';
    const box = h('<div id="cfmPendingBanner" class="cfm-submit-banner" data-cfm-own="1">' +
      '<b>' + esc(data.label || (data.cid + data.index)) + '</b> 的代码已带入，题目和语言也选好了。' +
      '完成人机验证后点提交即可。' + back +
    '</div>');
    form.parentNode.insertBefore(box, form);
  }

  function fillPendingSubmit() {
    const data = takePendingSubmit();
    if (!data) return;
    let tries = 0;
    const apply = () => {
      tries++;
      const form = $('form.submit-form') || $('#pageContent form[action*="submit"]') || $('#pageContent form');
      const ta = $('#sourceCodeTextarea') || $('textarea[name="source"]');
      if (!form || !ta) return false;

      setPageEditorCode(data.code, true);
      const cm = $('.CodeMirror');
      if (cm && cm.CodeMirror) {
        try {
          if (cm.CodeMirror.getValue() !== data.code) cm.CodeMirror.setValue(data.code);
          if (cm.CodeMirror.save) cm.CodeMirror.save();
        } catch (e) { /* ignore */ }
      }
      if (ta.value !== data.code) ta.value = data.code;
      try {
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { /* ignore */ }

      const code = data.kind === 'acmsguru' ? data.index : (data.cid + data.index);
      if (data.kind === 'problemset' || data.kind === 'acmsguru') {
        const el = form.querySelector('[name="submittedProblemCode"]');
        if (el) {
          el.value = code;
          try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) { /* ignore */ }
        } else {
          setSelectValue(form.querySelector('[name="submittedProblemIndex"]'), data.index);
        }
      } else {
        const sel = form.querySelector('[name="submittedProblemIndex"]');
        if (sel) setSelectValue(sel, data.index);
        else {
          const el = form.querySelector('[name="submittedProblemCode"]');
          if (el) el.value = code;
        }
      }

      if (data.lang) {
        const sel = form.querySelector('select[name="programTypeId"]');
        if (sel) setSelectValue(sel, data.lang);
      }
      showPendingBanner(form, data);
      // Ace / CodeMirror 可能在首次 apply 之后才初始化，补几拍
      [400, 1200, 2400, 4000, 6000].forEach((ms) => setTimeout(() => {
        // 只补「还没初始化 / 还是空」的编辑器，绝不覆盖用户已经开始敲的内容
        setPageEditorCode(data.code, false);
        const box = $('.CodeMirror');
        if (box && box.CodeMirror) {
          try {
            if (!box.CodeMirror.getValue()) box.CodeMirror.setValue(data.code);
            if (box.CodeMirror.save) box.CodeMirror.save();
          } catch (e) { /* ignore */ }
        }
      }, ms));
      return true;
    };
    if (apply()) return;
    const timer = setInterval(() => {
      if (apply() || tries > 60) clearInterval(timer);
    }, 150);
  }

  /** 提交页的「人机验证没加载」提示：CF 的 Turnstile 被网络/扩展拦掉时，
   *  按钮会一直转圈。至少告诉用户卡在哪、给一个重新验证的入口，不再干等。 */
  function startSubmitWatchdog() {
    if (!isSubmitPage || window.__cfmSubmitWatch) return;
    window.__cfmSubmitWatch = 1;
    const t0 = Date.now();
    let done = false;
    const tick = () => {
      if (done) return;
      if (Date.now() - t0 < 12000) return;
      const form = $('form.submit-form') || $('#pageContent form[action*="submit"]');
      if (!form) { done = true; return; }
      const widget = document.querySelector('.cf-turnstile, [data-sitekey], iframe[src*="challenges.cloudflare.com"], iframe[src*="turnstile"]');
      if (!widget) { done = true; return; }
      const tok = document.querySelector('input[name="cf-turnstile-response"]');
      if (tok && String(tok.value || '').trim()) { done = true; return; }
      done = true;
      if (document.querySelector('.cfm-verify-tip')) return;
      const tip = h('<div class="cfm-verify-tip" data-cfm-own="1">' +
        '人机验证还没有完成。如果提交按钮一直转圈，可以先 ' +
        '<button type="button" class="cfm-btn sm" data-cfm-verify-reset>重新加载验证</button> ' +
        '，还是不行就刷新页面再试。' +
      '</div>');
      form.parentNode.insertBefore(tip, form.nextSibling);
      const btn = $('[data-cfm-verify-reset]', tip);
      if (btn) {
        btn.addEventListener('click', () => {
          try {
            const s = document.createElement('script');
            s.textContent = '(function(){try{if(window.turnstile&&turnstile.reset){turnstile.reset();return true;}}catch(e){}return false;})();';
            (document.head || document.documentElement).appendChild(s);
            s.remove();
          } catch (e) { /* ignore */ }
        });
      }
    };
    const timer = setInterval(tick, 1500);
    setTimeout(() => clearInterval(timer), 60000);
  }

  function adaptSubmitPage() {
    if (!isSubmitPage) return;
    startSubmitWatchdog();

    const ta = $('#sourceCodeTextarea') || $('textarea[name="source"]');
    const cmHost = $('.CodeMirror');
    if (ta && cmHost && !cmHost.dataset.cfmDone) {
      cmHost.dataset.cfmDone = '1';
      const inst = cmHost.CodeMirror;
      ta.style.cssText = 'width:100%;min-height:52vh;font-family:var(--mono);font-size:13px;line-height:1.6;' +
        'tab-size:4;padding:12px;background:var(--sf);color:var(--tx);border:1px solid var(--ln2);border-radius:0';
      if (inst) ta.value = inst.getValue();

      const plainMode = () => cmHost.style.display === 'none';
      const fromEditor = () => {
        if (!inst) return;
        ta.value = inst.getValue();
        try { inst.save && inst.save(); } catch (e) { /* ignore */ }
      };
      const toEditor = () => {
        if (!inst) return;
        inst.setValue(ta.value);
        try { inst.save && inst.save(); } catch (e) { /* ignore */ }
      };

      const btn = h('<button type="button" class="cfm-btn block" style="margin:10px 0">切换到纯文本编辑器</button>');
      btn.addEventListener('click', () => {
        const toPlain = cmHost.style.display !== 'none';
        if (toPlain) fromEditor(); else toEditor();
        cmHost.style.display = toPlain ? 'none' : '';
        ta.style.display = toPlain ? 'block' : 'none';
        btn.textContent = toPlain ? '切换到语法高亮编辑器' : '切换到纯文本编辑器';
        if (toPlain) ta.focus();
      });

      if (isTouch) {
        cmHost.style.display = 'none';
        ta.style.display = 'block';
        btn.textContent = '切换到语法高亮编辑器';
      } else {
        ta.style.display = 'none';
      }
      cmHost.parentNode.insertBefore(btn, cmHost.nextSibling);

      // 用户在我们显示的原生 textarea 里输入时，把内容同步回 CodeMirror；
      // 提交时按「当前可见的是哪一个」决定同步方向。绝不能像旧版那样
      // 无条件用 CodeMirror 的旧值覆盖 textarea —— 那会把用户刚写的代码清空。
      ta.addEventListener('input', () => { if (plainMode()) toEditor(); });
      ta.addEventListener('change', () => { if (plainMode()) toEditor(); });
      const form = ta.closest('form');
      if (form && inst) {
        form.addEventListener('submit', () => {
          if (plainMode()) toEditor(); else fromEditor();
          try { inst.save && inst.save(); } catch (e) { /* ignore */ }
        }, true);
      }
    }

    // 必须在编辑器适配之后再填，避免被上面的 ta.value = inst.getValue() 覆盖
    fillPendingSubmit();
  }

  /* ---- 8.6b 题面末尾的内联提交面板 -------------------------------------- */

  /** 当前题目的提交入口（比赛 / gym / 小组比赛 / 题库 / acmsguru 各有一套路由） */
  function problemSubmitTarget() {
    let m = PATH.match(/^\/(group\/[^/]+)\/contest\/(\d+)\/problem\/([^/?#]+)/);
    if (m) return { url: '/' + m[1] + '/contest/' + m[2] + '/submit', cid: m[2], index: dec(m[3]), kind: 'contest' };
    m = PATH.match(/^\/(contest|gym)\/(\d+)\/problem\/([^/?#]+)/);
    if (m) return { url: '/' + m[1] + '/' + m[2] + '/submit', cid: m[2], index: dec(m[3]), kind: m[1] };
    m = PATH.match(/^\/problemsets\/acmsguru\/problem\/(\d+)\/([^/?#]+)/);
    if (m) return { url: '/problemsets/acmsguru/submit', cid: m[1], index: dec(m[2]), kind: 'acmsguru' };
    m = PATH.match(/^\/problemset\/problem\/(\d+)\/([^/?#]+)/);
    if (m) return { url: '/problemset/submit', cid: m[1], index: dec(m[2]), kind: 'problemset' };
    return null;
  }
  function dec(s) {
    let v = String(s || '');
    try { v = decodeURIComponent(v); } catch (e) { /* ignore */ }
    return v.toUpperCase();
  }

  /** 不猜字段：抓一次官方 Submit 页，把它的字段原样搬过来。
   *  关键：/problemset/submit 用的是 <input name="submittedProblemCode">（1520A），
   *  而不是 <select name="submittedProblemIndex">。老版本只统计 hidden 字段，
   *  于是把题库题当成比赛题发 submittedProblemIndex=A，CF 直接踢回主页。 */
  function parseSubmitForm(html, targetUrl) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const forms = Array.prototype.slice.call(doc.querySelectorAll('form'));
    const form = forms.filter((f) => f.querySelector('[name="source"], [name="programTypeId"], #sourceCodeTextarea'))[0] ||
      forms.filter((f) => /(^|\s)submit-form(\s|$)/.test(f.className || ''))[0];
    if (!form) return null;

    const fields = [];
    Array.prototype.forEach.call(form.querySelectorAll('input[name]'), (inp) => {
      const type = (inp.getAttribute('type') || 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'file' || type === 'image' || type === 'reset') return;
      const n = inp.getAttribute('name');
      if (!n || n === 'source' || n === 'programTypeId' ||
          n === 'submittedProblemIndex' || n === 'submittedProblemCode' ||
          n === 'cf-turnstile-response') return;
      fields.push([n, inp.getAttribute('value') || inp.value || '']);
    });

    const sel = form.querySelector('select[name="programTypeId"]');
    const langs = sel ? Array.prototype.map.call(sel.options, (o) =>
      [o.value, (o.textContent || '').replace(/\s+/g, ' ').trim()]) : [];
    const hasProblemCode = !!form.querySelector('[name="submittedProblemCode"]');
    const hasProblemIndex = !!form.querySelector('[name="submittedProblemIndex"]');
    const hasTurnstile = !!(form.querySelector('.cf-turnstile, [data-sitekey], input[name="cf-turnstile-response"]') ||
      doc.querySelector('.cf-turnstile, [data-sitekey]'));

    let action = form.getAttribute('action') || '';
    try { action = new URL(action || '', new URL(targetUrl || location.href, location.origin).href).href; } catch (e) { action = ''; }

    return {
      action: action,
      enctype: form.getAttribute('enctype') || '',
      fields: fields,
      langs: langs,
      hasProblemCode: hasProblemCode,
      hasProblemIndex: hasProblemIndex,
      hasTurnstile: hasTurnstile
    };
  }

  function initInlineSubmit() {
    if (!isProblemPage || isSubmitPage) return;
    if ($('#cfmSubmitPanel')) return;
    const pc = $('#pageContent');
    const target = problemSubmitTarget();
    if (!pc || !target) return;

    const titleEl = $('.problem-statement .header .title');
    const label = titleEl ? titleEl.textContent.replace(/\s+/g, ' ').trim() : (target.cid + target.index);

    const card = h(
      '<section class="cfm-prof-card cfm-submit-card" id="cfmSubmitPanel" data-cfm-own="1">' +
        '<div class="hd"><h3>提交代码</h3><span class="meta">' + esc(label) + '</span></div>' +
        '<div class="bd">' +
          '<form method="post" enctype="multipart/form-data" action="' + esc(target.url) + '">' +
            '<div class="cfm-submit-row">' +
              '<span class="k">语言</span>' +
              '<select class="cfm-lang" name="programTypeId" aria-label="选择语言">' +
                '<option value="">正在读取语言列表…</option>' +
              '</select>' +
            '</div>' +
            '<textarea class="cfm-code" name="source" spellcheck="false" autocomplete="off" ' +
              'autocapitalize="off" autocorrect="off" ' +
              'placeholder="把代码粘贴到这里，然后点提交（Ctrl / ⌘ + Enter 也可以）"></textarea>' +
            '<div class="cfm-submit-foot">' +
              '<span class="hint">提交后跳到本场的提交记录页</span>' +
              '<button class="cfm-btn primary" type="submit">提交</button>' +
            '</div>' +
          '</form>' +
          '<div class="cfm-submit-msg" data-cfm-msg></div>' +
        '</div>' +
      '</section>'
    );
    pc.appendChild(card);

    const form = $('form', card);
    const langSel = $('.cfm-lang', card);
    const ta = $('.cfm-code', card);
    const msg = $('[data-cfm-msg]', card);
    const btn = $('button[type="submit"]', card);

    const say = (html, bad) => {
      msg.className = 'cfm-submit-msg' + (bad ? ' bad' : '');
      msg.innerHTML = html;
    };
    if (!HANDLE) {
      say('还没登录：请先 <a href="/enter">登录 Codeforces</a> 再提交。', true);
    }

    let meta = null;
    let metaAt = 0;
    let preparing = null;

    const officialLink = (text) =>
      '<a href="' + esc(target.url) + '" data-cfm-official="1">' + esc(text || '去官方提交页') + '</a>';

    const saveForOfficial = () => savePendingSubmit({
      v: 1, at: Date.now(), code: String(ta.value || ''), lang: String(langSel.value || ''),
      cid: target.cid, index: target.index, kind: target.kind, label: label,
      problemUrl: location.href
    });

    const goOfficial = (why) => {
      saveForOfficial();
      say(esc(why || '正在打开官方提交页…') + ' 代码和题目已经带入，完成人机验证后点提交即可。', false);
      try { btn.disabled = true; btn.textContent = '打开提交页…'; } catch (e) { /* ignore */ }
      location.href = target.url;
    };

    const applyMeta = (m) => {
      if (m.langs.length) {
        langSel.innerHTML = m.langs.map(([v, t]) =>
          '<option value="' + esc(v) + '">' + esc(t) + '</option>').join('');
        const last = kv.get('sub:lang', '');
        if (last && m.langs.some(([v]) => String(v) === String(last))) langSel.value = String(last);
      } else {
        langSel.innerHTML = '<option value="">默认语言</option>';
      }

      // hidden 字段全部换成刚抓到的那一份（csrf_token / action / _tta / tabSize …）
      $$('input[type="hidden"]', form).forEach((n) => n.remove());
      const has = {};
      m.fields.forEach(([n, v]) => {
        has[n] = 1;
        const inp = document.createElement('input');
        inp.type = 'hidden';
        inp.name = n;
        inp.value = v;
        form.appendChild(inp);
      });

      // 题号字段按路由决定，不能按「有没有 hidden」猜：
      //   problemset / acmsguru → submittedProblemCode（1900A / 100）
      //   contest / gym / group → submittedProblemIndex（A）
      const p = document.createElement('input');
      p.type = 'hidden';
      p.dataset.cfmProblem = '1';
      if (target.kind === 'problemset') {
        p.name = 'submittedProblemCode';
        p.value = target.cid + target.index;
      } else if (target.kind === 'acmsguru') {
        p.name = 'submittedProblemCode';
        p.value = target.index;
      } else if (m.hasProblemIndex || !m.hasProblemCode) {
        p.name = 'submittedProblemIndex';
        p.value = target.index;
      } else {
        p.name = 'submittedProblemCode';
        p.value = target.cid + target.index;
      }
      form.appendChild(p);
      if (!has.action) {
        const act = document.createElement('input');
        act.type = 'hidden';
        act.name = 'action';
        act.value = 'submitSolutionFormSubmitted';
        form.appendChild(act);
      }
      if (!has.tabSize) {
        const ts = document.createElement('input');
        ts.type = 'hidden';
        ts.name = 'tabSize';
        ts.value = '4';
        form.appendChild(ts);
      }

      // action 保留官方表单里的 ?csrf_token=…（Codeforces Better 同款取法），
      // 但只接受与当前目标同路径的地址，避免投错场。没有 query 时退回 target.url。
      let act = new URL(target.url, location.origin).href;
      try {
        const base = new URL(target.url, location.origin).href;
        const u = new URL(m.action || '', base);
        const t = new URL(target.url, location.origin);
        if (u.origin === location.origin && u.pathname === t.pathname) act = u.href;
      } catch (e) { /* ignore */ }
      form.setAttribute('action', act);
      if (m.enctype) form.setAttribute('enctype', m.enctype);
    };

    const loadMeta = (force) => {
      if (!force && meta && Date.now() - metaAt < 3 * 60 * 1000) return Promise.resolve(meta);
      if (preparing) return preparing;
      // 注意：这里不要把提交按钮禁掉。抓表单可能慢（尤其手机），按钮一灰
      // 用户就以为坏了；真正的「提交中」状态由 send() 负责。
      const loadErr = (msg) => Object.assign(new Error(msg), { cfmLoad: true });
      preparing = fetch(target.url, { credentials: 'same-origin', cache: 'no-store' })
        .then((r) => {
          if (!r.ok) throw loadErr('HTTP ' + r.status);
          if (isHomePageUrl(r.url)) throw loadErr('redirect-home');
          return r.text();
        })
        .then((html) => {
          const m = parseSubmitForm(html, target.url);
          if (!m) throw loadErr('no-form');
          meta = m;
          metaAt = Date.now();
          applyMeta(m);
          return m;
        })
        .catch((e) => {
          meta = null;
          metaAt = 0;
          throw e;
        })
        .finally(() => { preparing = null; });
      return preparing;
    };

    let busy = false;
    const invalidateMeta = () => { meta = null; metaAt = 0; };
    const restoreBtn = () => { busy = false; btn.disabled = false; btn.textContent = '提交'; };

    const send = () => {
      if (busy) return;
      const code = String(ta.value || '');
      if (!code.trim()) {
        say('代码是空的，先粘贴一段。', true);
        ta.focus();
        return;
      }
      busy = true;
      btn.disabled = true;
      btn.textContent = '提交中…';
      say('正在提交…');
      const needFresh = !meta || Date.now() - metaAt > 3 * 60 * 1000;
      loadMeta(needFresh)
        .then((m) => {
          if (m.hasTurnstile) {
            goOfficial('这个提交页启用了人机验证，');
            return null;
          }
          try { kv.set('sub:lang', String(langSel.value)); } catch (e) { /* ignore */ }
          return submitFormInFrame(form, 25000);
        })
        .then((res) => {
          if (!res) return; // goOfficial 已经导航
          if (!res.ok || !res.url) {
            invalidateMeta();
            saveForOfficial();
            say('没有收到 CF 的响应。可以重试，或' + officialLink('去官方提交页（代码已保留）') + '。', true);
            restoreBtn();
            return;
          }
          if (res.challenge) {
            invalidateMeta();
            goOfficial('这个提交需要先完成人机验证，');
            return;
          }
          if (isHomePageUrl(res.url)) {
            invalidateMeta();
            saveForOfficial();
            say('提交没有送达：可能是人机验证没通过或登录会话过期。' +
              officialLink('去官方提交页（代码已保留）') + '。', true);
            restoreBtn();
            return;
          }
          if (pathOf(res.url) === pathOf(target.url)) {
            invalidateMeta();
            const err = (res.text.match(/error[^<\n]{0,160}/i) || [])[0] || '';
            saveForOfficial();
            say('CF 没有接受这次提交' + (err ? '：' + esc(err) : '') + '。' +
              officialLink('去官方提交页（代码已保留）') + '。', true);
            restoreBtn();
            return;
          }
          say('已提交，正在打开提交记录…');
          location.href = res.url;
        })
        .catch((e) => {
          if (e && e.cfmLoad) {
            // 连官方提交页都抓不到（未登录 / 会话过期 / 被墙）：不要导航，
            // 否则 target.url 又会 302 回主页，看起来就像「点提交跳主页」。
            say('没取到官方提交表单（未登录、网络被墙或页面改版）。' +
              '<a href="/enter">去登录</a> · ' + officialLink('手动打开提交页') + '。', true);
            restoreBtn();
            return;
          }
          // 绝不 form.submit() 跟着 CF 的 302 回主页；统一退到官方提交页，
          // 在那里完成人机验证后提交（代码 / 题目 / 语言已经带入）。
          goOfficial('提交没有直接送达，');
        });
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      send();
    });

    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (form.requestSubmit) form.requestSubmit();
        else form.submit();
      }
    });

    msg.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[data-cfm-official]');
      if (!a) return;
      e.preventDefault();
      goOfficial('正在打开官方提交页…');
    });

    // 别在打开题面时就多打一次请求：滚到附近 / 聚焦到面板时再去拿表单
    const kick = () => {
      if (meta || preparing) return;
      loadMeta(false).catch(() => { /* 用户还没点提交，静默 */ });
    };
    if (typeof IntersectionObserver === 'function') {
      const io = new IntersectionObserver((ents) => {
        if (ents.some((en) => en.isIntersecting)) { io.disconnect(); kick(); }
      }, { rootMargin: '600px 0px' });
      io.observe(card);
    }
    card.addEventListener('focusin', kick);
    langSel.addEventListener('pointerdown', kick);
  }

  /** 8.7 表单页包一层卡片
   *  提交页 / 登录页的官方表单里有 Cloudflare Turnstile。把 <form> 搬到新
   *  的卡片 <div> 里会连带重载验证 iframe，验证状态直接丢，提交按钮就会
   *  一直转圈。所以这两类页面只在原表单上加类，不搬 DOM。 */
  function wrapForms() {
    if (!isAuthPage && !isSubmitPage) return;
    document.body.classList.add('cfm-form-page');
    $$('#pageContent form').forEach((f) => {
      if (f.closest('.cfm-card') || f.classList.contains('cfm-card')) return;
      if (f.querySelector('input[name="csrf_token"]') && f.children.length < 2) return;
      const risky = isSubmitPage || !!f.querySelector('iframe, .cf-turnstile, [data-sitekey]');
      if (risky) {
        f.classList.add('cfm-card');
      } else {
        const card = document.createElement('div');
        card.className = 'cfm-card';
        f.parentNode.insertBefore(card, f);
        card.appendChild(f);
      }
      $$('input[type="submit"], button', f).forEach((b) => {
        b.classList.add('cfm-btn', 'primary');
      });
    });
  }

  /** 8.8 比赛标题区 → 页面头卡片 */
  function styleContestHeader() {
    $$('#pageContent .contest-name').forEach((el) => {
      if (el.dataset.cfmHdr) return;
      el.dataset.cfmHdr = '1';
      const parent = el.parentElement;
      if (!parent || parent.id === 'pageContent' || parent.classList.contains('cfm-card')) return;
      if (parent.children.length > 5) return;
      if ((parent.textContent || '').trim().length > 260) return;
      parent.classList.add('cfm-card');
      parent.style.cssText += ';width:auto;margin:0 0 12px;padding:12px 14px;text-align:left;';
      // 注意：这里**不再**搬动 .toggle-show-unofficial 的容器。
      // 那个容器里是一个 POST 表单，搬出原位会让 CF 的 change 绑定和表单序列化踩空
      // （见 fixShowUnofficial）。浮层样式由 fixShowUnofficial 就地压平即可。
    });
  }

  /** 8.8b 榜单的「show unofficial」开关：别让它跳回主页，也别「假刷新」
   *  CF 的绑定是 $(".toggle-show-unofficial input[name=showUnofficial]").change(...)
   *  然后 .submit()。我们截住 change / submit，改用自己的流程：
   *    · 用**顶层原生 form POST**（和 CF 自己点一样）——实测隐藏 iframe 的
   *      Sec-Fetch-Dest=iframe 会让 CF 忽略「取消勾选」，只有顶层 document
   *      语义两个方向都生效；
   *    · POST 前把目标状态写进 sessionStorage；刷新后读真实勾选状态对账：
   *      没生效就自动再提交一次（新页面 + 新 token，最多 2 次）；
   *    · 第一次 POST 被 CF 302 回主页时，带着标记回到榜单再对账，
   *      不会把用户留在主页；
   *    · 两次都不行才停下就地提示，不再无限刷新。 */
  function fixShowUnofficial() {
    const UNO_KEY = 'cfm:uno-pending';
    const readUno = () => {
      try {
        const raw = sessionStorage.getItem(UNO_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    };
    const writeUno = (want, tries, from, recovered, failed) => {
      try {
        sessionStorage.setItem(UNO_KEY, JSON.stringify({
          want: !!want, tries: tries, from: from || location.href,
          recovered: !!recovered, failed: !!failed, at: Date.now()
        }));
      } catch (e) { /* ignore */ }
    };
    const clearUno = () => {
      try { sessionStorage.removeItem(UNO_KEY); } catch (e) { /* ignore */ }
    };

    // 原生顶层 POST 失败时 CF 会 302 回主页。用户看到主页不是终点：
    // 带着标记回榜单（只回一次，避免会话失效时来回弹），刷新后由表单对账重试。
    const pendingGlobal = readUno();
    if (pendingGlobal) {
      if (!pendingGlobal.at || Date.now() - pendingGlobal.at > 60 * 1000) {
        clearUno();
      } else if (isHomePageUrl(location.href)) {
        if (pendingGlobal.from) {
          // 第一次被踢回主页：回榜单对账并重试；
          // 重试后又被踢：标记 failed 再回榜单，在榜单上就地提示，不把用户留在主页。
          const tries = pendingGlobal.tries || 1;
          writeUno(pendingGlobal.want, tries, pendingGlobal.from, true, tries >= 2);
          location.replace(pendingGlobal.from);
          return;
        }
        clearUno();
        try { toast('show unofficial 没有生效：登录会话可能过期了。'); } catch (e) { /* ignore */ }
        return;
      }
    }

    $$('form.toggle-show-unofficial').forEach((form) => {
      if (form.dataset.cfmUno) return;
      form.dataset.cfmUno = '1';
      form.setAttribute('action', location.origin + location.pathname + location.search);
      form.setAttribute('method', 'post');

      const holder = form.parentElement;
      if (holder) {
        holder.style.setProperty('float', 'none', 'important');
        holder.style.setProperty('position', 'static', 'important');
        holder.style.setProperty('display', 'block', 'important');
        holder.style.setProperty('clear', 'both', 'important');
        holder.style.setProperty('margin', '0 0 10px', 'important');
        holder.style.setProperty('font-size', '13px', 'important');
        holder.style.setProperty('color', 'var(--tx2)', 'important');
      }
      const box = form.querySelector('input[name="showUnofficial"]');
      const label = form.querySelector('label[for="showUnofficial"]');
      if (box) {
        box.style.setProperty('position', 'static', 'important');
        box.style.setProperty('width', '16px', 'important');
        box.style.setProperty('height', '16px', 'important');
        box.style.setProperty('vertical-align', 'middle', 'important');
        box.style.setProperty('cursor', 'pointer', 'important');
      }
      if (label) {
        label.style.setProperty('position', 'static', 'important');
        label.style.setProperty('bottom', 'auto', 'important');
        label.style.setProperty('vertical-align', 'middle', 'important');
        label.style.setProperty('cursor', 'pointer', 'important');
      }

      const say = (text, bad) => {
        let tip = holder && holder.querySelector('.cfm-uno-tip');
        if (!tip) {
          tip = document.createElement('div');
          tip.className = 'cfm-uno-tip';
          (holder || form.parentNode).appendChild(tip);
        }
        tip.textContent = text;
        tip.style.color = bad ? 'var(--bad)' : 'var(--tx3)';
      };

      let busy = false;

      /** show unofficial 用**顶层原生提交**，和 CF 自己 change → .submit() 一样：
       *  Sec-Fetch-Dest 是 document，禁用方向的 POST 也能被服务端接受
       *  （隐藏 iframe 的 iframe 语义会让 CF 忽略「取消勾选」）。
       *  POST 之前把目标状态写进 sessionStorage；刷新后由下面这段对账：
       *    · 已生效 → 清标记；
       *    · 没生效 → 从这张全新页面再提交一次（最多 2 次）；
       *    · 仍然没生效 → 停下提示，不再无限刷新。 */
      const postAndGo = (tries) => {
        const want = box ? !!box.checked : true;
        writeUno(want, tries, location.href, false, false);
        busy = true;
        say('正在切换…', false);
        form.removeAttribute('target');
        form.setAttribute('action', location.origin + location.pathname + location.search);
        try {
          // 原型上的 submit：不触发 submit 事件，避免被本函数的拦截器再拦一次
          HTMLFormElement.prototype.submit.call(form);
        } catch (e) {
          busy = false;
          say('提交失败，请刷新页面后重试。', true);
        }
      };

      const toggle = () => {
        if (busy) {
          if (box) box.checked = !box.checked;
          return;
        }
        postAndGo(1);
      };

      // 刷新后对账：上一次到底生效没有？
      const pending = readUno();
      if (pending && pending.failed) {
        clearUno();
        say('开关没有生效：登录会话可能过期了，刷新页面或重新登录后再试。', true);
      } else if (pending && box && typeof pending.want === 'boolean') {
        if (!!box.checked === !!pending.want) {
          clearUno();
        } else if ((pending.tries || 0) >= 2) {
          clearUno();
          say('开关没有生效：可能是会话过期或页面太旧，请刷新页面后再试。', true);
        } else {
          // 从这张全新页面自动重试一次
          box.checked = !!pending.want;
          const next = (pending.tries || 1) + 1;
          setTimeout(() => postAndGo(next), 0);
        }
      } else if (pending) {
        clearUno();
      }

      // 两条路都接住：
      //  · CF 的 change → jQuery .submit() 会触发 submit 事件（测试 / 键盘也走这条）；
      //  · 某些皮肤直接改 checkbox 再原生提交，change 先到。
      // 用 400ms 去重，避免一次点击触发两次 toggle（第二次会把勾选状态又翻回去）。
      let lastKick = 0;
      const kick = () => {
        const now = Date.now();
        if (now - lastKick < 400) return;
        lastKick = now;
        toggle();
      };
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        kick();
      }, true);
      form.addEventListener('change', (e) => {
        if (!e.target || e.target.name !== 'showUnofficial') return;
        e.stopImmediatePropagation();
        kick();
      }, true);
    });
  }

  /** 8.9 题面元信息压缩成中文：时限 1s / 内存 256MB */
  const META_ZH = {
    'time limit per test': '时限',
    'memory limit per test': '内存',
    'input': '输入',
    'output': '输出',
    'interaction': '交互'
  };

  function compactProblemMeta() {
    const head = $('.problem-statement .header');
    if (!head) return;

    $$('.property-title', head).forEach((pt) => {
      if (pt.dataset.cfmMeta) return;
      const k = pt.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
      const zh = META_ZH[k];
      if (!zh) return;
      pt.dataset.cfmMeta = '1';
      pt.textContent = zh;
    });

    $$('.time-limit, .memory-limit', head).forEach((box) => {
      if (box.dataset.cfmVal) return;
      box.dataset.cfmVal = '1';
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, null);
      let n, last = null;
      while ((n = walker.nextNode())) { if (n.nodeValue.trim()) last = n; }
      if (!last) return;
      last.nodeValue = last.nodeValue
        .replace(/milliseconds?/gi, 'ms')
        .replace(/seconds?/gi, 's')
        .replace(/megabytes?/gi, 'MB')
        .replace(/kilobytes?/gi, 'KB')
        .replace(/gigabytes?/gi, 'GB')
        .replace(/\s+(ms|s|MB|KB|GB)\b/g, '$1');
    });
  }
