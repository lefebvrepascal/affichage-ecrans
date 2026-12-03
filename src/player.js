
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const root = $('root');
  const qs = new URLSearchParams(location.search);
  const PREVIEW = qs.get('preview');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };

  /* ---------- Diagnostic : les erreurs sont remontées dans la console d'administration ---------- */
  let lastReport = 0, deviceIdForDiag = '';
  function report(msg) {
    try {
      if (PREVIEW || !deviceIdForDiag || Date.now() - lastReport < 60000) return;
      lastReport = Date.now();
      fetch('/api/diag', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: deviceIdForDiag, msg: String(msg).slice(0, 500), ua: navigator.userAgent }) }).catch(function () {});
    } catch (e) {}
  }
  window.onerror = function (msg, src, line, col) { report(msg + ' (ligne ' + line + ':' + col + ')'); };
  function safe(fn, label) {
    return function () {
      try { return fn.apply(this, arguments); }
      catch (e) { report(label + ' : ' + (e && e.message ? e.message : e)); if (window.console) console.error(e); }
    };
  }

  /* ---------- Identifiant de l'appareil ---------- */
  let deviceId = store.get('sc_device');
  if (!deviceId) {
    deviceId = 'ecr-' + Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
    store.set('sc_device', deviceId);
  }
  deviceIdForDiag = deviceId;

  /* ---------- Plein écran ---------- */
  if (!PREVIEW) document.body.classList.add('kiosk');
  // Plein écran « navigateur » (F11, mode kiosque, appli installée) ou plein écran demandé par la page
  function apiFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement); }
  function isFullscreen() {
    return apiFullscreen() || (window.innerHeight >= screen.height - 2 && window.innerWidth >= screen.width - 2);
  }
  function checkFullscreen() {
    if (PREVIEW) return;
    const fs = isFullscreen();
    if (fs) store.set('sc_fs', '1');
    // l'écran a déjà été en plein écran : on affiche un rappel discret tant qu'il ne l'est plus
    $('fsback').style.display = !fs && store.get('sc_fs') ? 'block' : 'none';
  }
  ['fullscreenchange', 'webkitfullscreenchange', 'MSFullscreenChange', 'resize'].forEach(ev =>
    document.addEventListener(ev, () => setTimeout(checkFullscreen, 300)));
  window.addEventListener('resize', () => setTimeout(checkFullscreen, 300));
  setInterval(checkFullscreen, 5000);

  function goFullscreen() {
    const el = document.documentElement;
    if (apiFullscreen()) return;
    try {
      const r = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen ? el.webkitRequestFullscreen()
        : el.msRequestFullscreen ? el.msRequestFullscreen() : null;
      if (r && r.catch) r.catch(() => {});
    } catch (e) {}
  }
  document.addEventListener('click', goFullscreen);
  document.addEventListener('touchend', goFullscreen);
  // n'importe quelle touche de la télécommande ou du clavier rétablit le plein écran
  document.addEventListener('keydown', e => { if (e.key !== 'Escape' && e.keyCode !== 27) goFullscreen(); });
  setTimeout(() => { $('hint').style.opacity = 0; }, 8000);

  /* ---------- Taille / orientation ---------- */
  let orientation = 0, margin = 0;
  function layout() {
    const k = margin / 100;
    const ox = Math.round(window.innerWidth * k), oy = Math.round(window.innerHeight * k);
    const W = window.innerWidth - 2 * ox, H = window.innerHeight - 2 * oy;
    let w = W, h = H, tf = '';
    if (orientation === 90) { w = H; h = W; tf = 'translate(' + W + 'px,0) rotate(90deg)'; }
    else if (orientation === 270) { w = H; h = W; tf = 'translate(0,' + H + 'px) rotate(-90deg)'; }
    else if (orientation === 180) { tf = 'translate(' + W + 'px,' + H + 'px) rotate(180deg)'; }
    tf = 'translate(' + ox + 'px,' + oy + 'px) ' + tf;
    root.style.width = w + 'px'; root.style.height = h + 'px';
    root.style.webkitTransform = tf; root.style.transform = tf;
    root.style.fontSize = (Math.min(w, h) / 100) + 'px';  // 1em = 1 % du plus petit côté
    setTicker(tickerText, true);
  }
  window.addEventListener('resize', safe(layout, 'mise en page'));

  /* ---------- Outils ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  function youtubeEmbed(url) {
    const m = String(url).match(/(?:youtu\.be\/|v=|embed\/|shorts\/|live\/)([\w-]{11})/);
    if (!m) return url;
    const id = m[1];
    return `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&modestbranding=1&rel=0`;
  }

  /* ---------- Heure de l'établissement ----------
   * Le serveur envoie son heure et le décalage du fuseau de l'établissement : la programmation et
   * l'horloge restent justes même si l'horloge de la TV est fausse. */
  let clockSkew = 0, clockTz = null;
  function schoolTime() {
    if (clockTz === null) {   // pas encore d'heure du serveur : heure locale de l'appareil
      const d = new Date();
      return { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), dow: d.getDay(), h: d.getHours(), mi: d.getMinutes() };
    }
    const d = new Date(Date.now() + clockSkew + clockTz * 60000);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const hhmmNow = t => pad(t.h) + ':' + pad(t.mi);
  const dateLong = t => { const j = JOURS[t.dow]; return j.charAt(0).toUpperCase() + j.slice(1) + ' ' + (t.d === 1 ? '1er' : t.d) + ' ' + MOIS[t.mo - 1] + ' ' + t.y; };

  /* ---------- Horloge (surcouche) ---------- */
  setInterval(() => {
    const t = schoolTime();
    $('clock').textContent = hhmmNow(t);
    document.querySelectorAll('[data-live-clock]').forEach(el => {
      el.querySelector('.t').textContent = hhmmNow(t);
      el.querySelector('.d').textContent = dateLong(t);
    });
  }, 1000);

  /* ---------- Bandeau défilant ---------- */
  let tickerText = '';
  function setTicker(text, force) {
    if (text === tickerText && !force) return;
    tickerText = text || '';
    const t = $('ticker'), span = t.querySelector('span');
    if (!tickerText) { t.style.display = 'none'; return; }
    t.style.display = 'block';
    span.textContent = tickerText;
    span.style.animation = span.style.webkitAnimation = 'none';
    void span.offsetWidth;
    const width = root.offsetWidth, sw = span.offsetWidth;
    const pxPerSec = width / 9;
    const dur = Math.max(10, (width + sw) / pxPerSec);
    let st = document.getElementById('tickStyle');
    if (!st) { st = document.createElement('style'); st.id = 'tickStyle'; document.head.appendChild(st); }
    const from = 'translate(' + width + 'px,0)', to = 'translate(' + (-sw) + 'px,0)';
    st.textContent = '@-webkit-keyframes tick{from{-webkit-transform:' + from + '}to{-webkit-transform:' + to + '}}' +
      '@keyframes tick{from{-webkit-transform:' + from + ';transform:' + from + '}to{-webkit-transform:' + to + ';transform:' + to + '}}';
    span.style.webkitAnimation = 'tick ' + dur + 's linear infinite';
    span.style.animation = 'tick ' + dur + 's linear infinite';
  }

  /* ---------- Lecture ---------- */
  let config = null, items = [], idx = -1, timer = null, sig = '', front = 'A';

  // Cadrage : réglage de l'écran (remplir / étirer) ou, à défaut, celui de chaque contenu
  function screenFill(c) {
    const f = config && config.screen && config.screen.fill;
    if (f === 'cover' || f === 'stretch') return f;
    return c.fit === 'cover' ? 'cover' : 'contain';
  }

  function render(content) {
    const c = content;
    if (c.type === 'image') {
      const pic = document.createElement('div');
      const fill = screenFill(c);
      pic.className = 'pic' + (fill === 'cover' ? ' cover' : fill === 'stretch' ? ' stretch' : '');
      pic.setAttribute('data-src', c.file);
      pic.style.backgroundImage = 'url("' + c.file + '")';
      const probe = new Image();   // détecte une image introuvable pour passer à la suivante
      probe.onerror = () => { clearTimeout(timer); timer = setTimeout(next, 2000); };
      probe.src = c.file;
      return pic;
    }
    if (c.type === 'video') {
      const v = document.createElement('video');
      v.src = videoSrc(c.file); v.autoplay = true; v.playsInline = true; v.muted = c.muted !== false;
      v.setAttribute('playsinline', ''); if (v.muted) v.setAttribute('muted', '');
      const vf = screenFill(c);
      if (vf !== 'contain') v.className = vf;
      return v;
    }
    if (c.type === 'text') {
      const d = document.createElement('div');
      d.className = 'txt';
      d.style.background = c.bg || '#1d3557'; d.style.color = c.fg || '#fff';
      d.innerHTML = `<div class="bar" style="background:${esc(c.accent || '#f4a261')}"></div>` +
        (c.title ? `<h1>${esc(c.title)}</h1>` : '') + (c.body ? `<p>${esc(c.body)}</p>` : '');
      return d;
    }
    if (c.type === 'clock') {
      const d = document.createElement('div');
      d.className = 'clk'; d.setAttribute('data-live-clock', '');
      const now = schoolTime();
      d.innerHTML = `<div class="t">${hhmmNow(now)}</div>
        <div class="d">${dateLong(now)}</div>
        <div class="s">${esc((config && config.settings && config.settings.schoolName) || '')}</div>`;
      return d;
    }
    if (c.type === 'web' || c.type === 'youtube') {
      const f = document.createElement('iframe');
      f.src = c.type === 'youtube' ? youtubeEmbed(c.url) : c.url;
      f.allow = 'autoplay; fullscreen; encrypted-media';
      f.setAttribute('referrerpolicy', 'no-referrer-when-downgrade');
      return f;
    }
    const d = document.createElement('div'); return d;
  }

  /* ---------- Mémoire : libération des médias, cache vidéo, rechargement de sécurité ---------- */
  let bootedAt = Date.now();
  const BUILD = document.documentElement.getAttribute('data-build') || '';
  const RELOAD_EVERY = 6 * 3600 * 1000;          // rechargement préventif toutes les 6 h
  let lastReloadTry = 0;

  // Vide un calque en libérant vraiment les lecteurs vidéo et les pages web (sinon la mémoire s'accumule)
  function releaseLayer(layer) {
    try {
      const vids = layer.getElementsByTagName('video');
      for (let i = vids.length - 1; i >= 0; i--) {
        const v = vids[i];
        try { v.onended = null; v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); } catch (e) {}
      }
      const frs = layer.getElementsByTagName('iframe');
      for (let i = frs.length - 1; i >= 0; i--) { try { frs[i].src = 'about:blank'; } catch (e) {} }
    } catch (e) {}
    layer.innerHTML = '';
  }

  // Les vidéos de la playlist sont téléchargées une seule fois, puis rejouées depuis la mémoire de l'écran
  const VIDEO_CACHE_MAX = 60 * 1024 * 1024;
  const videoCache = {};
  let videoQueue = Promise.resolve();
  function syncVideoCache(list) {
    if (PREVIEW || !window.URL || !URL.createObjectURL) return;
    const keep = {};
    let total = 0;
    list.forEach(it => {
      const c = it.content;
      if (c.type !== 'video' || !c.file || keep[c.file]) return;
      const size = Number(c.size) || 0;
      if (!size || total + size > VIDEO_CACHE_MAX) return;
      total += size; keep[c.file] = true;
    });
    Object.keys(videoCache).forEach(f => {
      if (keep[f]) return;
      if (videoCache[f].url) { try { URL.revokeObjectURL(videoCache[f].url); } catch (e) {} }
      delete videoCache[f];
    });
    Object.keys(keep).forEach(f => {
      if (videoCache[f]) return;
      videoCache[f] = { loading: true };
      videoQueue = videoQueue.then(() => fetch(f).then(r => {
        if (!r.ok) throw new Error('vidéo ' + r.status);
        return r.blob();
      }).then(b => {
        if (videoCache[f]) videoCache[f] = { url: URL.createObjectURL(b) };
      }).catch(() => { delete videoCache[f]; }));
    });
  }
  function videoSrc(file) { const e = videoCache[file]; return e && e.url ? e.url : file; }

  function memoryHigh() {
    try {
      const m = window.performance && performance.memory;
      return !!(m && m.jsHeapSizeLimit && m.usedJSHeapSize > 0.6 * m.jsHeapSizeLimit);
    } catch (e) { return false; }
  }
  // Recharge la page seulement si le serveur répond : sinon l'écran resterait bloqué sur une page d'erreur
  function safeReload() {
    if (PREVIEW || Date.now() - lastReloadTry < 5 * 60 * 1000) return;
    lastReloadTry = Date.now();
    fetch('/?v=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.text() : null).then(html => {
      if (!html) return;                                   // serveur injoignable : on ne touche à rien
      const m = /data-build="([^"]+)"/.exec(html);
      const sameVersion = m && BUILD && m[1] === BUILD;
      // Un rechargement complet ferait sortir du plein écran demandé par la page : si la version
      // n'a pas changé, on remet simplement la diffusion à zéro (même effet sur la mémoire).
      if (sameVersion && apiFullscreen()) softReset();
      else location.reload();
    }).catch(() => {});
  }
  function softReset() {
    bootedAt = Date.now();
    Object.keys(videoCache).forEach(f => {
      if (videoCache[f].url) { try { URL.revokeObjectURL(videoCache[f].url); } catch (e) {} }
      delete videoCache[f];
    });
    releaseLayer($('A')); releaseLayer($('B'));
    sig = '';
    evaluate();
  }

  /* ---------- Mode « en direct » : l'écran signale ce qu'il diffuse quand la mosaïque est ouverte ---------- */
  let itemStartedAt = 0, currentItem = null, liveOffset = 0;
  function liveOn() {
    const l = config && config.live;
    return !!(l && !PREVIEW && Date.now() + liveOffset < l.until);
  }
  function reportNow(item, dur) {
    if (!liveOn()) return;
    const body = { deviceId, elapsed: item ? Date.now() - itemStartedAt : 0, state: item ? 'play' : 'idle' };
    if (item) {
      body.contentId = item.parentId || (item.content && item.content.id) || '';
      body.duration = dur != null ? dur : Number(item.duration) || 0;
      if (item.slide != null) { body.slide = item.slide; body.slides = item.slides; }
      body.index = idx; body.count = items.length;
    }
    try {
      fetch('/api/now', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
    } catch (e) {}
  }

  function showItem(item) {
    clearTimeout(timer);
    const back = front === 'A' ? 'B' : 'A';
    const layerIn = $(back), layerOut = $(front);
    releaseLayer(layerIn);
    const el = render(item.content);
    layerIn.appendChild(el);
    layerIn.classList.add('on'); layerOut.classList.remove('on');
    front = back;
    itemStartedAt = Date.now(); currentItem = item;
    if (item.content.type === 'clock') root.classList.add('full-clock'); else root.classList.remove('full-clock');
    setTimeout(() => { if (front !== layerOut.id) releaseLayer(layerOut); }, 900);

    const dur = Number(item.duration) || 0;
    reportNow(item);
    if (item.content.type === 'video' && !dur) {
      el.onloadedmetadata = () => { if (el.duration && isFinite(el.duration)) reportNow(item, Math.round(el.duration)); };
    }
    if (item.content.type === 'video') {
      // play() ne renvoie pas de promesse sur Internet Explorer 11 et les vieux navigateurs
      const tryPlay = (onFail) => { try { const p = el.play(); if (p && p.catch) p.catch(onFail); } catch (e) { if (onFail) onFail(); } };
      tryPlay(() => { el.muted = true; tryPlay(null); });
      if (dur > 0) timer = setTimeout(next, dur * 1000);
      else {
        el.onended = next;
        el.onerror = () => { timer = setTimeout(next, 2000); };
        timer = setTimeout(next, 3 * 3600 * 1000); // garde-fou
      }
    } else {
      timer = setTimeout(next, Math.max(3, dur || 10) * 1000);
    }
    // préchargement de l'image suivante
    const nxt = items[(idx + 1) % items.length];
    if (nxt && nxt.content.type === 'image') { const i = new Image(); i.src = nxt.content.file; }
  }

  /* ---------- Diffusion du JT (Régie JT) : remplace la playlist tant qu'elle dure ---------- */
  let directUrl = '';
  function directActive() {
    const d = config && config.direct;
    return !!(d && d.url && !PREVIEW && Date.now() + clockSkew < d.until);
  }
  function syncDirect() {
    const el = $('direct');
    if (directActive()) {
      const u = config.direct.url;
      if (directUrl === u) return;
      if (!directUrl) {                       // la playlist s'efface pour laisser place au JT
        clearTimeout(timer); currentItem = null;
        releaseLayer($('A')); releaseLayer($('B')); $('A').classList.remove('on'); $('B').classList.remove('on');
        $('idle').style.display = 'none';
      }
      releaseLayer(el);
      const f = document.createElement('iframe');
      f.src = u; f.allow = 'autoplay; fullscreen';
      f.setAttribute('allowfullscreen', '');
      el.appendChild(f);
      el.style.display = 'block'; $('root').classList.add('direct');
      directUrl = u;
    } else if (directUrl) {                   // fin du JT : reprise de la playlist
      releaseLayer(el); el.style.display = 'none'; $('root').classList.remove('direct');
      directUrl = ''; sig = ''; evaluate();
    }
  }
  setInterval(() => { try { syncDirect(); } catch (e) {} }, 5000);

  function next() {
    clearTimeout(timer);
    if (directUrl) return;
    if (Date.now() - bootedAt > RELOAD_EVERY || memoryHigh()) safeReload();
    if (!items.length) return;
    const prev = idx;
    idx = (idx + 1) % items.length;
    // un seul élément fixe : inutile de le recharger
    if (items.length === 1 && prev === idx && items[0].content.type !== 'video' && $(front).firstChild) {
      timer = setTimeout(next, Math.max(3, Number(items[0].duration) || 10) * 1000);
      return;
    }
    showItem(items[idx]);
  }

  // Priorité : 1) programmation datée du calendrier, 2) créneau hebdomadaire de l'écran, 3) playlist par défaut
  function activePlaylistId(cfg) {
    const t = schoolTime();
    const day = t.dow === 0 ? 7 : t.dow;
    const hm = hhmmNow(t);
    const today = t.y + '-' + pad(t.mo) + '-' + pad(t.d);
    const inWindow = (s, e) => { s = s || '00:00'; e = e || '24:00'; return s <= e ? (hm >= s && hm < e) : (hm >= s || hm < e); };
    const spanDays = ev => (Date.UTC(+ev.to.slice(0, 4), +ev.to.slice(5, 7) - 1, +ev.to.slice(8)) - Date.UTC(+ev.from.slice(0, 4), +ev.from.slice(5, 7) - 1, +ev.from.slice(8))) / 864e5;
    const spanMin = ev => { const a = +ev.start.slice(0, 2) * 60 + +ev.start.slice(3), b = +ev.end.slice(0, 2) * 60 + +ev.end.slice(3); return b > a ? b - a : 1440 - a + b; };
    const evs = (cfg.events || []).filter(ev => cfg.playlists[ev.playlistId] && today >= ev.from && today <= ev.to &&
      (!ev.days || !ev.days.length || ev.days.indexOf(day) !== -1) && inWindow(ev.start, ev.end));
    if (evs.length) {
      // en cas de chevauchement, la programmation la plus courte (la plus précise) l'emporte
      evs.sort((a, b) => spanDays(a) - spanDays(b) || spanMin(a) - spanMin(b) || (b.createdAt || 0) - (a.createdAt || 0));
      return evs[0].playlistId;
    }
    for (const r of (cfg.screen.schedules || [])) {
      if (!cfg.playlists[r.playlistId] || !(r.days || []).includes(day)) continue;
      const inside = r.start <= r.end ? (hm >= r.start && hm < r.end) : (hm >= r.start || hm < r.end);
      if (inside) return r.playlistId;
    }
    return cfg.screen.playlistId;
  }

  function evaluate() {
    if (!config || directUrl) return;
    const pid = activePlaylistId(config);
    const pl = pid && config.playlists[pid];
    const newSig = (pl ? JSON.stringify(pl) : 'none') + '|' + (config.screen.fill || '');
    if (newSig === sig) return;
    sig = newSig;
    // un diaporama est déplié en une suite d'images (durée = durée par diapositive)
    items = [];
    (pl ? pl.items : []).forEach(it => {
      if (it.content.type === 'slides') (it.content.slides || []).forEach((f, i) => items.push({ duration: it.duration,
        content: { type: 'image', file: f, fit: it.content.fit }, parentId: it.content.id, slide: i, slides: it.content.slides.length }));
      else items.push(it);
    });
    syncVideoCache(items);
    idx = -1;
    clearTimeout(timer);
    if (!items.length) {
      currentItem = null; reportNow(null);
      releaseLayer($('A')); releaseLayer($('B')); $('A').classList.remove('on'); $('B').classList.remove('on');
      $('idle').querySelector('.n').textContent = config.screen.name || 'Écran';
      $('idle').style.display = 'flex';
    } else {
      $('idle').style.display = 'none';
      next();
    }
  }
  evaluate = safe(evaluate, 'programmation');
  next = safe(next, 'lecture');
  setInterval(evaluate, 15000);

  function applyConfig(cfg) {
    const wasLive = liveOn();
    config = cfg;
    if (cfg.live && cfg.live.now) liveOffset = cfg.live.now - Date.now();
    if (cfg.clock && cfg.clock.now) { clockSkew = cfg.clock.now - Date.now(); clockTz = Number(cfg.clock.tz) || 0; }
    $('pair').style.display = 'none';
    if ((cfg.screen.orientation || 0) !== orientation || (cfg.screen.margin || 0) !== margin) {
      orientation = cfg.screen.orientation || 0; margin = cfg.screen.margin || 0; layout();
    }
    $('clock').style.display = cfg.screen.showClock ? 'block' : 'none';
    setTicker(cfg.screen.ticker);
    showAlert(cfg.alert);
    syncDirect();
    document.title = (cfg.screen.name || 'Écran') + ' – Affichage';
    evaluate();
    if (!wasLive && liveOn()) reportNow(currentItem);   // la mosaïque vient de s'ouvrir : signaler tout de suite
  }

  function showAlert(a) {
    const el = $('alert');
    if (!a) { el.style.display = 'none'; return; }
    el.className = a.level === 'info' ? 'info' : 'urgence';
    el.querySelector('h1').textContent = a.title || '';
    el.querySelector('p').textContent = a.message || '';
    el.style.display = 'flex';
  }
  applyConfig = safe(applyConfig, 'configuration');

  /* ---------- Mode aperçu (depuis la console) ---------- */
  if (PREVIEW) {
    layout();
    fetch('/api/preview/' + encodeURIComponent(PREVIEW) + '?token=' + encodeURIComponent(qs.get('token') || ''))
      .then(r => r.json())
      .then(function (d) {
        if (!d.playlists) throw new Error(d.error || 'Aperçu impossible');
        applyConfig({ screen: { id: 'apercu', name: 'Aperçu', playlistId: PREVIEW, schedules: [], orientation: 0, ticker: '', showClock: false },
          playlists: d.playlists, settings: d.settings, alert: null });
      })
      .catch(e => { $('idle').style.display = 'flex'; $('idle').querySelector('.n').textContent = e.message; });
    return;
  }

  /* ---------- Connexion au serveur ---------- */
  layout();
  $('pair').querySelector('.url').textContent = location.host + '/admin';
  let lastCfgStr = '';
  try {
    lastCfgStr = store.get('sc_config') || '';
    const cached = JSON.parse(lastCfgStr || 'null');
    if (cached && cached.type === 'config') { delete cached.live; delete cached.clock; applyConfig(cached); }   // reprise immédiate, même hors ligne
  } catch (e) {}

  let paired = !!config, lastHello = 0;

  function showPair(code) {
    config = null; sig = ''; items = []; clearTimeout(timer); lastCfgStr = ''; store.set('sc_config', '');
    releaseLayer($('A')); releaseLayer($('B'));
    $('alert').style.display = 'none'; $('idle').style.display = 'none';
    $('pair').querySelector('.code').textContent = code || '····';
    $('pair').style.display = 'flex';
  }

  function runCmd(cmd) {
    const last = store.get('sc_cmd');
    if (last === null) { store.set('sc_cmd', cmd ? cmd.id : '-'); return; }   // premier démarrage : on n'exécute rien d'ancien
    if (!cmd || last === cmd.id) return;
    store.set('sc_cmd', cmd.id);
    if (Date.now() - cmd.at > 3 * 60 * 1000) return;                         // commande trop ancienne
    if (cmd.cmd === 'reload') { lastReloadTry = 0; safeReload(); }
    if (cmd.cmd === 'identify') {
      const id = $('ident'); id.querySelector('div').textContent = (config && config.screen.name) || 'Écran';
      id.style.display = 'flex'; setTimeout(() => { id.style.display = 'none'; }, 6000);
    }
  }

  function hello() {
    return fetch('/api/hello', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, ua: navigator.userAgent, res: screen.width + '×' + screen.height })
    }).then(r => {
      if (!r.ok) throw new Error('hello ' + r.status);
      lastHello = Date.now();
      return r.json();
    });
  }

  function pollConfig() {
    return fetch('/api/config/' + deviceId).then(r => {
      if (!r.ok) throw new Error('config ' + r.status);
      return r.text();
    }).then(text => {
      const m = JSON.parse(text);
      if (m.type === 'unpaired') { paired = false; return; }
      if (text !== lastCfgStr) { lastCfgStr = text; store.set('sc_config', text); applyConfig(m); }
      runCmd(m.screen.cmd);
    });
  }

  // Boucle principale : appairage toutes les 5 s, puis configuration toutes les 10 s
  // (servie par le cache du CDN) et signe de vie toutes les 5 min.
  function tick() {
    let wait = 10000;
    let p = Promise.resolve();
    if (!paired || Date.now() - lastHello > 5 * 60 * 1000) {
      p = p.then(hello).then(d => {
        if (!d.paired) {
          paired = false; wait = 5000;
          if ($('pair').style.display !== 'flex' || $('pair').querySelector('.code').textContent !== d.code) showPair(d.code);
        } else paired = true;
      });
    }
    p.then(() => { if (paired) return pollConfig(); })
      .then(() => { if (!paired) wait = 5000; $('net').style.display = 'none'; },
            e => { $('net').style.display = 'block'; wait = 15000; if (e && !/^(hello|config) /.test(e.message || '')) report('réseau : ' + (e.message || e)); })
      .then(() => { setTimeout(tick, wait); });
  }
  tick();

  // Rechargement de sécurité chaque nuit vers 4 h, et toutes les 6 h même sans changement de contenu
  setInterval(() => {
    if ((new Date().getHours() === 4 && Date.now() - bootedAt > 2 * 3600 * 1000) || Date.now() - bootedAt > RELOAD_EVERY + 3600 * 1000) safeReload();
  }, 10 * 60 * 1000);
})();
