/*
 * X Media Tab Restore v1.4.0 — runs in the page (MAIN world) at document_start.
 * Reads X's own GraphQL traffic + bundle (no reliance on X's CSS), pulls media +
 * livestreams, and renders its own gallery at /<user>/media.
 * Diagnostics: localStorage.xmrDebug='1' (logging) and __xmrDiag() in the console.
 */
(() => {
  'use strict';
  if (window.__xmrLoaded) return;
  window.__xmrLoaded = true;

  const CFG = {
    takeOverPhotosVideosTabs: false,
    addMediaTab: true,
    scanPostsForLivestreams: true,
    blurSensitive: false,
    requestDelayMs: 1800,
  };
  let DEBUG = false;
  try { DEBUG = localStorage.getItem('xmrDebug') === '1'; } catch (_) {}
  const VERSION = '1.4.0';
  const LOGBUF = [];
  const T0 = Date.now();
  function rec(level, args) {
    try {
      const parts = args.map((a) => {
        if (a instanceof Error) return `${a.name}: ${a.message}${a.code ? ' [' + a.code + ']' : ''}\n${String(a.stack || '').split('\n').slice(0, 4).join('\n')}`;
        if (typeof a === 'object') { try { return JSON.stringify(a).slice(0, 1500); } catch (_) { return String(a); } }
        return String(a);
      });
      LOGBUF.push({ t: ((Date.now() - T0) / 1000).toFixed(2), level, path: location.pathname, msg: parts.join(' ').slice(0, 4000) });
      if (LOGBUF.length > 800) LOGBUF.shift();
    } catch (_) {}
  }
  const log = (...a) => { rec('info', a); if (DEBUG) console.log('[X Media Restore]', ...a); };
  const warn = (...a) => { rec('error', a); if (DEBUG) console.warn('[X Media Restore]', ...a); };
  const isOurs = (s) => /inject\.js|xmr|X Media Restore/i.test(String(s || ''));
  window.addEventListener('error', (e) => { if (isOurs(e.filename) || isOurs(e.error && e.error.stack)) warn('uncaught', e.message, e.filename + ':' + e.lineno + ':' + e.colno, e.error || ''); }, true);
  window.addEventListener('unhandledrejection', (e) => { const r = e.reason; if (isOurs(r && r.stack)) warn('unhandled rejection', r); });

  const PUBLIC_BEARER = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const GQL_RE = /\/graphql\/([A-Za-z0-9_-]{6,})\/([A-Za-z0-9_]+)/;
  const ORIG_FETCH = window.fetch.bind(window);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const S = {
    auth: null, lang: null, authType: null,
    templates: {}, ops: {},
    users: new Map(), usersById: new Map(), posts: new Map(),
    nativeHiddenFor: null,
    base: null,
    diag: { api: [], scripts: [], ingested: 0 },
    samples: {},
  };
  setTimeout(() => {}, 0);
  // Template for an op: its own captured one, or a sibling profile timeline's (same request shape).
const SN_KEYS = ['screenName', 'screen_name', 'userScreenName'];
  const hasUserVar = (v) => !!(v && (userIdIn(v) || SN_KEYS.some((k) => typeof v[k] === 'string')));
  function tplFor(op) {
    const own = S.templates[op];
    if (own && own.variables) return own;
    if (!/^(User|Profile)\w*Timeline$/.test(op)) return own || null;
    const sibs = Object.keys(S.templates).filter((n) => n !== op && /^(User|Profile)\w*Timeline$/.test(n) && hasUserVar(S.templates[n].variables));
    sibs.sort((a, b) => (/Photo/.test(a) ? -1 : /Photo/.test(b) ? 1 : 0) || (S.templates[b].at || 0) - (S.templates[a].at || 0));
    if (!sibs.length) return own || null;
    const sib = S.templates[sibs[0]];
    return Object.assign({}, sib, own || {}, { qid: (own && own.qid) || (S.ops[op] && S.ops[op].qid), sibling: sibs[0] });
  }
  const qidOf = (op) => (S.templates[op] && S.templates[op].qid) || (S.ops[op] && S.ops[op].qid) || null;

  function noteApi(url, how) {
    try {
      const u = String(url);
      if (/graphql|\/api\//i.test(u)) { S.diag.api.push(how + ' ' + u.split('?')[0].slice(0, 140)); if (S.diag.api.length > 40) S.diag.api.shift(); }
    } catch (_) {}
  }
  window.__xmrDiag = function () {
    const out = {
      version: '1.4.0', path: location.pathname, base: S.base, authCaptured: !!S.auth, ct0Cookie: !!getCookie('ct0'),
      capturedOps: Object.keys(S.templates), bundleOpsFound: Object.keys(S.ops).length,
      UserMedia: qidOf('UserMedia'), UserTweets: qidOf('UserTweets'), UserByScreenName: qidOf('UserByScreenName'),
      mediaLikeOps: Object.keys(S.ops).filter((n) => /Media|Photo|Video/i.test(n)).slice(0, 20),
      usersSeen: [...S.users.keys()].slice(0, 15), postsCaptured: S.posts.size,
      postsByAuthor: [...S.posts.values()].reduce((m, p) => { const k = (p.authorSn || p.authorId || '?') + (p.ctxUserId ? ' ctx:' + p.ctxUserId : '') + ' [' + p.kinds.join('+') + ']'; m[k] = (m[k] || 0) + 1; return m; }, {}), responsesIngested: S.diag.ingested,
      webpackGlobals: Object.keys(window).filter((k) => /webpack|chunk/i.test(k)),
      relayOps: Object.keys(S.ops).filter((n) => S.ops[n].relay).slice(0, 40),
      persistedOps: Object.keys(S.templates).filter((n) => S.templates[n].persisted),
      chosenSources: pickOps(), sampledOps: Object.keys(S.samples),
      scriptsScanned: S.diag.scripts.filter((x) => x.ops || x.err).map((x) => x.u.split('/').pop() + ':' + (x.err || x.ops)), apiRequestsSeen: S.diag.api,
    };
    if (!arguments[0]) console.log('[X Media Restore] DIAG\n' + JSON.stringify(out, null, 2));
    return out;
  };
  function skeleton(o, depth) {
    if (o == null || typeof o !== 'object') return typeof o === 'string' ? (o.length > 80 ? o.slice(0, 80) + '…' : o) : o;
    if (depth > 14) return '…';
    if (Array.isArray(o)) return o.length ? [skeleton(o[0], depth + 1)].concat(o.length > 1 ? [skeleton(o[o.length - 1], depth + 1), `(${o.length} items)`] : []) : [];
    const out = {};
    for (const k of Object.keys(o)) out[k] = skeleton(o[k], depth + 1);
    return out;
  }
  function buildReport() {
    const g = gallery;
    const samples = {};
    for (const [op, txt] of Object.entries(S.samples)) {
      if (!/Photo|Video|Live|Media|Tweet|Post|User|Timeline|Profile/i.test(op)) continue;
      let sk = null;
      try { sk = skeleton(JSON.parse(txt), 0); } catch (_) {}
      samples[op] = { chars: txt.length, skeleton: sk, raw: txt.slice(0, 250000) };
    }
    const pc = document.querySelector('[data-testid="primaryColumn"]');
    return {
      generated: new Date().toISOString(), version: VERSION, userAgent: navigator.userAgent, url: location.href, config: CFG,
      diag: (() => { try { return window.__xmrDiag(true); } catch (e) { return String(e); } })(),
      gallery: g ? {
        sn: g.sn, user: g.user, filter: g.filter, counts: g.counts, loading: g.loading, emptyPages: g.emptyPages,
        sources: g.sources.map((x) => ({ op: x.op, done: x.done, failed: x.failed, error: x.error, cursor: x.cursor ? String(x.cursor).slice(0, 40) : null, frontier: x.frontier != null ? String(x.frontier) : null, relearned: !!x.relearned })),
        status: g.foot && g.foot.textContent,
      } : null,
      templates: Object.fromEntries(Object.entries(S.templates).filter(([n]) => /User|Profile|Timeline/i.test(n)).map(([n, t]) => [n, { qid: t.qid, method: t.method, at: t.at, persisted: !!t.persisted, variables: t.variables, features: t.features ? Object.keys(t.features).length + ' flags' : null, fieldToggles: t.fieldToggles }])),
      bundleOps: Object.fromEntries(Object.entries(S.ops).filter(([n]) => /User|Profile|Timeline|Media|Photo|Video|Live/i.test(n)).map(([n, o]) => [n, { qid: o.qid, type: o.type, guessed: !!o.guessed, relay: !!o.relay }])),
      posts: [...S.posts.values()].slice(0, 200).map((p) => ({ id: p.id, authorId: p.authorId, authorSn: p.authorSn, ctx: p.ctxUserId, kinds: p.kinds, media: p.media.map((m) => m.type + (m.mp4 ? '+mp4' : '') + (m.thumb ? '' : ' (no thumb)')), live: !!p.live, shown: !!(g && g.byId.has(p.id)) })),
      dom: { primaryColumn: !!pc, tabs: pc ? [...pc.querySelectorAll('[role="tab"]')].map((a) => (a.getAttribute('href') || '') + ' ' + (a.textContent || '').trim()).slice(0, 20) : [] },
      log: LOGBUF,
      samples,
    };
  }
  function saveReport() {
    const txt = JSON.stringify(buildReport(), (k, v) => (typeof v === 'bigint' ? String(v) : v), 1);
    const name = `xmr-debug-${VERSION}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      console.log(`[X Media Restore] debug report saved to Downloads: ${name} (${Math.round(txt.length / 1024)} KB)`);
    } catch (e) { console.log('[X Media Restore] could not save report', e); }
    return name;
  }
  window.__xmrReport = saveReport;
  // Copies a captured X response so it can be shared for debugging.
  window.__xmrSample = (op) => {
    const k = op || Object.keys(S.samples).find((n) => /Photo|Video|Media/i.test(n)) || Object.keys(S.samples)[0];
    const txt = k ? S.samples[k] : '';
    if (!txt) { console.log('[X Media Restore] no samples yet. Captured:', Object.keys(S.samples)); return; }
    console.log('[X Media Restore] available samples:', Object.keys(S.samples).join(', '));
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      a.download = `xmr-sample-${k}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      console.log(`[X Media Restore] saved ${k} sample (${txt.length} chars) to your Downloads as xmr-sample-${k}.json`);
    } catch (e) { console.log('[X Media Restore] download failed', e); }
    return txt.length > 3000 ? txt.slice(0, 3000) + ' …(truncated, full copy saved to Downloads)' : txt;
  };

  // ------------------------------------------------------- network capture
  function noteHeader(k, v) {
    if (!k || v == null) return;
    const key = String(k).toLowerCase();
    if (key === 'authorization' && /^Bearer\s/i.test(v)) S.auth = String(v);
    else if (key === 'x-twitter-client-language') S.lang = String(v);
    else if (key === 'x-twitter-auth-type') S.authType = String(v);
  }
  function noteRequest(url, method, body) {
    const m = GQL_RE.exec(url);
    if (!m) return null;
    const qid = m[1], op = m[2];
    if (body && typeof body === 'string' && /^\s*\{/.test(body)) {
      try {
        const b = JSON.parse(body);
        const t = { qid, method: 'POST', bodyKeys: Object.keys(b), at: Date.now() };
        for (const k of ['variables', 'features', 'fieldToggles']) if (b[k] && typeof b[k] === 'object') t[k] = b[k];
        S.templates[op] = Object.assign(S.templates[op] || {}, t);
      } catch (_) {}
    } else if (method && String(method).toUpperCase() === 'POST') {
      S.templates[op] = Object.assign(S.templates[op] || {}, { qid, method: 'POST', bodyKeys: ['variables'] });
    }
    try {
      const u = new URL(url, location.origin);
      const i = u.pathname.indexOf('/graphql/');
      if (i >= 0) S.base = (u.origin === location.origin ? '' : u.origin) + u.pathname.slice(0, i) + '/graphql';
      const t = { qid };
      for (const k of ['variables', 'features', 'fieldToggles']) {
        const v = u.searchParams.get(k);
        if (v) t[k] = JSON.parse(v);
      }
      t.at = Date.now(); t.persisted = false;
      S.templates[op] = Object.assign(S.templates[op] || {}, t);
      if (PERSIST_RE.test(op)) persistTemplates();
    } catch (_) {}
    return op;
  }
  function ctxFor(op) {
    const v = op && S.templates[op] && S.templates[op].variables;
    if (!v) return { op };
    let userId = userIdIn(v);
    if (!userId) for (const k of SN_KEYS) if (typeof v[k] === 'string') { const u = S.users.get(v[k].toLowerCase()); if (u) userId = u.id; }
    return { op, userId };
  }
  const PERSIST_RE = /^(User|Profile)\w*(Media|Photo|Video|Tweets?|Posts?)\w*$|^UserByScreenName$/;
  const LS_KEY = 'xmr_templates_v1';
  function loadPersisted() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      for (const [op, t] of Object.entries(saved)) if (!S.templates[op] && t && t.qid) S.templates[op] = Object.assign({}, t, { at: 0, persisted: true });
    } catch (_) {}
  }
  function persistTemplates() {
    try {
      const out = {};
      for (const [op, t] of Object.entries(S.templates)) {
        if (!PERSIST_RE.test(op) || !t.qid) continue;
        const v = t.variables ? Object.assign({}, t.variables) : undefined;
        if (v) { delete v.cursor; delete v.after; }
        out[op] = { qid: t.qid, variables: v, features: t.features, fieldToggles: t.fieldToggles, method: t.method, bodyKeys: t.bodyKeys };
      }
      localStorage.setItem(LS_KEY, JSON.stringify(out));
    } catch (_) {}
  }
  const LS_OPS = 'xmr_ops_v1';
  function loadPersistedOps() {
    try { const o = JSON.parse(localStorage.getItem(LS_OPS) || '{}'); for (const [n, v] of Object.entries(o)) if (!S.ops[n] && v && v.qid) S.ops[n] = Object.assign({}, v, { persisted: true }); } catch (_) {}
  }
  function persistOps() {
    try {
      const out = {};
      for (const [n, v] of Object.entries(S.ops)) if (PERSIST_RE.test(n) || /Live/.test(n)) out[n] = { qid: v.qid, type: v.type, relay: !!v.relay, featureSwitches: v.featureSwitches || [], fieldToggles: v.fieldToggles || [] };
      localStorage.setItem(LS_OPS, JSON.stringify(out));
    } catch (_) {}
  }
  function forgetTemplate(op) {
    if (S.ops[op] && S.ops[op].persisted) { delete S.ops[op]; persistOps(); }
    if (S.templates[op] && S.templates[op].persisted) { delete S.templates[op]; persistTemplates(); }
  }
  // Reuse pagination already returned to X, keyed by operation and user.
  const nativePages = new Map();
  function ingestSafe(d, op, ctx = ctxFor(op)) {
    try {
      S.diag.ingested++;
      keepSample(op, d);
      const result = ingest(d, ctx);
      if (ctx.userId && result.cursor && /^(User|Profile).*(Media|Photo|Video|Live)/i.test(op)) {
        const key = op + ':' + ctx.userId;
        if (nativePages.size >= 100) nativePages.delete(nativePages.keys().next().value);
        nativePages.set(key, result.cursor);
        const src = gallery?.user?.id === ctx.userId && gallery.sources.find(s => s.op === op);
        if (src && !src.started) src.cursor = result.cursor;
      }
    } catch (e) { warn('ingest error', e); }
  }
  function keepSample(op, d) {
    if (!op) return;
    try { const t = JSON.stringify(d); if (!S.samples[op] || t.length > S.samples[op].length) S.samples[op] = t.slice(0, 2000000); } catch (_) {}
  }
  const USER_KEYS = ['userId', 'user_id', 'userRestId', 'rest_id', 'restId', 'targetUserId'];
  function userIdIn(v) {
    for (const k of USER_KEYS) if (v && v[k] != null && /^\d+$/.test(String(v[k]))) return String(v[k]);
    return null;
  }

  loadPersisted();
  loadPersistedOps();
  // Last known codes from X's web app (Dec 2026); replaced automatically by anything fresher.
  for (const [n, q] of Object.entries({ UserPhotoTimeline: 'KjXTGdfWEiYMrBI1iu3y1w', UserVideoTimeline: 'ISlaC4CIy8i3COUFbOVBxw', UserLiveTimeline: 'RTfAdK3hbU6yQUDhkUvkTg', UserOriginalsTimeline: 'r-eElidz5MzCI7PqMOUPlg' }))
    if (!S.ops[n]) S.ops[n] = { qid: q, type: 'query', relay: true, featureSwitches: [], fieldToggles: [], seeded: true, persisted: true };
  try {
    const XP = XMLHttpRequest.prototype;
    const oOpen = XP.open, oSet = XP.setRequestHeader, oSend = XP.send;
    XP.open = function (method, url) {
      try { this.__xmr = { url: String(url), method: String(method) }; noteApi(url, 'xhr'); } catch (_) {}
      return oOpen.apply(this, arguments);
    };
    XP.setRequestHeader = function (k, v) {
      try { if (this.__xmr && GQL_RE.test(this.__xmr.url)) noteHeader(k, v); } catch (_) {}
      return oSet.apply(this, arguments);
    };
    XP.send = function () {
      try {
        const info = this.__xmr;
        if (info && GQL_RE.test(info.url)) {
          const op = noteRequest(info.url, info.method, arguments[0]);
          const ctx = ctxFor(op);
          this.addEventListener('load', () => {
            try {
              let d = null;
              if (this.responseType === 'json') d = this.response;
              else if (this.responseType === '' || this.responseType === 'text') d = JSON.parse(this.responseText);
              if (d) ingestSafe(d, op, ctx);
            } catch (_) {}
          });
        }
      } catch (_) {}
      return oSend.apply(this, arguments);
    };
  } catch (e) { log('XHR hook failed', e); }

  try {
    window.fetch = function (input, init) {
      let url = '';
      try { url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input && input.url) || ''); } catch (_) {}
      const p = ORIG_FETCH(input, init);
      noteApi(url, 'fetch');
      if (url && GQL_RE.test(url)) {
        try {
          const hs = (init && init.headers) || (input instanceof Request ? input.headers : null);
          if (hs) new Headers(hs).forEach((v, k) => noteHeader(k, v));
        } catch (_) {}
        const method = (init && init.method) || (input instanceof Request ? input.method : 'GET');
        const op = noteRequest(url, method, init && init.body);
        const ctx = ctxFor(op);
        p.then((r) => r.clone().json()).then((d) => ingestSafe(d, op, ctx)).catch(() => {});
      }
      return p;
    };
  } catch (e) { log('fetch hook failed', e); }

  // ---------------------------------------------------------- data parsing
  function userIdOf(u) {
    for (const v of [u.rest_id, u.id_str, u.user_id, u.userId, u.restId, u.id]) {
      if (v == null) continue;
      const s = String(v);
      if (/^\d{1,20}$/.test(s) && v !== u.id) return s;
      if (/^\d{3,20}$/.test(s)) return s;
      if (/^[A-Za-z0-9+/=]{8,}$/.test(s)) { try { const m = /^User[:\s](\d+)$/.exec(atob(s)); if (m) return m[1]; } catch (_) {} }
    }
    return null;
  }
  function noteUser(u) {
    const id = userIdOf(u);
    const sn = (u.core && u.core.screen_name) || (u.legacy && u.legacy.screen_name) || u.screen_name || u.screenName || u.handle || u.username;
    if (!id || !sn || typeof sn !== 'string' || !/^[A-Za-z0-9_]{1,15}$/.test(sn)) return;
    const user = {
      id: String(id), sn,
      name: (u.core && u.core.name) || (u.legacy && u.legacy.name) || u.name || u.displayName || u.display_name || sn,
      avatar: (u.avatar && u.avatar.image_url) || (u.legacy && u.legacy.profile_image_url_https) || null,
    };
    S.users.set(sn.toLowerCase(), user);
    S.usersById.set(user.id, user);
  }
  function bindingMap(card) {
    const bv = card && card.binding_values;
    const map = {};
    if (Array.isArray(bv)) { for (const e of bv) if (e && e.key) map[e.key] = e.value || {}; }
    else if (bv && typeof bv === 'object') Object.assign(map, bv);
    return map;
  }
  function extractBroadcast(t) {
    const L = t.legacy || {};
    const card = (t.card && (t.card.legacy || t.card)) || null;
    if (card) {
      const map = bindingMap(card);
      const name = String(card.name || '');
      const keys = Object.keys(map);
      if (/broadcast|periscope/i.test(name) || keys.some((k) => k.startsWith('broadcast_'))) {
        const str = (k) => (map[k] && (map[k].string_value || map[k].scribe_key)) || null;
        const img = (k) => (map[k] && map[k].image_value && map[k].image_value.url) || null;
        let thumb = img('broadcast_thumbnail_large') || img('broadcast_thumbnail_original') || img('broadcast_thumbnail') ||
          img('broadcast_thumbnail_small') || img('broadcast_thumbnail_x_large');
        if (!thumb) for (const k of keys) { if (img(k)) { thumb = img(k); break; } }
        const id = str('broadcast_id') || str('id');
        const url = str('broadcast_url') || (id ? `https://x.com/i/broadcasts/${id}` : (card.url || null));
        return { id, url, thumb, title: str('broadcast_title') || str('title') || '', state: (str('broadcast_state') || '').toUpperCase() };
      }
    }
    const urls = (L.entities && L.entities.urls) || [];
    for (const u of urls) {
      const ex = String(u.expanded_url || '');
      const m = /(?:x|twitter)\.com\/i\/broadcasts\/([A-Za-z0-9]+)/i.exec(ex) || /(?:pscp|periscope)\.tv\/w\/([A-Za-z0-9_-]+)/i.exec(ex);
      if (m) return { id: m[1], url: ex, thumb: null, title: '', state: '' };
    }
    return null;
  }
  function normMedia(m) {
    if (!m || !m.media_url_https) return null;
    const type = m.type === 'animated_gif' ? 'gif' : (m.type === 'video' ? 'video' : 'photo');
    const out = { type, thumb: m.media_url_https };
    if (type !== 'photo' && m.video_info) {
      const mp4 = (m.video_info.variants || []).filter((v) => /mp4/i.test(v.content_type || '') && v.url)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      out.mp4 = mp4.length ? mp4[0].url : null;
      out.duration = m.video_info.duration_millis || 0;
    }
    return out;
  }
  const isLiveCtx = (ctx) => !!(ctx && ctx.op && /Live/i.test(ctx.op));
  // Distinguish the actual author from the profile whose timeline was requested.
  // Never use the viewer's "retweeted" flag: it can be true on an original.
  const relatedPost = /^(?:quoted|retweeted|reposted|replied_?to|in_?reply_?to)_?(?:status|tweet|post)(?:_?results?)?$/i;
  function nonOriginal(node, id) {
    for (const data of [node, node.legacy, node.details, node.core]) {
      if (!data) continue;
      for (const [key, value] of Object.entries(data)) {
        if (!value || value === '0' || value === 'false') continue;
        const field = key.replace(/_/g, '').toLowerCase();
        if (/^is(?:quote(?:status|tweet|post)?|reply|retweet|repost)$/.test(field)) return true;
        if (/^(?:quoted|retweeted|reposted)(?:status|tweet|post)(?:results?|id(?:str)?)?$/.test(field)) return true;
        if (/^(?:inreplyto|replyto)(?:(?:status|tweet|post|user)(?:id(?:str)?)?|screenname|id|results?)?$/.test(field)) return true;
        if (/^conversationid(?:str)?$/.test(field) && /^\d+$/.test(value) && String(value) !== id) return true;
        if (field === 'referencedtweets' && Array.isArray(value) &&
            value.some(ref => ['retweeted','replied_to','quoted'].includes(ref.type))) return true;
      }
    }
    return false;
  }
  function foreignMedia(m, authorId) {
    const source = m.source_user_id_str || m.source_user_id || m.sourceUserId || m.additional_media_info?.source_user?.rest_id;
    return !!source && String(source) !== authorId;
  }
  function recordOrigin(p, top, authorId, authorSn, excluded) {
    // Different timeline endpoints may provide more complete metadata later.
    const before = gallery?.originals && gallery.user && isOriginal(gallery, p);
    p.topLevel ||= top;
    p.explicitId ||= authorId;
    p.explicitSn ||= authorSn;
    p.excluded ||= excluded;
    p.original = !!(p.topLevel && !p.excluded && (p.explicitId || p.explicitSn));
    if (gallery?.originals && gallery.user && before !== isOriginal(gallery, p) && S.posts.has(p.id)) gallery.recheck = true;
  }
  function isOriginal(g, p) {
    return !!p?.original && (!p.explicitId || p.explicitId === g.user.id) &&
      (!p.explicitSn || p.explicitSn.toLowerCase() === g.lc);
  }

  // A second response can supply MP4 variants that were missing from
  // the timeline. Keep the existing object so gallery references stay valid.
  function enrichMedia(p, incoming) {
    if (!incoming.some(m => m.mp4) || p.media.some(m => m.mp4)) return;
    if (incoming.length >= p.media.length) p.media = incoming;
    else {
      for (const m of incoming) {
        const match = p.media.find(item => item.thumb && item.thumb === m.thumb);
        if (match && m.mp4) Object.assign(match,m);
      }
    }
    p.kinds = [...new Set([...p.kinds, ...p.media.map(m => m.type)])];
    if (gallery?.byId.has(p.id)) gallery.recheck = true;
  }
  function processTweet(t, ctx, nested) {
    const L = t.legacy;
    const id = String(t.rest_id || L.id_str || '');
    if (!id || !/^\d+$/.test(id)) return { id: null };
    const au = t.core && t.core.user_results && t.core.user_results.result;
    const authorId = String((au && userIdOf(au)) || L.user_id_str || t.author_id || t.authorId || '');
    const authorSn = (au && ((au.core && au.core.screen_name) || (au.legacy && au.legacy.screen_name) || au.screen_name || au.screenName || au.handle)) || '';
    const raw = L.extended_entities?.media || L.entities?.media || t.media_entities2 || [];
    const excluded = nonOriginal(t, id) || (Array.isArray(raw) && raw.some(m => m && foreignMedia(m, authorId)));
    if (S.posts.has(id)) {
      if (Array.isArray(raw)) enrichMedia(S.posts.get(id),raw.map(normMedia).filter(Boolean));
      recordOrigin(S.posts.get(id), !nested, authorId, authorSn, excluded);
      return { id, authorId, post: null };
    }
    if (L.retweeted_status_result || L.retweeted_status_id_str) return { id, authorId, post: null };
    let media = ((L.extended_entities && L.extended_entities.media) || (L.entities && L.entities.media) || []).map(normMedia).filter(Boolean);
    if (!media.length && Array.isArray(t.media_entities2)) media = t.media_entities2.map(normMedia).filter(Boolean);
    let live = extractBroadcast(t);
    if (!live && isLiveCtx(ctx)) live = { id: null, url: null, thumb: null, title: '', state: '' };
    if (!media.length && !live) return { id, authorId, post: null };
    const kinds = new Set(media.map((m) => m.type));
    if (live) kinds.add('live');
    const nt = t.note_tweet && t.note_tweet.note_tweet_results && t.note_tweet.note_tweet_results.result;
    const D = t.details || {};
    const text = String((nt && nt.text) || L.full_text || D.full_text || '').replace(/\s*https:\/\/t\.co\/\w+\s*$/g, '').trim();
    const post = { id, big: BigInt(id), authorId, authorSn, ctxUserId: (ctx && ctx.userId) || null, text, media, live, kinds: [...kinds], sensitive: !!L.possibly_sensitive, date: L.created_at || (D.created_at_ms ? new Date(Number(D.created_at_ms)).toISOString() : null) };
    recordOrigin(post, !nested, authorId, authorSn, excluded);
    post.liked = L.favorited === true;
    post.saved = L.bookmarked === true;
    S.posts.set(id, post);
    return { id, authorId, post };
  }
  // ---- schema-agnostic extractor (for X's new Relay-style API) ----
  const PBS_RE = /^https:\/\/pbs\.twimg\.com\/(media|ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb|card_img|livepipeline)\//;
  function snow(v) {
    if (v == null) return null;
    const s = String(v);
    if (/^\d{15,20}$/.test(s)) return s;
    if (/^[A-Za-z0-9+/=_-]{8,}$/.test(s)) {
      try { const d = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const m = /^(?:Tweet|Post|TweetResult)[:\s](\d{15,20})$/.exec(d); if (m) return m[1]; } catch (_) {}
    }
    return null;
  }
  const VID_RE = /^https:\/\/video\.twimg\.com\//;
  function deepFind(o, re, depth) {
    if (!o || typeof o !== 'object' || depth < 0) return null;
    for (const k in o) { const v = o[k]; if (typeof v === 'string' && re.test(v)) return v; }
    for (const k in o) {
      const v = o[k];
      if (!v || typeof v !== 'object') continue;
      if (!Array.isArray(v) && (tweetIdOfLoose(v) || isUserLike(v))) continue; // don't steal from nested posts/users
      const r = deepFind(v, re, depth - 1);
      if (r) return r;
    }
    return null;
  }
  const pbsIn = (o) => deepFind(o, PBS_RE, 3);
  function tweetIdOfLoose(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const tn = String(o.__typename || '');
    if (/Tweet|Post/i.test(tn)) return snow(o.rest_id) || snow(o.id_str) || snow(o.id);
    return null;
  }
  function isUserLike(o) { return !!(o.screen_name || (o.core && o.core.screen_name) || (o.legacy && o.legacy.screen_name) || /User/.test(o.__typename || '')); }
  function isMediaLike(o) {
    const tn = String(o.__typename || '');
    if (/Tweet|Post|User|Timeline|Connection|Edge/i.test(tn)) return false;
    if (/Media|Image|Video|Photo|Gif|Animated/i.test(tn) && (pbsIn(o) || deepFind(o, VID_RE, 3))) return true;
    if ((o.video_info || o.videoInfo || o.variants) && (pbsIn(o) || deepFind(o, VID_RE, 3))) return true;
    return !!(o.media_url_https || o.media_key || (o.type && /^(photo|video|animated_gif)$/.test(o.type) && pbsIn(o)));
  }
  function tweetIdOf(o) {
    if (isUserLike(o) || isMediaLike(o)) return null;
    if (o.result && typeof o.result === 'object' && /Tweet/.test(String(o.result.__typename || o.result.__isTweetResult || ''))) return null; // tweet_results wrapper
    const tn = String(o.__typename || '');
    const explicit = snow(o.tweet_id) || snow(o.tweetId) || snow(o.post_id) || snow(o.postId) || snow(o.status_id) || snow(o.statusId);
    if (tn && !/Tweet|Post/i.test(tn) && !(o.legacy && 'full_text' in o.legacy)) return explicit;
    return snow(o.rest_id) || snow(o.id_str) || explicit || (tn ? snow(o.id) : null);
  }
  function genericMedia(o) {
    const thumb = o.media_url_https || o.media_url || pbsIn(o) || null;
    const anyVid = deepFind(o, VID_RE, 4);
    if (!thumb && !anyVid) return null;
    const mp4s = [];
    (function scan(x, d) {
      if (!x || typeof x !== 'object' || d > 5) return;
      if (typeof x.url === 'string' && /video\.twimg\.com\/.+\.mp4/.test(x.url)) mp4s.push({ url: x.url, b: x.bitrate || x.bit_rate || 0 });
      for (const k in x) { const v = x[k]; if (v && typeof v === 'object') scan(v, d + 1); else if (typeof v === 'string' && /^https:\/\/video\.twimg\.com\/.+\.mp4/.test(v) && k !== 'url') mp4s.push({ url: v, b: 0 }); }
    })(o, 0);
    const t0 = String(o.type || o.media_type || o.mediaType || '').toLowerCase();
    let type = /^(video|animated_gif|photo)$/.test(t0) ? t0 : (/tweet_video_thumb/.test(thumb || '') ? 'animated_gif' : (mp4s.length || anyVid || /video_thumb/.test(thumb || '') || /Video/i.test(o.__typename || '') ? 'video' : 'photo'));
    if (/Gif|Animated/i.test(o.__typename || '') || t0 === 'gif') type = 'animated_gif';
    type = type === 'animated_gif' ? 'gif' : type;
    mp4s.sort((a, b) => b.b - a.b);
    const vi = o.video_info || o.videoInfo || {};
    return { type, thumb: thumb || '', mp4: mp4s.length ? mp4s[0].url : null, duration: vi.duration_millis || vi.durationMillis || o.duration_millis || o.durationMillis || o.duration_ms || 0 };
  }
  function genericExtract(data, ctx) {
    const found = new Map(); // tweet id -> {media[], live, authorId, authorSn, text, date, top}
    const get = (id, o, top) => {
      let r = found.get(id);
      if (!r) {
        const L = o.legacy || o;
        const au = (o.core && o.core.user_results && o.core.user_results.result) || (o.author && (o.author.result || o.author)) || (o.user_results && o.user_results.result) || o.user || null;
        r = { media: [], seen: new Set(), live: null, top,
          authorId: String((au && userIdOf(au)) || L.user_id_str || o.author_id || o.authorId || ''),
          authorSn: (au && ((au.core && au.core.screen_name) || (au.legacy && au.legacy.screen_name) || au.screen_name || au.screenName || au.handle)) || '',
          text: String(L.full_text || (o.details && o.details.full_text) || L.text || o.text || ''),
          date: L.created_at || o.created_at || (o.details && o.details.created_at_ms ? new Date(Number(o.details.created_at_ms)).toISOString() : null) || (o.created_at_ms ? new Date(o.created_at_ms).toString() : null),
          liked: L.favorited === true || o.viewer?.hasLiked === true,
          saved: L.bookmarked === true || o.viewer?.hasBookmarked === true,
          rt: !!(L.retweeted_status_result || L.retweeted_status_id_str) };
        try { if (o.card || o.legacy) r.live = extractBroadcast(o.legacy ? o : { legacy: o, card: o.card }); } catch (_) {}
        found.set(id, r);
      }
      r.top ||= top;
      r.excluded ||= nonOriginal(o, id);
      return r;
    };
    const tweetStack = [];
    (function walk(node, depth, nested) {
      if (!node || typeof node !== 'object' || depth > 80) return;
      if (Array.isArray(node)) { for (const c of node) walk(c, depth + 1, nested); return; }
      if (isMediaLike(node)) {
        const cur = tweetStack[tweetStack.length - 1];
        if (cur) { cur.excluded ||= foreignMedia(node, cur.authorId); const m = genericMedia(node); if (m && !cur.seen.has(m.thumb || m.mp4)) { cur.seen.add(m.thumb || m.mp4); cur.media.push(m); } }
        return;
      }
      const id = tweetIdOf(node);
      let pushed = false;
      if (id) { tweetStack.push(get(id, node, !nested && tweetStack.length === 0)); pushed = true; }
      for (const k in node) {
        const v = node[k];
        if (typeof v === 'string') {
          const cur = tweetStack[tweetStack.length - 1];
          const b = cur && !cur.live && /(?:x|twitter)\.com\/i\/broadcasts\/([A-Za-z0-9]+)/.exec(v);
          if (b) cur.live = { id: b[1], url: `https://x.com/i/broadcasts/${b[1]}`, thumb: null, title: '', state: '' };
        } else if (v && typeof v === 'object') walk(v, depth + 1, nested || relatedPost.test(k));
      }
      if (pushed) tweetStack.pop();
    })(data, 0, false);
    const out = { posts: [], tweets: [] };
    for (const [id, r] of found) {
      const authorId = r.authorId || (ctx && ctx.userId) || '';
      if (r.top) out.tweets.push({ id, authorId });
      if (!r.live && isLiveCtx(ctx) && r.top) r.live = { id: null, url: null, thumb: null, title: '', state: '' };
      if (S.posts.has(id)) {
        enrichMedia(S.posts.get(id),r.media);
        recordOrigin(S.posts.get(id), r.top, r.authorId, r.authorSn, r.excluded);
        continue;
      }
      if (r.rt || (!r.media.length && !r.live)) continue;
      const kinds = new Set(r.media.map((m) => m.type));
      if (r.live) kinds.add('live');
      const post = { id, big: BigInt(id), authorId, authorSn: r.authorSn, ctxUserId: (ctx && ctx.userId) || null, text: r.text.replace(/\s*https:\/\/t\.co\/\w+\s*$/g, '').trim(),
        media: r.media, live: r.live, kinds: [...kinds], sensitive: false, date: r.date, liked:r.liked, saved:r.saved };
      recordOrigin(post, r.top, r.authorId, r.authorSn, r.excluded);
      S.posts.set(id, post);
      out.posts.push(post);
    }
    return out;
  }

  function ingest(data, ctx) {
    const res = { cursor: null, tweets: [], newPosts: [] };
    if (!data || typeof data !== 'object') return res;
    const stack = [[data, 0]];
    const seen = new Set();
    while (stack.length) {
      const [node, flags] = stack.pop();
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) if (node[i] && typeof node[i] === 'object') stack.push([node[i], flags]);
        continue;
      }
      let f = flags;
      if ((node.cursorType === 'Bottom' || node.cursor_type === 'Bottom') && typeof node.value === 'string') res.cursor = node.value;
      if (node.__typename === 'TimelineTerminateTimeline' && node.direction === 'Bottom') res.terminated = true;
      if (node.pageInfo && typeof node.pageInfo === 'object' && !res.cursor) {
        const pi = node.pageInfo;
        if (pi.hasNextPage !== false && typeof pi.endCursor === 'string' && pi.endCursor) res.cursor = pi.endCursor;
      }
      for (const ck of ['next_cursor', 'nextCursor', 'bottom_cursor', 'bottomCursor']) if (!res.cursor && typeof node[ck] === 'string' && node[ck]) res.cursor = node[ck];
      if (node.type === 'TimelinePinEntry') f |= 1;
      const tn = node.__typename;
      const isTweet = node.legacy && typeof node.legacy === 'object' && (tn === 'Tweet' || (node.rest_id && ('full_text' in node.legacy || (node.details && 'full_text' in node.details))));
      if (!isTweet && (tn === 'User' || /User/.test(tn || '') || node.screen_name || node.screenName || (node.core && node.core.screen_name) || (node.legacy && node.legacy.screen_name))) noteUser(node);
      if (isTweet) {
        try {
          const r = processTweet(node, ctx, !!(f & 2));
          if (r.id && !seen.has(r.id)) { seen.add(r.id); if (!(f & 3)) res.tweets.push({ id: r.id, authorId: r.authorId }); }
          if (r.post) res.newPosts.push(r.post);
        } catch (e) { warn('tweet parse error', e); }
      }
      for (const k in node) {
        const c = node[k];
        if (c && typeof c === 'object') stack.push([c, (isTweet || relatedPost.test(k)) ? (f | 2) : f]);
      }
    }
    try {
      const gx = genericExtract(data, ctx);
      const known = new Set(res.tweets.map((t) => t.id));
      for (const t of gx.tweets) if (!known.has(t.id)) res.tweets.push(t);
      res.newPosts.push(...gx.posts);
    } catch (e) { warn('generic extract error', e); }
    if (isLiveCtx(ctx)) {
      for (const t of res.tweets) {
        const p = S.posts.get(t.id);
        if (p && !p.live) {
          p.live = { id: null, url: null, thumb: null, title: '', state: '' };
          p.kinds = [...new Set([...p.kinds, 'live'])];
          if (gallery && gallery.byId.has(p.id)) {
            const e = gallery.byId.get(p.id);
            e.tile.setAttribute('data-kinds', p.kinds.join(' '));
            gallery.counts.live++;
            const c = gallery.chips.live; if (c) c.n.textContent = String(gallery.counts.live);
          }
        }
      }
    }
    if (gallery?.user && (gallery.recheck || res.newPosts.length)) {
      const g = gallery;
      const top = g.scroll.scrollTop;
      // On a cold load (or behind the photo viewer) there is no visible
      // tile to anchor. Always render the response in that case.
      let anchor = null;
      if (top > 0 && !g.photo) {
        anchor = document.elementFromPoint(
          g.root.getBoundingClientRect().left + 30,
          g.grid.previousElementSibling.getBoundingClientRect().bottom + 24
        )?.closest('.xmr-tile');
      }
      const y = anchor?.getBoundingClientRect().top;
      if (g.recheck) rebuildGallery(g);
      else addPosts(g, res.newPosts);
      const tile = anchor && g.byId.get(anchor.dataset.id)?.tile;
      if (tile) {
        g.scroll.scrollTop += tile.getBoundingClientRect().top - y;
        g.lastTop = g.scroll.scrollTop;
      }
    }
    return res;
  }

  // ------------------------------------------- discover query IDs from bundle
  function webpackArr() {
    try { for (const k of Object.keys(window)) if (/^webpack/i.test(k) && Array.isArray(window[k])) return window[k]; } catch (_) {}
    return null;
  }
  const scannedModules = new Set();
  function* moduleSources(all) {
    const arr = webpackArr();
    if (!arr) return;
    for (const chunk of arr) {
      const mods = chunk && chunk[1];
      if (!mods || typeof mods !== 'object') continue;
      for (const key of Object.keys(mods)) {
        if (!all && scannedModules.has(key)) continue;
        scannedModules.add(key);
        try { yield [key, Function.prototype.toString.call(mods[key])]; } catch (_) {}
      }
    }
  }
  function scanNearIds(t) {
    if (!t) return;
    const re = /["'`]((?:User|Profile)\w*(?:Timeline|Media|Photo|Video|Tweets|Posts)\w*|UserByScreenName)["'`]/g;
    const cands = [];
    let m;
    while ((m = re.exec(t))) {
      const op = m[1];
      if (S.ops[op]) continue;
      const scan = (lo, hi, bonus) => {
        const win = t.slice(lo, hi);
        let n = 0;
        for (const x of win.matchAll(/["'`]([A-Za-z0-9_-]{22})["'`]/g)) {
          if (x[1] === op || !/[A-Z]/.test(x[1]) || !/[a-z]/.test(x[1])) continue;
          cands.push({ op, id: x[1], d: Math.abs(lo + x.index - m.index) + bonus }); n++;
        }
        return n;
      };
      // same object literal first ({ ... name ... id ... }), then a wider window
      const ob = t.lastIndexOf('{', m.index), cb = t.indexOf('}', m.index);
      const inObj = ob >= 0 && cb > 0 && m.index - ob < 600 && cb - m.index < 600 ? scan(ob, cb, 0) : 0;
      if (!inObj) scan(Math.max(0, m.index - 400), m.index + 400, 1000);
    }
    // greedy one-to-one assignment by distance, so neighbouring ops don't steal each other's id
    cands.sort((a, b) => a.d - b.d);
    const used = new Set(Object.values(S.ops).map((o) => o.qid));
    for (const c of cands) {
      if (S.ops[c.op] || used.has(c.id)) continue;
      used.add(c.id);
      S.ops[c.op] = { qid: c.id, type: 'query', featureSwitches: [], fieldToggles: [], relay: true, guessed: true };
    }
  }
  function scanText(t) {
    scanRelay(t);
    scanNearIds(t);
    if (!t || t.indexOf('operationName') < 0) return;
    const re = /["']?queryId["']?\s*:\s*["']([\w-]+)["']\s*,\s*["']?operationName["']?\s*:\s*["'](\w+)["']|["']?operationName["']?\s*:\s*["'](\w+)["']\s*,\s*["']?queryId["']?\s*:\s*["']([\w-]+)["']/g;
    let m;
    while ((m = re.exec(t))) {
      const qid = m[1] || m[4], op = m[2] || m[3];
      if (S.ops[op]) continue;
      let tail = t.slice(m.index + m[0].length, m.index + m[0].length + 6000);
      const cut = tail.search(/queryId["']?\s*:/);
      if (cut >= 0) tail = tail.slice(0, cut);
      const ty = /operationType["']?\s*:\s*["'](\w+)["']/.exec(tail);
      const fs = /featureSwitches["']?\s*:\s*\[([^\]]*)\]/.exec(tail);
      const ft = /fieldToggles["']?\s*:\s*\[([^\]]*)\]/.exec(tail);
      const names = (s) => (s ? [...s.matchAll(/["'](\w+)["']/g)].map((x) => x[1]) : []);
      S.ops[op] = { qid, type: ty ? ty[1] : 'query', featureSwitches: names(fs && fs[1]), fieldToggles: names(ft && ft[1]) };
    }
  }
  function scanRelay(t) {
    if (!t || t.indexOf('operationKind') < 0) return;
    const re = /name\s*:\s*["'](\w+)["']\s*,\s*operationKind\s*:\s*["'](query|mutation|subscription)["']/g;
    let m;
    while ((m = re.exec(t))) {
      const op = m[1];
      if (S.ops[op]) continue;
      const back = t.slice(Math.max(0, m.index - 600), m.index);
      const ids = [...back.matchAll(/\bid\s*:\s*["']([\w-]{10,})["']/g)];
      if (!ids.length) continue;
      S.ops[op] = { qid: ids[ids.length - 1][1], type: m[2], featureSwitches: [], fieldToggles: [], relay: true };
    }
  }
  const haveCore = () => !!(pickOps().some((n) => /Video/i.test(n)) && pickOps().some((n) => /Photo|Media/i.test(n)) && pickOps().some((n) => /Live/i.test(n)));
  let opsP = null;
  function ensureOps(actions = false) {
    if (opsP) return opsP;
    opsP = (async () => {
      for (let i = 0; i < 2 && !webpackArr(); i++) await sleep(150);
      for (const [, src] of moduleSources(false)) scanText(src);
      if (actions || !haveCore()) {
        // Read X's JS files directly (works whatever bundler X uses).
        const urls = new Set();
        const isJs = (u) => /^https:\/\/[^/]*(twimg\.com|x\.com|twitter\.com)\/[^?#]*\.js(\?|#|$)/.test(u);
        try { for (const s of document.scripts) if (s.src && isJs(s.src)) urls.add(s.src); } catch (_) {}
        try { for (const e of performance.getEntriesByType('resource')) if (isJs(e.name)) urls.add(e.name); } catch (_) {}
        const rank = (u) => (/\/main\./.test(u) ? 0 : /vendor|polyfill|i18n|emoji|loader\.|icons/i.test(u) ? 2 : 1);
        const list = [...urls].sort((a, b) => rank(a) - rank(b));
        for (const u of (actions ? list.slice(0, 6) : list)) {
          if (S.diag.scripts.some((x) => x.u === u)) continue;
          const rec = { u, ops: 0 };
          S.diag.scripts.push(rec);
          try {
            const before = Object.keys(S.ops).length;
            const response = await ORIG_FETCH(u, {credentials:'omit', cache:'force-cache'});
            if (response.ok) scanText(await response.text());
            rec.ops = Object.keys(S.ops).length - before;
          } catch (e) { rec.err = String((e && e.message) || e); }
          if (actions ? (S.ops.FavoriteTweet && S.ops.CreateBookmark) : haveCore()) break;
        }
      }
      persistOps();
      log('ops discovered', Object.keys(S.ops).length, 'UserMedia', qidOf('UserMedia'), 'UserTweets', qidOf('UserTweets'), 'UserByScreenName', qidOf('UserByScreenName'));
    })().finally(() => { opsP = null; });
    return opsP;
  }

  // Only inspect additional script metadata when a user requests an action.
  let actionDiscovery;
  function discoverActions() {
    return actionDiscovery ||= (async () => {
      if (opsP) await opsP;
      await ensureOps(true);
    })().catch(() => {});
  }

  let txGenP = null;
  function getTxGen() {
    if (txGenP) return txGenP;
    txGenP = (async () => {
      const arr = webpackArr();
      if (!arr) return null;
      let req = null;
      arr.push([[`xmr_${Date.now()}`], {}, (r) => { req = r; }]);
      if (!req) return null;
      let modId = null;
      for (const [, src] of moduleSources(true)) {
        const m = /["']ondemand\.s["']\s*\)\s*\.then\(\s*[\w$]+\.bind\(\s*[\w$]+\s*,\s*["']?(\d+)["']?\s*\)/.exec(src);
        if (m) { modId = m[1]; break; }
      }
      if (modId == null) return null;
      await req.e('ondemand.s');
      const mod = req(modId);
      const factory = mod && (mod.default || mod);
      const gen = typeof factory === 'function' ? await factory() : null;
      return typeof gen === 'function' ? gen : null;
    })().catch((e) => { log('tx gen unavailable', e); return null; });
    return txGenP;
  }
  async function txId(path, method) {
    try {
      const g = await Promise.race([getTxGen(), sleep(4000).then(() => null)]);
      if (!g) return null;
      const v = await g(path, method);
      return typeof v === 'string' && v ? v : null;
    } catch (_) { return null; }
  }

  // ------------------------------------------------------------- API calls
  const KNOWN_TRUE = ['responsive_web_graphql_timeline_navigation_enabled', 'view_counts_everywhere_api_enabled',
    'longform_notetweets_consumption_enabled', 'responsive_web_twitter_article_tweet_consumption_enabled',
    'freedom_of_speech_not_reach_fetch_enabled', 'standardized_nudges_misinfo', 'longform_notetweets_rich_text_read_enabled',
    'longform_notetweets_inline_media_enabled', 'responsive_web_edit_tweet_api_enabled', 'hidden_profile_subscriptions_enabled',
    'graphql_is_translatable_rweb_tweet_is_translatable_enabled', 'verified_phone_label_enabled',
    'responsive_web_graphql_skip_user_profile_image_extensions_enabled', 'creator_subscriptions_tweet_preview_api_enabled',
    'c9s_tweet_anatomy_moderator_badge_enabled', 'subscriptions_verification_info_verified_since_enabled',
    'highlights_tweets_tab_ui_enabled', 'responsive_web_graphql_exclude_directive_enabled', 'subscriptions_verification_info_is_identity_verified_enabled'];
  function buildFeatures(op) {
    const T = tplFor(op);
    if (T && T.features) return Object.assign({}, T.features);
    if ((S.ops[op] && S.ops[op].relay) || (T && T.variables && !T.features)) return null;
    const pool = {};
    for (const n of KNOWN_TRUE) pool[n] = true;
    for (const t of Object.values(S.templates)) if (t.features) Object.assign(pool, t.features);
    const meta = S.ops[op];
    if (meta && meta.featureSwitches && meta.featureSwitches.length) {
      const out = {};
      for (const n of meta.featureSwitches) out[n] = n in pool ? pool[n] : false;
      return out;
    }
    return pool;
  }
  function buildFieldToggles(op) {
    const T = tplFor(op);
    if (T && T.fieldToggles) return Object.assign({}, T.fieldToggles);
    const meta = S.ops[op];
    if (meta && meta.fieldToggles && meta.fieldToggles.length) return Object.fromEntries(meta.fieldToggles.map((n) => [n, false]));
    return null;
  }
  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function xerr(code, msg, extra) { const e = new Error(msg); e.code = code; return Object.assign(e, extra || {}); }

  async function gql(op, variables, mutationId) {
    const until = resumeAt();
    if (until > Date.now()) throw xerr('rate', 'X rate limit reached. Try again after ' + new Date(until).toLocaleTimeString(), {reset:until});
    const qid = mutationId || qidOf(op);
    if (!qid) throw xerr('noop', `X API operation ${op} not found`);
    let features = mutationId ? null : buildFeatures(op);
    const fieldToggles = mutationId ? null : buildFieldToggles(op);
    const path = `${S.base || '/i/api/graphql'}/${qid}/${op}`;
    const txPath = path.replace(/^https?:\/\/[^/]+/, '');
    if (mutationId && new URL(path, location.origin).origin !== location.origin) throw Error();
    let useTx = !!mutationId;
    for (let attempt = 0; attempt < (mutationId ? 1 : 2); attempt++) {
      const tpl = tplFor(op) || {};
      const post = !!mutationId || tpl.method === 'POST';
      const qs = new URLSearchParams({ variables: JSON.stringify(variables) });
      if (features) qs.set('features', JSON.stringify(features));
      if (fieldToggles) qs.set('fieldToggles', JSON.stringify(fieldToggles));
      let reqBody;
      if (post) {
        const b = { variables };
        if (features) b.features = features;
        if (fieldToggles) b.fieldToggles = fieldToggles;
        if (mutationId || (tpl.bodyKeys || []).includes('queryId')) b.queryId = qid;
        reqBody = JSON.stringify(b);
      }
      const ct0 = getCookie('ct0');
      const headers = {
        authorization: S.auth || PUBLIC_BEARER,
        'content-type': 'application/json',
        'x-twitter-active-user': 'yes',
        'x-twitter-client-language': S.lang || (navigator.language || 'en').slice(0, 2),
      };
      if (ct0) { headers['x-csrf-token'] = ct0; headers['x-twitter-auth-type'] = S.authType || 'OAuth2Session'; }
      if (useTx) { const tid = await txId(txPath, post ? 'POST' : 'GET'); if (tid) headers['x-client-transaction-id'] = tid; }
      const reqUrl = post ? path : `${path}?${qs}`;
      const t1 = Date.now();
      let res;
      try {
        res = await ORIG_FETCH(reqUrl, {
          method:post ? 'POST' : 'GET', headers, body:reqBody, credentials:'include',
          signal:AbortSignal.timeout(mutationId ? 15000 : 10000)
        });
      }
      catch (e) { warn('network error', op, e); throw e; }
      log('request', op, { attempt, status: res.status, ms: Date.now() - t1, tx: !!headers['x-client-transaction-id'], template: (tpl.sibling ? 'sibling:' + tpl.sibling : (S.templates[op] ? 'own' : 'none')), url: decodeURIComponent(reqUrl).slice(0, 900), body: reqBody ? reqBody.slice(0, 900) : undefined });
      if (!res.ok) { try { const txt = await res.clone().text(); warn('response error', op, res.status, txt.slice(0, 1500)); } catch (_) {} }
      if (res.status === 429) {
        const reset = Number(res.headers.get('x-rate-limit-reset')) * 1000 || Date.now() + 15 * 60e3;
        try { localStorage.setItem(rateKey, String(Math.max(reset + 2000, Date.now() + 5000))); } catch (_) {}
        throw xerr('rate', 'Rate limited by X', { reset });
      }
      if (res.status === 404 && !useTx && attempt === 0) { useTx = true; continue; }
      let body = null;
      try { body = await res.json(); } catch (_) {}
      const msg = body && Array.isArray(body.errors) ? body.errors.map((e) => e.message).join(' | ') : '';
      const miss = /(features|fieldToggles?)\s+cannot be null:\s*([\w\s,]+)/i.exec(msg);
      if (miss && !mutationId && attempt === 0) {
        const isF = /^feature/i.test(miss[1]);
        if (isF && !features) features = {};
        const target = isF ? features : fieldToggles;
        for (const n of miss[2].split(/[\s,]+/).filter(Boolean)) if (target) target[n] = isF;
        continue;
      }
      if (res.status === 401 || res.status === 403) throw xerr('auth', `X refused the request (${res.status}). Make sure you're logged in.`);
      if (!res.ok) { if (res.status === 400 || res.status === 404 || res.status === 422) forgetTemplate(op); }
      if (!res.ok) throw xerr('http', `X returned HTTP ${res.status}${msg ? ': ' + msg : ''}`);
      if (!body || (!body.data && msg)) throw xerr('api', msg || 'Empty response from X');
      return body;
    }
    throw xerr('api', `X kept rejecting ${op} parameters`);
  }

  function userFromPage(sn, since) {
    const lc = sn.toLowerCase();
    for (const p of S.posts.values()) if (p.authorId && (p.authorSn || '').toLowerCase() === lc) return { id: p.authorId, sn: p.authorSn, name: p.authorSn };
    // Fallback: page's own profile requests (made after we started) carry the numeric userId.
    for (const t of Object.values(S.templates)) {
      if (since && !(t.at >= since)) continue;
      const id = t.variables && userIdIn(t.variables);
      if (id && /^\d+$/.test(String(id))) {
        const known = S.usersById.get(String(id));
        if (known) { if (known.sn.toLowerCase() === sn.toLowerCase()) return known; continue; }
        if (route() && route().sn.toLowerCase() === sn.toLowerCase()) return { id: String(id), sn, name: sn };
      }
    }
    return null;
  }
  async function resolveUser(sn, opts) {
    const lc = sn.toLowerCase();
    let lastErr = null;
    for (let i = 0; i < 24; i++) {
      const u = S.users.get(lc);
      if (u) return u;
      if (opts?.owner && !alive(opts.owner)) return null;
      if (i === 2) {
        try {
          if (!qidOf('UserByScreenName')) await Promise.race([ensureOps(), sleep(400)]);
          if (qidOf('UserByScreenName') && !S.users.has(lc)) {
            const tpl = S.templates.UserByScreenName && S.templates.UserByScreenName.variables;
            const vars = tpl ? Object.assign({}, tpl, { screen_name: sn }) : { screen_name: sn, withSafetyModeUserFields: true };
            ingest(await gql('UserByScreenName', vars));
          }
        } catch (e) { lastErr = e; log('UserByScreenName failed', e); if (e.code === 'rate' || e.code === 'auth') throw e; }
      }
      if (i > 1) { const pu = userFromPage(sn, opts && opts.since); if (pu) return pu; }
      await sleep(250);
    }
    if (lastErr) log('resolve error', lastErr);
    return S.users.get(lc) || userFromPage(sn, opts && opts.since);
  }
  function pickOps() {
    const names = new Set([...Object.keys(S.ops), ...Object.keys(S.templates)]);
    const isQuery = (n) => ((S.ops[n] && S.ops[n].type) || 'query') === 'query' && qidOf(n);
    const bad = /Upload|Delete|Count|Setting|Mutation|Highlight|Preference|Badge|Sidebar|Education|Pagination|Fragment|Refetch|Subscription|Liked|Likes|Bookmark/i;
    const media = [...names].filter((n) => /^(User|Profile)\w*(Media|Photo|Video)\w*$/i.test(n) && !bad.test(n) && isQuery(n));
    const score = (n) => (S.templates[n] ? 0 : 10) + (/^UserMedia$/.test(n) ? 0 : /Timeline/i.test(n) ? 1 : 3);
    media.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
    const list = media.slice(0, 3);
    const live = [...names].filter((n) => /^(User|Profile)\w*Live\w*$/i.test(n) && !bad.test(n) && isQuery(n));
    if (live.length) list.push(live[0]);
    if (CFG.scanPostsForLivestreams && !live.length && gallery?.filter === 'live') {
      const posts = [...names].filter((n) => /^(User|Profile)\w*(Tweets?|Posts?)(Timeline)?(Query)?$/i.test(n) && !/Repl|Like|Bookmark|Media|Photo|Video|Count|Highlight|Pin/i.test(n) && !bad.test(n) && isQuery(n));
      posts.sort((a, b) => (S.templates[a] ? 0 : 1) - (S.templates[b] ? 0 : 1) || (a === 'UserTweets' ? -1 : b === 'UserTweets' ? 1 : a.length - b.length));
      if (posts.length) list.push(posts[0]);
    }
    return list;
  }
  function buildVars(op, userId, cursor, sn) {
    const T = tplFor(op);
    const tpl = T && T.variables;
    let v;
    if (tpl && (USER_KEYS.some((k) => k in tpl) || SN_KEYS.some((k) => k in tpl))) {
      v = JSON.parse(JSON.stringify(tpl));
      for (const k of USER_KEYS) if (k in v) v[k] = userId;
      if (sn) for (const k of SN_KEYS) if (k in v) v[k] = sn;
    } else if (tpl && (S.ops[op] && S.ops[op].relay || !S.ops[op])) {
      v = JSON.parse(JSON.stringify(tpl)); v.userId = userId;
    } else v = { userId, count: 20, includePromotedContent: false, withClientEventToken: false, withBirdwatchNotes: false, withVoice: true, withV2Timeline: true };
    const relayPaging = 'first' in v || 'after' in v;
    if (relayPaging) v.first = Math.min(Number(v.first) || 18, 18);
    else v.count = Math.min(Number(v.count) || 18, 18);
    if ('includePromotedContent' in v) v.includePromotedContent = false;
    delete v.cursor; if (relayPaging) delete v.after;
    if (cursor) { if (relayPaging) v.after = cursor; else v.cursor = cursor; }
    return v;
  }

  // -------------------------------------------------------------- DOM utils
  const SVGNS = 'http://www.w3.org/2000/svg';
  const ICON = {
    back: 'M7.414 13l5.043 5.04-1.414 1.42L3.586 12l7.457-7.46 1.414 1.42L7.414 11H21v2H7.414z',
    play: 'M8 5v14l11-7z',
    multi: 'M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H8V4h12v12z',
    close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    prev: 'M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z',
    next: 'M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
    live: 'M12 9a3 3 0 100 6 3 3 0 000-6zM6.34 6.34l-1.41-1.41A9.97 9.97 0 002 12c0 2.76 1.12 5.26 2.93 7.07l1.41-1.41A7.97 7.97 0 014 12c0-2.21.9-4.21 2.34-5.66zm11.32 0A7.97 7.97 0 0120 12c0 2.21-.9 4.21-2.34 5.66l1.41 1.41A9.97 9.97 0 0022 12c0-2.76-1.12-5.26-2.93-7.07l-1.41 1.41z',
  };
  function svg(d) {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', 'currentColor');
    s.appendChild(p);
    return s;
  }
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
    return el;
  }
  function sized(url, name) {
    if (!url) return url;
    const m = /^(https:\/\/pbs\.twimg\.com\/[^?]+)\.(jpe?g|png|webp)(\?.*)?$/i.exec(url);
    if (!m) return url;
    const fmt = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase();
    return `${m[1]}?format=${fmt}&name=${name}`;
  }
  function fmtDur(ms) {
    let s = Math.round((ms || 0) / 1000);
    const hh = Math.floor(s / 3600); s -= hh * 3600;
    const mm = Math.floor(s / 60); const ss = s - mm * 60;
    return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
  }
  function fmtDate(d) {
    try { return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (_) { return ''; }
  }
  function applyTheme(root) {
    let bg = 'rgb(255, 255, 255)';
    try { const c = getComputedStyle(document.body).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) bg = c; } catch (_) {}
    const n = (bg.match(/[\d.]+/g) || [255, 255, 255]).map(Number);
    const dark = (0.2126 * n[0] + 0.7152 * n[1] + 0.0722 * n[2]) / 255 < 0.5;
    const set = (k, v) => root.style.setProperty(k, v);
    set('--xmr-bg', `rgb(${n[0]}, ${n[1]}, ${n[2]})`);
    set('--xmr-head-bg', `rgba(${n[0]}, ${n[1]}, ${n[2]}, 0.85)`);
    set('--xmr-fg', dark ? '#e7e9ea' : '#0f1419');
    root.dataset.theme = dark ? 'dark' : 'light';
    set('--xmr-muted', dark ? '#99a5b1' : '#566572');
    set('--xmr-border', dark ? '#2f3336' : '#eff3f4');
    set('--xmr-border-strong', dark ? '#536471' : '#cfd9de');
    set('--xmr-hover', dark ? 'rgba(231,233,234,0.1)' : 'rgba(15,20,25,0.1)');
  }

  // ---------------------------------------------------------------- gallery
  let gallery = null;
  const FILTERS = [['all', 'All'], ['photo', 'Photos'], ['video', 'Videos'], ['gif', 'GIFs'], ['live', 'Livestreams']];
  const alive = (g) => g && g.active && gallery === g;

  function postFiles(g, p) {
    const creator = p.authorSn || g.sn;
    let date = Date.parse(p.date);
    if (!Number.isFinite(date) && /^\d{15,20}$/.test(p.id))
      date = Number(BigInt(p.id) >> 22n) + 1288834974657;
    if (!Number.isFinite(date) || !/^[\w]{1,30}$/.test(creator)) return [];
    const base = creator + '-' + new Date(date).toISOString().slice(0, 10);
    const files = [];
    const seen = new Set();
    p.media.forEach((m, index) => {
      if (!m) return;
      const photo = m.type === 'photo';
      const url = photo ? sized(m.thumb, 'orig') : m.mp4;
      if (!url || !(photo ? /^https:\/\/pbs\.twimg\.com\/media\//i : /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:\?|$)/i).test(url)) return;
      const identity = url.split('?')[0];
      if (seen.has(identity)) return;
      seen.add(identity);
      files.push({ url, index, type: m.type, base });
    });
    return files;
  }

  const glyphs = {
    all:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    photo:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Z M3 17l5-5 4 4 4-5 5 6 M8 8h.5',
    video:'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Z M10 8.5v7l5.5-3.5Z',
    live:'M12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5 M7.5 7.5a6.4 6.4 0 0 0 0 9 M16.5 7.5a6.4 6.4 0 0 1 0 9 M5 5a10 10 0 0 0 0 14 M19 5a10 10 0 0 1 0 14',
    gif:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Z M9 9H6v6h3v-3H8 M12 9v6 M15 15V9h3 M15 12h2',
    select:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Z M7 12l3.5 3.5L17 9',
    more:'M5 12h.1 M12 12h.1 M19 12h.1',
    debug:'M7 8h10v7a5 5 0 0 1-10 0z M9 8V6a3 3 0 0 1 6 0v2 M3 7l4 4 M17 11l4-4 M3 14h4 M17 14h4 M4 21l4-4 M16 17l4 4 M12 12v7',
    external:'M14 4h6v6 M20 4l-10 10 M10 5H5q-1 0-1 1v13q0 1 1 1h13q1 0 1-1v-5',
    liked:'M12 21 3.7 13C-2 7 6 0 12 6.6 18 0 26 7 20.3 13Z',
    saved:'M6 3h12q1 0 1 1v17l-7-4.5L5 21V4q0-1 1-1Z',
    expand:'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5',
  };
  function glyph(name) {
    const icon = svg(glyphs[name]);
    icon.setAttribute('class','xmr-glyph');
    icon.firstChild.setAttribute('fill','none');
    icon.setAttribute('stroke','currentColor');
    icon.setAttribute('stroke-width',name === 'more' ? '3.5' : '1.8');
    icon.setAttribute('stroke-linecap','round');
    icon.setAttribute('stroke-linejoin','round');
    return icon;
  }

  function selectionBar(g) {
    g.selected = new Set();
    g.selecting = false;
    const all = h('button', { type: 'button', class: 'xmr-btn', text: 'Select all',
      title: 'Select all loaded posts matching this filter', onclick: () => {
        for (const [id, entry] of g.byId) if (eligible(entry).length) g.selected.add(id);
        g.updateSelection();
      } });
    const clear = h('button', { type: 'button', class: 'xmr-btn', text: 'Clear',
      onclick: () => { g.selected.clear(); g.updateSelection(); } });
    const save = h('button', { type: 'button', class: 'xmr-btn xmr-primary', 'aria-live': 'polite' });
    const bar = h('div', { class: 'xmr-batch', hidden: true }, all, clear, save);
    const eligible = entry => entry.files.filter(f => g.filter === 'all' || f.type === g.filter);
    g.updateSelection = () => {
      bar.hidden = !g.selecting;
      g.selectBtn.lastChild.textContent = g.selecting ? 'Cancel' : 'Select';
      g.selectBtn.setAttribute('aria-pressed', String(g.selecting));
      g.root.classList.toggle('xmr-selecting', g.selecting);
      const jobs = [], counts = new Map();
      let available = 0;
      for (const [id, entry] of g.byId) {
        const files = eligible(entry);
        if (files.length) available++;
        const selected = g.selected.has(id);
        entry.tile.classList.toggle('xmr-unavailable', !files.length);
        if (g.selecting) {
          entry.tile.setAttribute('role', 'checkbox');
          entry.tile.setAttribute('aria-checked', String(selected));
          entry.tile.setAttribute('aria-disabled', String(!files.length));
          if (!files.length) entry.tile.title = 'No downloadable file for this filter';
          else entry.tile.removeAttribute('title');
        } else {
          for (const key of ['role', 'aria-checked', 'aria-disabled', 'title']) entry.tile.removeAttribute(key);
        }
      }
      for (const p of g.order) if (g.selected.has(p.id)) {
        for (const f of eligible(g.byId.get(p.id))) {
          const key = f.base.toLowerCase();
          const number = (counts.get(key) || 0) + 1;
          counts.set(key, number);
          jobs.push({url: f.url, stem: f.base + '-' + number});
        }
      }
      all.disabled = available === g.selected.size;
      clear.disabled = !g.selected.size;
      if (!save.dataset.busy) {
        save.textContent = available ? 'Download (' + jobs.length + ')' : 'No files';
        save.disabled = !jobs.length;
        save.dataset.xmrFiles = JSON.stringify(jobs);
      }
    };
    save.addEventListener('xmr-finished', g.updateSelection);
    g.selectBtn = h('button', { class: 'xmr-btn', type: 'button', text: 'Select', 'aria-pressed': 'false',
      title: 'Select posts for batch download', onclick: () => {
        g.selecting = !g.selecting;
        g.selected.clear();
        g.updateSelection();
      } });
    g.selectBtn.prepend(glyph('select'));
    return bar;
  }

  const originalKey = 'xmrOriginalPostsOnly';
  function originalsToggle(g) {
    g.originals = false;
    try { g.originals = localStorage.getItem(originalKey) === '1'; } catch (_) {}
    const button = h('button', { type: 'button', class: 'xmr-originals', role: 'switch',
      'aria-checked': String(g.originals), text: 'Original posts only',
      title: 'Hide replies, reposts, quote posts and media from other accounts',
      onclick: () => {
        g.originals = !g.originals;
        button.setAttribute('aria-checked', String(g.originals));
        try { localStorage.setItem(originalKey, g.originals ? '1' : '0'); } catch (_) {}
        g.selected.clear();
        g.emptyPages = 0;
        g.scroll.scrollTop = 0;
        rebuildGallery(g);
        if (g.user) refreshStatus(g);
      } });
    try { g.nativePhotos = localStorage.getItem('xmrNativePhotos') === '1'; } catch (_) {}
    const photos = h('button', { type:'button', class:'xmr-originals', role:'switch',
      'aria-checked':String(!!g.nativePhotos), text:'X photo viewer',
      title:'Open photos directly in X’s photo popup in this tab',
      onclick:() => {
        g.nativePhotos = !g.nativePhotos;
        photos.setAttribute('aria-checked', String(g.nativePhotos));
        try { localStorage.setItem('xmrNativePhotos', g.nativePhotos ? '1' : '0'); } catch (_) {}
      } });
    return h('div', { class: 'xmr-options' }, button, photos);
  }

  // Rebuild from the cached posts so filters, counts, viewer navigation and
  // batch downloads all use one set of posts, including after a filter change.
  function rebuildGallery(g) {
    g.recheck = false;
    if (!g.user) return;
    if (LB.g === g && LB.el?.isConnected && g.originals && LB.items.some(item => !isOriginal(g, item.p))) closeLightbox();
    g.thumbs.disconnect();
    g.grid.replaceChildren();
    g.order.length = 0;
    g.byId.clear();
    for (const key of Object.keys(g.counts)) g.counts[key] = 0;
    for (const id of g.selected) if (g.originals && !isOriginal(g, S.posts.get(id))) g.selected.delete(id);
    addPosts(g, S.posts.values(), true);
  }

  function mountGallery(sn) {
    unmountGallery();
    log('mount gallery', sn);
    const g = { sn, lc: sn.toLowerCase(), started: Date.now(), active: true, user: null, sources: [], order: [], byId: new Map(),
      filter: 'all', loading: false, emptyPages: 0, pausedUntil: 0, counts: { all: 0, photo: 0, video: 0, gif: 0, live: 0 } };
    gallery = g;
    g.root = h('div', { class: 'xmr-root', 'data-filter': 'all', role: 'region', 'aria-label': 'Media gallery' });
    g.scroll = h('div', { class: 'xmr-scroll' });
    g.thumbs = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        g.thumbs.unobserve(target);
        target.src = target.dataset.src;
      }
    }, {root:g.scroll, rootMargin:'200px 0px'});
    g.nameEl = h('div', { class: 'xmr-name', text: sn });
    g.subEl = h('div', { class: 'xmr-sub', text: `@${sn} · Media` });
    const back = h('button', { class: 'xmr-icon-btn', type: 'button', title: 'Back to profile', 'aria-label': 'Back to profile', onclick: () => goProfile(g) }, svg(ICON.back));
    const native = h('button', { class: 'xmr-btn', type: 'button', title: "Hide this gallery and show X's own page", text: "X's view",
      onclick: () => { S.nativeHiddenFor = location.pathname; unmountGallery(); } });
    g.chips = {};
    const chipRow = h('div', { class: 'xmr-chips', role: 'toolbar', 'aria-label': 'Filter media' },
      FILTERS.map(([k, label]) => {
        const n = h('span', { class: 'xmr-n', text: '' });
        const b = h('button', { class: 'xmr-chip', type: 'button', 'aria-pressed': k === 'all' ? 'true' : 'false', onclick: () => setFilter(g, k) }, glyph(k), label, n);
        g.chips[k] = { b, n };
        return b;
      }));
    const dbg = h('button', { class: 'xmr-btn', type: 'button', title: 'Save a debug report (.json) to Downloads — upload it to whoever is helping you fix this', text: 'Debug report', onclick: saveReport });
    native.prepend(glyph('all'));
    dbg.prepend(glyph('debug'));
    const more = h('button', {class:'xmr-icon-btn xmr-more', type:'button',
      title:'More options', 'aria-label':'More options', 'aria-expanded':'false'}, glyph('more'));
    const panel = h('div', {class:'xmr-panel', hidden:true}, native, dbg);
    const menu = h('div', {class:'xmr-menu'}, more, panel);
    const toggle = open => {
      panel.hidden = !open;
      more.setAttribute('aria-expanded',String(open));
    };
    more.addEventListener('click', () => toggle(panel.hidden));
    panel.addEventListener('click', () => toggle(false));
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !panel.hidden) {
        e.stopPropagation();
        toggle(false);
        more.focus();
      }
    });
    menu.addEventListener('focusout', e => { if (!menu.contains(e.relatedTarget)) toggle(false); });
    g.dbgBtn = dbg;
    const batch = selectionBar(g);
    const head = h('div', { class: 'xmr-head' }, h('div', { class: 'xmr-top' }, back, h('div', { class: 'xmr-titles' }, g.nameEl, g.subEl), g.selectBtn, menu), chipRow, originalsToggle(g), batch);
    g.grid = h('div', { class: 'xmr-grid' });
    g.foot = h('div', { class: 'xmr-foot', 'aria-live': 'polite' });
    g.scroll.append(head, g.grid, g.foot);
    g.root.append(g.scroll);
    applyTheme(g.root);
    document.body.appendChild(g.root);
    place(g);
    let tmr = 0; g.lastTop = 0;
    g.scroll.addEventListener('scroll', () => {
      const down = g.scroll.scrollTop > g.lastTop;
      g.lastTop = g.scroll.scrollTop;
      if (down && !tmr && !g.loading) tmr = setTimeout(() => { tmr = 0; pump(g); }, 150);
    }, {passive:true});
    start(g).catch((e) => { log(e); setStatus(g, e.message || String(e), { retry: true }); });
  }
  function unmountGallery() {
    closeLightbox();
    if (!gallery) return;
    gallery.active = false;
    gallery.thumbs.disconnect();
    try { gallery.root.remove(); } catch (_) {}
    gallery = null;
  }
  function centreColumn() {
    // The profile tab bar is the most reliable anchor: climb to the widest ancestor that's still a column.
    const tl = document.querySelector('[data-testid="primaryColumn"] [role="tablist"]') || document.querySelector('main [role="tablist"]');
    if (tl) {
      let el = tl;
      while (el.parentElement && el.parentElement !== document.body && el.parentElement.tagName !== 'MAIN' &&
        el.parentElement.getBoundingClientRect().width <= 720) el = el.parentElement;
      if (el.getBoundingClientRect().width >= 250) return el;
    }
    const pc = document.querySelector('[data-testid="primaryColumn"]');
    if (pc && pc.getBoundingClientRect().width >= 250) return pc;
    return null;
  }
  function place(g) {
    const pc = centreColumn();
    const r = pc && pc.getBoundingClientRect();
    let left, width;
    if (r) { left = r.left; width = r.width; }
    else { width = Math.min(600, window.innerWidth); left = (window.innerWidth - width) / 2; }
    g.root.style.left = Math.round(left) + 'px';
    g.root.style.width = Math.round(width) + 'px';
  }
  function goProfile(g) {
    const pc = document.querySelector('[data-testid="primaryColumn"]') || document;
    const link = [...pc.querySelectorAll('a[role="tab"]')].find((a) => (a.getAttribute('href') || '').toLowerCase() === '/' + g.lc);
    unmountGallery();
    S.nativeHiddenFor = location.pathname;
    if (link) link.click(); else location.assign('/' + g.sn);
  }
  function setFilter(g, k) {
    g.filter = k;
    if (g.user && k === 'live') addSources(g);
    if (g.selecting) { g.selected.clear(); g.updateSelection(); }
    g.root.setAttribute('data-filter', k);
    for (const [key, c] of Object.entries(g.chips)) c.b.setAttribute('aria-pressed', key === k ? 'true' : 'false');
    g.emptyPages = 0;
    refreshStatus(g);
    if (!g.counts[k]) pump(g);
  }
  const matches = (p, f) => f === 'all' || p.kinds.includes(f);

  function setStatus(g, text, opts) {
    opts = opts || {};
    g.foot.textContent = '';
    if (opts.spin) g.foot.append(h('div', { class: 'xmr-spin', role: 'progressbar', 'aria-label': 'Loading' }));
    if (text) g.foot.append(h('div', { text }));
    if (opts.more) g.foot.append(h('button', { class: 'xmr-btn xmr-primary', type: 'button', text: 'Load more', onclick: () => { g.emptyPages = 0; pump(g, true); } }));
    if (opts.retry) g.foot.append(h('button', { class: 'xmr-btn xmr-primary', type: 'button', text: 'Retry', onclick: () => { if (g.lastFailed) {
      g.lastFailed.failed = false;
      pump(g, true, g.lastFailed);
    } else start(g).catch(e => setStatus(g, e.message, {retry:true})); } }));
    if (opts.diag || g.sources.some((x) => x.failed)) g.foot.append(h('button', { class: 'xmr-btn', type: 'button', text: 'Save debug report', onclick: saveReport }));
  }
  function refreshStatus(g) {
    if (!alive(g) || g.loading) return;
    if (g.dbgBtn) g.dbgBtn.closest('.xmr-menu').classList.toggle('xmr-warning', g.sources.some(x => x.failed));
    const visible = g.counts[g.filter];
    const live = g.sources.filter((s) => !s.done && !s.failed);
    const failed = g.sources.filter((s) => s.failed);
    if (g.pausedUntil > Date.now()) {
      const t = new Date(g.pausedUntil).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      return setStatus(g, `X rate limit reached. Try again around ${t}.`, { more: true });
    }
    if (g.lastError) {
      return setStatus(g, g.lastError, {retry:true, more:!!live.length});
    }
    if (live.length) {
      return setStatus(g, g.emptyPages ? 'No new matches on this page.' : '', { more: true });
    }
    if (g.sources.length && failed.length === g.sources.length) {
      return setStatus(g, `Couldn't load from X directly (${failed[0].error}). Showing media captured while browsing.`, { retry: true, diag: true });
    }
    if (!g.sources.length) return setStatus(g, "Couldn't detect X's API on this page. Showing media captured while browsing.", { retry: true, diag: true });
    setStatus(g, visible ? `That's everything X returned · ${visible} ${visible === 1 ? 'post' : 'posts'}` : (g.filter === 'all' ? 'No media found.' : 'Nothing in this category.'));
  }

  function makeTile(g, p) {
    const first = p.media[0];
    const href = `/${p.authorSn || g.sn}/status/${p.id}`;
    const photo = first?.type === 'photo';
    const label = p.live && !first ? 'Livestream' : (first ? (first.type === 'photo' ? 'Photo' : first.type === 'gif' ? 'GIF' : 'Video') : 'Media');
    const a = h('a', { class: 'xmr-tile' + (CFG.blurSensitive && p.sensitive ? ' xmr-blur' : ''), href:photo ? href + '/photo/1' : href, target:photo ? '_self' : '_blank', rel:'noopener', 'data-kinds': p.kinds.join(' '), 'data-id': p.id, 'aria-label': `${label}: ${p.text.slice(0, 80)}` });
    const thumb = first ? sized(first.thumb, '360x360') : (p.live && p.live.thumb);
    if (thumb) {
      const img = h('img', { 'data-src':thumb, alt:'', decoding:'async' });
      a.append(img);
      g.thumbs.observe(img);
    }
    else if (first) a.append(h('div', { class: 'xmr-ph' }, svg(ICON.play), h('div', { text: 'Video' })));
    else a.append(h('div', { class: 'xmr-ph' }, svg(ICON.live), h('div', { text: (p.live && p.live.title) || 'Livestream' })));
    if (p.live) {
      const running = p.live.state === 'RUNNING';
      a.append(h('span', { class: 'xmr-badge xmr-tl ' + (running ? 'xmr-live' : 'xmr-live-ended') }, svg(ICON.live), running ? 'LIVE' : 'Livestream'));
    }
    if (first && first.type === 'video') a.append(h('span', { class: 'xmr-badge xmr-bl' }, svg(ICON.play), first.duration ? fmtDur(first.duration) : ''));
    else if (first && first.type === 'gif') a.append(h('span', { class: 'xmr-badge xmr-bl', text: 'GIF' }));
    if (p.media.length > 1) a.append(h('span', { class: 'xmr-badge xmr-tr' }, svg(ICON.multi), String(p.media.length)));
    a.addEventListener('keydown', e => {
      if (g.selecting && e.key === ' ') { e.preventDefault(); a.click(); }
    });
    a.addEventListener('click', (e) => {
      if (g.selecting) {
        e.preventDefault(); e.stopPropagation();
        if (a.getAttribute('aria-disabled') === 'true') return;
        if (g.selected.has(p.id)) g.selected.delete(p.id); else g.selected.add(p.id);
        g.updateSelection();
        return;
      }
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (photo && g.nativePhotos) return openNativePhoto(e, g, p, 0);
      e.preventDefault(); e.stopPropagation();
      openLightbox(g, p);
    });
    return a;
  }
  function addPosts(g, posts, reset = false) {
    if (!g.user) return;
    let added = 0;
    for (const p of posts) {
      if (g.byId.has(p.id) || (g.originals && !isOriginal(g, p))) continue;
      const snOk = (p.authorSn || '').toLowerCase() === g.lc;
      const idOk = p.authorId === g.user.id;
      const ctxOk = p.ctxUserId === g.user.id && (!p.authorId || !p.authorSn || idOk);
      if (!idOk && !snOk && !ctxOk) continue;
      let lo = 0, hi = g.order.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (g.order[mid].big > p.big) lo = mid + 1; else hi = mid; }
      const tile = makeTile(g, p);
      g.grid.insertBefore(tile, g.order[lo] ? g.byId.get(g.order[lo].id).tile : null);
      g.order.splice(lo, 0, p);
      g.byId.set(p.id, { post: p, tile, files: postFiles(g, p) });
      g.counts.all++;
      for (const k of p.kinds) if (k in g.counts) g.counts[k]++;
      added++;
    }
    if (added || reset) {
      if (g.selecting) g.updateSelection();
      for (const [k, c] of Object.entries(g.chips)) c.n.textContent = g.counts[k] ? String(g.counts[k]) : '';
      g.subEl.textContent = `@${g.user.sn} · Media`;
    }
  }

  async function start(g) {
    setStatus(g, 'Finding profile…', { spin: true });
    const discovery = ensureOps();
    let user;
    try {
      user = await resolveUser(g.sn, { since:g.started, owner:g });
    } catch (e) { if (!alive(g)) return; return setStatus(g, e.message, { retry: true, diag: true }); }
    if (!alive(g)) return;
    if (!user) {
      if (DEBUG) window.__xmrDiag();
      return setStatus(g, `Couldn't identify @${g.sn}'s account. X may have changed its API.`, { retry: true, diag: true });
    }
    g.user = user;
    g.nameEl.textContent = user.name;
    g.subEl.textContent = `@${user.sn} · Media`;
    addPosts(g, [...S.posts.values()]);
    setStatus(g, 'Loading media…', { spin: true });
    // Start with whatever lists we already know (captured / remembered); discover the rest in the background.
    if (!pickOps().length) { await discovery; if (!alive(g)) return; }
    await addSources(g);
    discovery.then(() => {
      if (alive(g)) addSources(g);
    }).catch(e => warn('background discovery failed', e));
  }
  async function addSources(g) {
    const have = new Set(g.sources.map((x) => x.op));
    const fresh = pickOps().filter((op) => !have.has(op)).map((op) => ({ op, cursor: nativePages.get(op + ':' + g.user.id) || null, done: false, failed: false, frontier: null, empty: 0, error: '' }));
    if (!fresh.length) { if (!g.sources.length) refreshStatus(g); return; }
    g.sources.push(...fresh);
    log('sources', g.sources.map((x) => x.op), 'user', g.user);
    if (!g.startedPaging && !g.order.length) await pump(g, true);
    else refreshStatus(g);
  }
  function pickSource(g) {
    const c = g.sources.filter((s) => !s.done && !s.failed);
    if (!c.length) return null;
    const preferred = {live:/Live|Tweets|Posts/i, video:/Video/i, gif:/Video/i, photo:/Photo/i}[g.filter];
    if (preferred) {
      const match = c.find(s => preferred.test(s.op));
      if (match) return match;
    }
    // Continue a combined timeline when available. Starting separate photo
    // and video feeds first would replay the same posts on successive scrolls.
    const combined = c.find(s => s.op === 'UserMedia' && s.cursor);
    if (combined && g.filter === 'all') return combined;
    const fresh = c.find(s => s.frontier === null && !/Live/i.test(s.op)) ||
      c.find(s => s.frontier === null);
    if (fresh) return fresh;
    return c.reduce((a, b) => (b.frontier > a.frontier ? b : a));
  }
  const nearBottom = (g) => g.scroll.scrollHeight - g.scroll.scrollTop - g.scroll.clientHeight < 360;
  const visibleCount = (g) => g.counts[g.filter];

  // Each scroll near the end can request one page. No idle paging, even
  // when a restrictive filter returns nothing or a limit expires.
  let nextPageAt = 0;
  const rateKey = 'xmr:resumeAt';
  function resumeAt() {
    try { return Number(localStorage.getItem(rateKey)) || 0; } catch (_) { return 0; }
  }
  async function pump(g, force, retry) {
    if (!alive(g) || g.photo || g.loading || !g.user || (!force && !nearBottom(g))) return;
    g.pausedUntil = Math.max(g.pausedUntil, resumeAt());
    if (g.pausedUntil > Date.now()) return refreshStatus(g);
    const src = retry || pickSource(g);
    if (!src) return refreshStatus(g);
    const initial = !g.startedPaging;
    g.lastError = g.lastFailed = null;
    g.startedPaging = g.loading = true;
    try {
      setStatus(g, '', {spin:true});
      if (nextPageAt > Date.now()) await sleep(nextPageAt - Date.now());
      if (!alive(g) || g.photo || (!force && !nearBottom(g))) return;
      if ((g.pausedUntil = resumeAt()) > Date.now()) return;
      nextPageAt = Date.now() + CFG.requestDelayMs;
      const before = visibleCount(g);
      const ok = await loadPage(g, src);
      // One alternate source for an empty initial gallery, never a retry
      // loop on scroll, user filters, auth errors, or rate limits.
      if (initial && alive(g) && !g.order.length && !retry && !g.pausedUntil && !g.lastError && ok && src.done) {
        const other = pickSource(g);
        if (other) {
          await sleep(CFG.requestDelayMs);
          if (alive(g) && !g.order.length && resumeAt() <= Date.now()) {
            nextPageAt = Date.now() + CFG.requestDelayMs;
            await loadPage(g, other);
          }
        }
      }
      g.emptyPages = visibleCount(g) > before ? 0 : 1;
    } finally {
      if (alive(g)) { g.loading = false; refreshStatus(g); }
    }
  }
  async function loadPage(g, src) {
    src.started = true;
    try {
      const data = await gql(src.op, buildVars(src.op, g.user.id, src.cursor, g.user.sn || g.sn));
      if (!alive(g)) return false;
      keepSample(src.op, data);
      const r = ingest(data, { op: src.op, userId: g.user.id });
      const own = r.tweets.filter((t) => t.authorId === g.user.id);
      const ids = (own.length ? own : r.tweets).map((t) => BigInt(t.id));
      if (ids.length) {
        const mn = ids.reduce((a, b) => (a < b ? a : b));
        if (src.frontier === null || mn < src.frontier) src.frontier = mn;
      } else if (src.frontier === null) src.frontier = 0n;
      if (!r.tweets.length) src.empty++; else src.empty = 0;
      if (r.terminated || !r.cursor || r.cursor === src.cursor || src.empty >= 2) src.done = true;
      src.cursor = r.cursor;
      log(src.op, 'page', r.tweets.length, 'tweets', r.newPosts.length, 'new media posts', src.done ? '(done)' : '');
      return true;
    } catch (e) {
      warn(src.op, 'failed', e);
      if (e.code === 'rate') {
        g.pausedUntil = Math.max(resumeAt(), e.reset);
        return false;
      }
      src.failed = true;
      src.error = e.message || String(e);
      g.lastFailed = src;
      g.lastError = 'Could not load more media. ' + src.error;
      return false;
    }
  }

  // --------------------------------------------------------------- lightbox
  const LB = { el: null, stage: null, cap: null, items: [], i: 0, onKey: null };
  // Ask the current X router to open the indexed media route. Keep our
  // gallery mounted behind the native overlay so Back needs no new requests.
  function openNativePhoto(e, g, post, index) {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!alive(g) || g.photo) return;
    const path = '/' + (post.authorSn || g.sn) + '/status/' + post.id + '/photo/' + (index + 1);
    const photo = g.photo = {post, index, returnUrl:location.href, top:g.scroll.scrollTop,
      deadline:Date.now()+6500, shown:false};
    closeLightbox();
    const native = [...document.querySelectorAll('a[href*="/photo/"]')].find(a =>
      !a.closest('.xmr-root,.xmr-lb') && a.origin === location.origin && a.pathname === path && !a.target);
    if (native) {
      // Allow X's own click handler, without following an unhandled link.
      window.addEventListener('click', ev => {
        if (ev.composedPath().includes(native)) ev.preventDefault();
      }, {once:true});
      native.click();
    }
    if (location.href === photo.returnUrl) {
      history.pushState({...history.state, key:Math.random().toString(36).slice(2,10)}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));
    }
    if (!alive(g)) return;
    g.root.style.visibility = 'hidden';
    g.root.inert = true;
    tick();
  }
  function handlePhoto(g) {
    const state = g.photo;
    const dialog = document.querySelector('[role="dialog"]:not(.xmr-lb), [aria-modal="true"]:not(.xmr-lb)');
    const onPhoto = /\/status\/\d+\/photo\/\d+\/?$/.test(location.pathname);
    const onPost = location.pathname.endsWith('/status/' + state.post.id);
    if (onPhoto && dialog) { state.shown = true; return true; }
    if (onPhoto && !state.shown && Date.now() < state.deadline) return true;
    const failed = !state.shown && (onPhoto || onPost);
    g.photo = null;
    if (onPhoto || onPost) {
      history.replaceState(history.state, '', state.returnUrl);
      window.dispatchEvent(new PopStateEvent('popstate',{state:history.state}));
    }
    g.root.style.visibility = '';
    g.root.inert = false;
    g.lastTop = g.scroll.scrollTop = state.top;
    if (failed) {
      openLightbox(g, state.post);
      const n = LB.items.findIndex(item => item.p === state.post && item.index === state.index);
      if (n >= 0 && n !== LB.i) { LB.i = n; lbRender(); }
      LB.cap.querySelector('.xmr-action-msg').textContent = 'X’s viewer didn’t open. Showing the photo here.';
    }
    return false;
  }
  function openLightbox(g, post) {
    const items = [];
    for (const p of g.order) {
      if (!matches(p, g.filter) && p !== post) continue;
      p.media.forEach((m, index) => items.push({ p, m, index }));
      if (p.live) items.push({ p, live: p.live });
    }
    LB.items = items;
    LB.g = g;
    LB.i = Math.max(0, items.findIndex((x) => x.p === post));
    if (!LB.el) {
      LB.stage = h('div', { class: 'xmr-lb-stage' });
      LB.prev = h('button', { class: 'xmr-icon-btn xmr-lb-prev', type: 'button', 'aria-label': 'Previous', onclick: () => lbGo(-1) }, svg(ICON.prev));
      LB.next = h('button', { class: 'xmr-icon-btn xmr-lb-next', type: 'button', 'aria-label': 'Next', onclick: () => lbGo(1) }, svg(ICON.next));
      LB.stage.append(LB.prev, LB.next);
      LB.cap = h('div', { class: 'xmr-lb-cap' });
      LB.count = h('div',{class:'xmr-position','aria-live':'polite'});
      LB.el = h('dialog', { class: 'xmr-lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Media viewer' },
        h('button', { class: 'xmr-icon-btn xmr-lb-close', type: 'button', 'aria-label': 'Close', onclick: closeLightbox }, svg(ICON.close)),
        LB.count, LB.stage, LB.cap);
      LB.stage.addEventListener('click', (e) => { if (e.target === LB.stage) closeLightbox(); });
      LB.onKey = (e) => {
        if (!LB.el || !LB.el.isConnected) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') lbGo(-1);
        else if (e.key === 'ArrowRight') lbGo(1);
        else return;
        e.preventDefault(); e.stopPropagation();
      };
    }
    document.body.appendChild(LB.el);
    LB.el.showModal();
    window.addEventListener('keydown', LB.onKey, true);
    lbRender();
    LB.el.querySelector('.xmr-lb-close').focus();
  }
  function closeLightbox() {
    if (!LB.el || !LB.el.isConnected) return;
    LB.stage.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch (_) {} });
    LB.el.close();
    LB.el.remove();
    window.removeEventListener('keydown', LB.onKey, true);
  }
  function lbGo(d) {
    const n = LB.i + d;
    if (n < 0 || n >= LB.items.length) return;

    LB.i = n;
    lbRender();
  }
  function caption(text) {
    const box = h('div', {class:'xmr-lb-text'});
    let start = 0;
    for (const match of text.matchAll(/(?<![\w@./])@([a-zA-Z0-9_]{1,15})(?!\w)/g)) {
      box.append(text.slice(start, match.index), h('a', {href:'/' + match[1],
        target:'_blank', rel:'noopener', text:match[0]}));
      start = match.index + match[0].length;
    }
    box.append(text.slice(start));
    return box;
  }

  // Account changes require a real click and an exact operation from X.
  // Never guess a mutation ID, retry a write, or assume a 200 means success.
  function reaction(p, key, label, active, create, remove, status) {
    const pending = key + 'Busy';
    const button = h('button', {type:'button', class:'xmr-btn xmr-react', 'data-action':key});
    function paint() {
      button.disabled = !!p[pending];
      button.setAttribute('aria-label', p[pending] ? 'Updating' : p[key] ? active : label);
      button.replaceChildren(glyph(key));
      button.setAttribute('aria-pressed',String(!!p[key]));
      button.title = p[key] ? (key === 'liked' ? 'Unlike' : 'Remove bookmark') : label;
    }
    paint();
    button.addEventListener('click', async event => {
      if (!event.isTrusted || p[pending] || !button.isConnected) return;
      const op = p[key] ? remove : create;
      p[pending] = true;
      paint();
      status.textContent = '';
      try {
        if (!qidOf(op)) await discoverActions();
        if (!button.isConnected) return;
        const spec = S.ops[op];
        const id = S.templates[op]?.method === 'POST' ? S.templates[op].qid :
          spec?.type === 'mutation' && !spec.guessed && !spec.persisted ? spec.qid : null;
        if (!id || !/^[\w-]+$/.test(id) || !/^\d+$/.test(p.id) || resumeAt() > Date.now()) {
          status.textContent = 'Action unavailable here. Use X’s viewer or Open post.';
          return;
        }
        const result = await gql(op, {tweet_id:p.id}, id);
        const field = {FavoriteTweet:'favorite_tweet', UnfavoriteTweet:'unfavorite_tweet',
          CreateBookmark:'tweet_bookmark_put', DeleteBookmark:'tweet_bookmark_delete'}[op];
        if (result.errors?.length || !['Done',true].includes(result.data?.[field])) throw Error();
        p[key] = !p[key];
      } catch (_) {
        status.textContent = 'X didn’t confirm the change. Check the post on X.';
      } finally {
        p[pending] = false;
        paint();
        if (!button.isConnected && LB.el?.isConnected && LB.items[LB.i]?.p === p) {
          const next = LB.cap.querySelector('[data-action="' + key + '"]');
          if (next) {
            next.disabled = false;
            next.setAttribute('aria-label',button.getAttribute('aria-label'));
            next.title = button.title;
            next.setAttribute('aria-pressed',String(!!p[key]));
          }
        }
      }
    });
    return button;
  }
  function lbRender() {
    const it = LB.items[LB.i];
    if (!it) return closeLightbox();
    LB.stage.querySelectorAll('video').forEach((v) => { try { v.pause(); } catch (_) {} });
    [...LB.stage.children].forEach((c) => { if (c !== LB.prev && c !== LB.next) c.remove(); });
    let view;
    const fallback = (m, note) => h('div', { class: 'xmr-lb-live' }, h('img', { src: sized(m.thumb, 'large'), alt: '' }), h('div', { class: 'xmr-lb-note', text: note }));
    if (it.m && it.m.type === 'photo') {
      view = h('img', { src: sized(it.m.thumb, 'large'), alt: it.p.text.slice(0, 200) });
    } else if (it.m) {
      if (it.m.mp4) {
        const gif = it.m.type === 'gif';
        view = h('video', { src: it.m.mp4, poster: sized(it.m.thumb, 'large'), controls: !gif, autoplay: true, playsinline: true, loop: gif, muted: gif, preload: 'auto' });
        if (gif) {
          view.dataset.xmrSilent = '1';
          view.muted = true;
        } else {
          // The isolated audio script restores the shared preference on insertion.
          view.volume = 0.25;
        }
        view.addEventListener('error', () => { if (view.isConnected) view.replaceWith(fallback(it.m, "This video can't play here — use “Open post”.")); });
      } else view = fallback(it.m, 'Video available on the post — use “Open post”.');
    } else {
      const l = it.live;
      const running = l.state === 'RUNNING';
      view = h('div', { class: 'xmr-lb-live' },
        l.thumb ? h('img', { src: l.thumb, alt: '' }) : h('div', { class: 'xmr-ph', style: 'width:320px;height:180px;border-radius:12px' }, svg(ICON.live)),
        l.title ? h('div', { style: 'font-weight:700;font-size:18px;text-align:center', text: l.title }) : null,
        h('a', { class: 'xmr-btn', href: l.url || `/${it.p.authorSn || (LB.g && LB.g.sn) || ''}/status/${it.p.id}`, target: '_blank', rel: 'noopener' }, running ? '● Watch live' : 'Watch livestream'));
    }
    LB.stage.insertBefore(view, LB.next);
    if (view instanceof HTMLVideoElement) view.dispatchEvent(new Event('xmr-video'));
    LB.prev.toggleAttribute('disabled', LB.i === 0);
    LB.next.toggleAttribute('disabled', LB.i >= LB.items.length - 1);
    const p = it.p;
    const sn = p.authorSn || (LB.g && LB.g.sn) || '';
    const file = LB.g.byId.get(p.id)?.files.find(f => f.index === it.index);
    const download = file ? h('button', { type: 'button', class: 'xmr-btn xmr-download',
      text: 'Download', 'aria-live': 'polite', title: file.base + '-' + (file.index + 1),
      'data-xmr-files': JSON.stringify([{url: file.url, stem: file.base + '-' + (file.index + 1)}]) }) : null;
    const status = h('div', {class:'xmr-action-msg', role:'status'});
    const nativePhoto = it.m?.type === 'photo' ? h('a', {class:'xmr-btn xmr-action',
      href:'/' + sn + '/status/' + p.id + '/photo/' + (it.index + 1),
      onclick:e => openNativePhoto(e, LB.g, p, it.index), title:'View photo on X', 'aria-label':'View photo on X'},glyph('expand')) : null;
    LB.count.textContent = (LB.i + 1) + ' / ' + LB.items.length;
    LB.cap.textContent = '';
    LB.cap.append(
      h('div', {class:'xmr-copy'},
        h('div', {class:'xmr-lb-meta'}, h('strong',{text:'@'+sn}), p.date ? ' · ' + fmtDate(p.date) : ''),
        caption(p.text), status),
      h('div', { class: 'xmr-lb-actions' },
        reaction(p, 'liked','Like','Liked','FavoriteTweet','UnfavoriteTweet',status),
        reaction(p, 'saved','Bookmark','Saved','CreateBookmark','DeleteBookmark',status),
        nativePhoto, h('a', { class:'xmr-btn xmr-action', href: `/${sn}/status/${p.id}`, target:'_blank', rel:'noopener', 'aria-label':'Open post', title:'Open post' },glyph('external')), download));
  }

  // ------------------------------------------------- routing / Media tab
  const RESERVED = new Set(['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose', 'login', 'logout',
    'signup', 'tos', 'privacy', 'jobs', 'grok', 'communities', 'bookmarks', 'lists', 'topics', 'account', 'intent', 'share', 'hashtag',
    'premium', 'premium_sign_up', 'jf', 'download', 'about', 'verified-choose', 'chat', 'history']);
  function route() {
    const m = /^\/([A-Za-z0-9_]{1,15})(?:\/([A-Za-z_]+))?\/?$/.exec(location.pathname);
    if (!m || RESERVED.has(m[1].toLowerCase())) return null;
    return { sn: m[1], tab: (m[2] || '').toLowerCase() };
  }
  function injectMediaTab(r) {
    if (!CFG.addMediaTab) return;
    try {
      const pc = document.querySelector('[data-testid="primaryColumn"]') || document.querySelector('main');
      const list = pc && pc.querySelector('[role="tablist"]');
      if (!list) return;
      const lc = r.sn.toLowerCase();
      const tabs = [...list.querySelectorAll('a[role="tab"]')].filter((a) => !a.closest('[data-xmr-tab]'));
      if (!tabs.length || !tabs.some((a) => (a.getAttribute('href') || '').toLowerCase().startsWith('/' + lc))) return;
      const ours = list.querySelector('[data-xmr-tab]');
      const nativeMedia = [...list.querySelectorAll('[role="tab"]')].find(a =>
        !a.closest('[data-xmr-tab]') && (/^media$/i.test(a.getAttribute('aria-label') || '') ||
        /^media$/i.test(a.textContent.trim()) || [...a.querySelectorAll('span')].some(s => /^media$/i.test(s.textContent.trim()))));
      if (nativeMedia) {
        ours?.remove();
        if (!nativeMedia.hasAttribute('data-xmr-native')) {
          nativeMedia.setAttribute('data-xmr-native','1');
          nativeMedia.addEventListener('click', e => {
            if (!/^media$/i.test(nativeMedia.innerText.trim()) || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            const current = route();
            if (!current) return;
            e.preventDefault(); e.stopPropagation();
            S.nativeHiddenFor = null;
            history.pushState(history.state, '', '/' + current.sn + '/media');
            tick();
          },true);
        }
        return;
      }
      if (tabs.some((a) => /\/media\/?$/i.test(a.getAttribute('href') || ''))) { if (ours) ours.remove(); return; }
      if (ours) {
        const a = ours.matches('a') ? ours : ours.querySelector('a');
        if (a && (a.getAttribute('href') || '').toLowerCase() === `/${lc}/media`) return;
        ours.remove();
      }
      const top = (el) => { while (el.parentElement && el.parentElement !== list) el = el.parentElement; return el; };
      const proto = tabs.find((a) => a.getAttribute('aria-selected') !== 'true') || tabs[0];
      const clone = top(proto).cloneNode(true);
      clone.setAttribute('data-xmr-tab', '1');
      const a = clone.matches('a') ? clone : clone.querySelector('a');
      if (!a) return;
      a.setAttribute('href', `/${r.sn}/media`);
      a.setAttribute('aria-selected', 'false');
      a.removeAttribute('data-testid');
      clone.querySelectorAll('svg').forEach((s) => s.remove()); // drop dropdown chevrons from cloned tab
      const leaf = [...a.querySelectorAll('span')].reverse().find((s) => !s.children.length && s.textContent.trim());
      if (leaf) leaf.textContent = 'Media'; else a.textContent = 'Media';
      clone.addEventListener('click', (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); e.stopPropagation();
        S.nativeHiddenFor = null;
        history.pushState(history.state, '', `/${r.sn}/media`);
        tick();
      }, true);
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      const after = tabs.find((t) => /\/(videos|photos)\/?$/i.test(t.getAttribute('href') || '')) ||
        tabs.find((t) => /\/highlights\/?$/i.test(t.getAttribute('href') || ''));
      if (after) top(after).after(clone); else list.append(clone);
    } catch (e) { log('tab inject failed', e); }
  }
  // X reuses article nodes while scrolling. Match the post by permalink on
  // every pass, never by position, display name, or the currently open page.
  // Some profile views render a player from cached data, with only a blob:
  // URL on the video. Check the player's media variants, without fetching a
  // timeline or attempting to download the blob or a streaming playlist.
  const playerCache = new WeakMap();
  function playerMp4(video, id) {
    const direct = /^https:\/\/video\.twimg\.com\/[^?#]+\.mp4(?:\?|$)/i;
    for (const url of [video.currentSrc, video.src, video.querySelector('source')?.src])
      if (direct.test(url)) return url;
    const key = id + ':' + video.poster + ':' + video.currentSrc;
    const prior = playerCache.get(video);
    if (prior?.key === key && (prior.url || prior.until > Date.now())) return prior.url;
    let url = '', best = -1;
    const seen = new Set();
    function variants(obj, depth) {
      if (!obj || typeof obj !== 'object' || depth > 5 || seen.has(obj) ||
          seen.size >= 180 || obj instanceof Node || obj === window) return;
      seen.add(obj);
      const owner = tweetIdOfLoose(obj);
      if (owner && owner !== id) return;
      const rate = Number(obj.bitrate || obj.bit_rate || obj.bitRate || 0);
      for (const k of Object.keys(obj)) {
        if (['children','_owner','ref','return','stateNode','sibling'].includes(k)) continue;
        const val = obj[k];
        if (typeof val === 'string' && direct.test(val) && rate > best) { url = val; best = rate; }
        else if (typeof val === 'object') variants(val, depth + 1);
      }
    }
    try {
      const fiber = Object.keys(video).find(k => k.startsWith('__reactFiber$'));
      let node = video[fiber];
      for (let i = 0; node && i < 20 && !url; i++, node = node.return) {
        if (node.stateNode?.matches?.('article,[role="article"]')) break;
        variants(node.memoizedProps, 0);
      }
    } catch (_) {}
    playerCache.set(video, {key, url, until:Date.now()+5000});
    return url;
  }
  // One lookup per post, shared across recycled feed nodes. Never use a
  // nearby post's media when the requested id wasn't in the response.
  const lookups = new Map();
  async function resolveVideo(id, sn) {
    if (S.posts.get(id)?.media.some(m => m.mp4)) return S.posts.get(id);
    if (lookups.has(id)) return lookups.get(id);
    const task = (async () => {
      if (resumeAt() > Date.now()) throw xerr('rate', 'Rate limited');
      const op = 'TweetResultByRestId';
      if (!qidOf(op)) await discoverActions();
      if (qidOf(op)) {
        const data = await gql(op,{tweetId:id,withCommunity:false,includePromotedContent:false,withVoice:true});
        ingest(data, {op});
      } else {
        const user = S.users.get(sn.toLowerCase()) || userFromPage(sn, 0);
        if (!user || !qidOf('UserVideoTimeline')) return;
        const data = await gql('UserVideoTimeline',buildVars('UserVideoTimeline',user.id,null,sn));
        ingest(data,{op:'UserVideoTimeline',userId:user.id});
      }
      return S.posts.get(id);
    })();
    lookups.set(id,task);
    try { return await task; } finally { lookups.delete(id); }
  }
  function syncPostButtons() {
    for (const article of document.querySelectorAll('article, [role="article"]')) {
      const actions = [...article.querySelectorAll('[data-testid="reply"]')].find(b =>
        b.closest('article,[role="article"]') === article)?.closest('[role="group"]') ||
        [...article.querySelectorAll('[role="group"]')].reverse().find(group =>
          group.closest('article, [role="article"]') === article &&
          group.querySelectorAll('button, [role="button"]').length >= 3);
      const existing = [...article.querySelectorAll('button.xmr-post-save')].find(b =>
        b.closest('article,[role="article"]') === article);
      const links = [...article.querySelectorAll('a[href*="/status/"]')].filter(a =>
        /^\/\w+\/status\/\d+\/?$/.test(a.pathname) &&
        a.closest('article, [role="article"]') === article &&
        !a.closest('[data-testid="quoteTweet"],[role="link"]:not(a)'));
      const link = links.find(a => a.querySelector('time')) || actions?.querySelector('a[href$="/analytics"]') ||
        links[0] || (article === document.querySelector('main article, main [role="article"]') &&
        /^\/\w+\/status\/\d+$/.test(location.pathname) && article.querySelector('time') ? location : null);
      const match = link?.pathname.match(/^\/(\w+)\/status\/(\d+)(?:\/analytics)?\/?$/);
      if (!actions || !match) {
        existing?.remove();
        continue;
      }
      const [, sn, id] = match;
      const post = S.posts.get(id);
      if (existing && existing.parentNode === actions && existing.dataset.post === id &&
          existing.dataset.busy) continue;
      // A restored tab can have photos in the DOM before any response arrives.
      // Only accept photos explicitly linked to this post (exclude quotes).
      const media = post?.media.slice() || [];
      for (const img of article.querySelectorAll('a[href*="/photo/"] img')) {
        const path = img.closest('a')?.pathname || '';
        const n = path.match(/\/status\/(\d+)\/photo\/([1-9]\d?)\/?$/);
        if (n?.[1] !== id || !/^https:\/\/pbs\.twimg\.com\/media\//.test(img.src)) continue;
        const index = Number(n[2]) - 1;
        if (!media[index]) media[index] = {type:'photo', thumb:img.src};
      }
      let unresolved = false;
      if (!media.some(m => m.mp4)) {
        const players = [...article.querySelectorAll('video, [data-testid="videoPlayer"], img[src*="video_thumb/"]')].filter(v =>
          v.closest('article,[role="article"]') === article &&
          !v.closest('[data-testid="quoteTweet"],[role="link"]:not(a)'));
        for (const player of players) {
          if (player.tagName !== 'VIDEO' && players.some(p => p.tagName === 'VIDEO')) continue;
          const mp4 = playerMp4(player, id);
          if (!mp4) { unresolved = true; continue; }
          if (media.some(m => m.mp4 === mp4)) continue;
          const vacant = media.findIndex(m => !m || (m.type !== 'photo' && !m.mp4));
          media[vacant < 0 ? media.length : vacant] = {type:'video',mp4};
        }
      }
      unresolved ||= media.some(m => m.type !== 'photo' && !m.mp4);
      const files = postFiles({sn}, {id, media, authorSn:post?.authorSn, date:post?.date || link.querySelector?.('time')?.dateTime});
      const jobs = files.map(f => ({url:f.url, stem:f.base + '-' + (f.index + 1)}));
      const label = unresolved ? (jobs.length ? 'Download media and find video' : 'Find video download') : jobs.length === 1 ? 'Download media' : 'Download all ' + jobs.length + ' files';
      if (existing && existing.parentNode === actions && existing.dataset.post === id &&
          (jobs.length || unresolved) && existing.title === label && existing.hasAttribute('data-resolve') === unresolved && existing.dataset.xmrFiles === JSON.stringify(jobs)) continue;
      existing?.remove();
      if (!jobs.length && !unresolved) continue;
      const button = h('button', {class:'xmr-post-save', type:'button', title:label,
        'aria-label':label, 'data-post':id,
        'data-xmr-files':JSON.stringify(jobs)},
        svg('M11 3h2v10.17l4.59-4.58L19 10l-7 7-7-7 1.41-1.41L11 13.17V3zM4 16h2v3h12v-3h2v5H4z'),
        h('span', {'role':'status'}));
      if (unresolved) {
        button.setAttribute('data-resolve','');
        // Only look up missing media after an explicit click. The bridge
        // still checks the original trusted event before queuing the files.
        button.addEventListener('xmr-resolve', async () => {
          try {
            delete button.dataset.lookupError;
            const found = await resolveVideo(id,sn);
            if (found?.media.some(m => m.mp4)) {
              const combined = media.slice();
              found.media.forEach((m, i) => { if (m.mp4 || !combined[i]) combined[i] = m; });
              const resolved = postFiles({sn},{...found,media:combined});
              button.dataset.xmrFiles = JSON.stringify(resolved.map(f=>({url:f.url,stem:f.base+'-'+(f.index+1)})));
              button.removeAttribute('data-resolve');
            }
          } catch (error) {
            button.dataset.lookupError = error.code === 'rate' ? 'Rate limited by X' : 'Video lookup failed';
          } finally { button.dispatchEvent(new Event('xmr-resolved')); }
        });
      }
      actions.append(button);
    }
  }

  function tick() {
    if (!document.body) return;
    if (gallery?.photo && handlePhoto(gallery)) return;
    const r = route();
    if (S.nativeHiddenFor && S.nativeHiddenFor !== location.pathname) S.nativeHiddenFor = null;
    let want = null;
    if (r && !S.nativeHiddenFor) {
      if (r.tab === 'media') want = r.sn;
      else if ((r.tab === 'photos' || r.tab === 'videos') &&
        (CFG.takeOverPhotosVideosTabs || (gallery && gallery.lc === r.sn.toLowerCase()))) want = r.sn;
    }
    if (want) {
      if (!gallery || gallery.lc !== want.toLowerCase()) mountGallery(want);
      else place(gallery);
    } else if (gallery) unmountGallery();
    if (r) injectMediaTab(r);
    if (!gallery && !document.hidden) syncPostButtons();
  }
  for (const fn of ['pushState', 'replaceState']) {
    const orig = history[fn];
    history[fn] = function () { const out = orig.apply(this, arguments); setTimeout(tick, 0); return out; };
  }
  window.addEventListener('popstate', () => setTimeout(tick, 0));
  window.addEventListener('resize', () => { if (gallery) place(gallery); });
  setInterval(tick, 400);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick); else tick();

  if (window.__XMR_TEST__) window.__XMR_TEST__.api = { ingest, S, gql, resolveUser, scanText, pickOps, buildVars };
})();
