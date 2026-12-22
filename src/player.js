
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
    root.className = root.className.replace(/\s*\b(portrait|lay-right|lay-left|has-ticker)\b/g, '') +
      (h > w ? ' portrait' : '') + (panelLayout === 'right' || panelLayout === 'left' ? ' lay-' + panelLayout : '') + (tickerText ? ' has-ticker' : '');
    setTicker(tickerText, true);
  }
  let panelLayout = 'full';
  window.addEventListener('resize', safe(() => { layout(); fitAll(); }, 'mise en page'));

  /* ---------- Contenus adaptatifs : chaque contenu s'ajuste à la zone qui l'affiche ----------
     (plein écran, zone à côté de la colonne d'infos, portrait, petit écran, texte long…)
     Les tailles sont en « em » : on réduit la taille de base jusqu'à ce que tout tienne. */
  const FIT = /\b(txt|clk|wx|cd|feed)\b/;
  function overflows(el) {
    if (el.scrollWidth > el.clientWidth + 2) return true;
    const cs = window.getComputedStyle(el);
    const avail = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const row = cs.display.indexOf('flex') >= 0 && cs.flexDirection === 'row';
    let h = 0;
    for (let i = 0; i < el.children.length; i++) {
      const k = el.children[i], ks = window.getComputedStyle(k);
      if (ks.position === 'absolute' || ks.display === 'none') continue;
      if (k.scrollWidth > k.clientWidth + 2) return true;
      const kh = k.offsetHeight + parseFloat(ks.marginTop) + parseFloat(ks.marginBottom);
      h = row ? Math.max(h, kh) : h + kh;
    }
    return h > avail + 2;
  }
  function fit(el) {
    if (!el || el.nodeType !== 1 || !el.parentNode || !el.clientHeight) return;
    // zone mesurée en « em » : un écran 16:9 plein fait 177,8 × 100. Sur une zone plus haute (portrait)
    // ou plus large, le contenu peut grandir (jusqu'à ×1,6) ; sinon il ne fait que rétrécir.
    const em = parseFloat(window.getComputedStyle(el.parentNode).fontSize) || 1;
    const zw = el.clientWidth / em, zh = el.clientHeight / em;
    const kmax = Math.min(1.6, Math.max(1, zw / 177.8, zh / 100));
    const set = k => { el.style.fontSize = k.toFixed(3) + 'em'; };
    set(kmax);
    if (!overflows(el)) return;
    let lo = 0.25, hi = kmax;
    for (let i = 0; i < 9; i++) { const mid = (lo + hi) / 2; set(mid); if (overflows(el)) hi = mid; else lo = mid; }
    set(lo);
  }
  function fitAll() {
    ['A', 'B'].forEach(id => { const c = $(id) && $(id).firstChild; if (c && c.nodeType === 1 && FIT.test(c.className)) fit(c); });
    if ($('alert') && $('alert').style.display === 'flex') fit($('alert'));
  }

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
    document.querySelectorAll('[data-cd]').forEach(el => {
      const c = cdById[el.getAttribute('data-cd')]; if (!c) return;
      const x = cdText(c), b = el.querySelector('.big');
      if (b.textContent !== x.big) { b.textContent = x.big; el.querySelector('.unit').textContent = x.unit; fit(el); }
    });
  }, 1000);

  /* ---------- Widgets : météo, flux d'actualités, compte à rebours ---------- */
  const WX = {
    sun: '<circle cx="32" cy="32" r="12" fill="#ffc83d"/><g stroke="#ffc83d" stroke-width="4" stroke-linecap="round"><path d="M32 6v8M32 50v8M6 32h8M50 32h8M13.6 13.6l5.7 5.7M44.7 44.7l5.7 5.7M13.6 50.4l5.7-5.7M44.7 19.3l5.7-5.7"/></g>',
    moon: '<path d="M40 10a22 22 0 1 0 14 34A18 18 0 0 1 40 10z" fill="#f2e6b5"/>',
    cloud: '<path d="M19 48h28a11 11 0 0 0 1-22 15 15 0 0 0-29-3 12 12 0 0 0 0 25z" fill="#e4eaf2"/>',
    dark: '<path d="M19 44h28a11 11 0 0 0 1-22 15 15 0 0 0-29-3 12 12 0 0 0 0 25z" fill="#9aa7b8"/>',
    small: '<circle cx="22" cy="22" r="9" fill="#ffc83d"/><g stroke="#ffc83d" stroke-width="3" stroke-linecap="round"><path d="M22 5v5M5 22h5M10 10l3.5 3.5M34 10l-3.5 3.5"/></g>',
    rain: '<g stroke="#6ab7ff" stroke-width="3.5" stroke-linecap="round"><path d="M24 50l-3 8M34 50l-3 8M44 50l-3 8"/></g>',
    snow: '<g fill="#fff"><circle cx="22" cy="54" r="3"/><circle cx="33" cy="58" r="3"/><circle cx="44" cy="54" r="3"/></g>',
    bolt: '<path d="M34 44l-8 12h7l-4 8 11-13h-7l4-7z" fill="#ffd23d"/>',
    fog: '<g stroke="#cfd8e3" stroke-width="4" stroke-linecap="round"><path d="M12 26h40M8 36h44M14 46h36"/></g>'
  };
  function wxInfo(code, day) {
    code = Number(code);
    const sky = day === false ? WX.moon : WX.sun;
    if (code === 0) return { l: day === false ? 'Ciel dégagé' : 'Ensoleillé', i: sky };
    if (code === 1) return { l: day === false ? 'Peu nuageux' : 'Plutôt ensoleillé', i: day === false ? WX.moon : WX.small + WX.cloud.replace('19 48', '23 52') };
    if (code === 2) return { l: 'Éclaircies', i: WX.small + WX.cloud };
    if (code === 3) return { l: 'Couvert', i: WX.cloud };
    if (code === 45 || code === 48) return { l: 'Brouillard', i: WX.fog };
    if (code >= 51 && code <= 57) return { l: 'Bruine', i: WX.dark + WX.rain };
    if (code >= 61 && code <= 67) return { l: code === 65 ? 'Forte pluie' : code === 61 ? 'Pluie faible' : 'Pluie', i: WX.dark + WX.rain };
    if (code >= 71 && code <= 77) return { l: 'Neige', i: WX.dark + WX.snow };
    if (code >= 80 && code <= 82) return { l: 'Averses', i: WX.small + WX.dark + WX.rain };
    if (code === 85 || code === 86) return { l: 'Averses de neige', i: WX.dark + WX.snow };
    if (code >= 95) return { l: 'Orage', i: WX.dark + WX.bolt };
    return { l: '', i: WX.cloud };
  }
  const svgIcon = (i, cls) => '<svg class="' + (cls || 'wi') + '" viewBox="0 0 64 64">' + i + '</svg>';
  const JCOURT = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  const dowOf = ymd => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8))).getUTCDay();

  // Données des widgets, demandées au serveur (qui les met en cache pour tous les écrans)
  const cache = {};
  function getData(key, url, maxAge, cb) {
    const e = cache[key];
    if (e && e.data && Date.now() - e.at < maxAge) { if (cb) cb(e.data); return; }
    if (e && e.loading) { if (cb) e.cbs.push(cb); return; }
    const entry = { loading: true, cbs: cb ? [cb] : [], at: e ? e.at : 0, data: e ? e.data : null };
    cache[key] = entry;
    // adresse qui change toutes les 10 min (le CDN la garde en cache, le navigateur ne réutilise jamais une vieille réponse)
    // et délai maximal de 20 s : une requête bloquée ne fige plus le widget
    const u = url + (url.indexOf('?') < 0 ? '?' : '&') + 'v=' + Math.floor(Date.now() / 600000);
    new Promise((ok, ko) => {
      const t = setTimeout(() => ko(new Error('pas de réponse du serveur')), 20000);
      fetch(u, { cache: 'no-store' }).then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); ko(e); });
    }).then(r => r.json().then(d => { if (!r.ok) throw new Error(d.error || ('erreur ' + r.status)); return d; }))
      .then(d => { entry.data = d; entry.at = Date.now(); entry.err = null; })
      .catch(err => { entry.err = err.message || String(err); entry.at = Date.now() - maxAge + 60000; })   // nouvel essai dans 1 min
      .then(() => { entry.loading = false; const cbs = entry.cbs; entry.cbs = []; cbs.forEach(f => { try { f(entry.data, entry.err); } catch (e) {} }); });
  }
  const getWeather = cb => getData('wx', '/api/weather', 15 * 60000, cb);
  const getFeed = (id, cb) => getData('feed:' + id, '/api/feed/' + id, 10 * 60000, cb);

  function fillWeather(el, c) {
    getWeather((d, e) => {
      // (l'élément peut ne pas être encore à l'écran : données déjà en cache, réponse immédiate)
      if (!d) { el.innerHTML = '<div class="wmsg">' + esc(e || 'Météo indisponible') + '</div>'; return; }
      const cur = wxInfo(d.current.code, d.current.day);
      let h = '<div class="wnow">' + svgIcon(cur.i, 'wbig') + '<div><div class="wt">' + d.current.t + '°</div><div class="wl">' + esc(cur.l) + '</div>' +
        '<div class="wc">' + esc(d.city) + (d.days[0] ? ' · ' + d.days[0].min + '° / ' + d.days[0].max + '°' : '') + '</div></div></div>';
      if (c.style !== 'today') h += '<div class="wdays">' + d.days.slice(1, 5).map(x => { const k = wxInfo(x.code, true);
        return '<div class="wd"><b>' + JCOURT[dowOf(x.date)] + '</b>' + svgIcon(k.i) + '<span>' + x.max + '°</span><i>' + x.min + '°</i></div>'; }).join('') + '</div>';
      el.innerHTML = h;
      fit(el);
    });
  }
  function fillFeed(el, c) {
    getFeed(c.id, (d, e) => {
      // (l'élément peut ne pas être encore à l'écran : données déjà en cache, réponse immédiate)
      if (!d || !d.items.length) { el.querySelector('ul').innerHTML = '<li class="fmsg">' + esc(e || 'Aucune actualité pour le moment') + '</li>'; return; }
      if (!c.title && d.title) el.querySelector('h1').textContent = d.title;
      el.querySelector('ul').innerHTML = d.items.slice(0, c.count || 6).map(x => '<li>' + esc(x.title) + '</li>').join('');
      fit(el);
    });
  }

  // Compte à rebours : jours restants (heure de l'établissement), puis heures le jour J
  const cdById = {};
  function cdText(c) {
    const t = schoolTime();
    const today = Date.UTC(t.y, t.mo - 1, t.d);
    const tg = Date.UTC(+c.target.slice(0, 4), +c.target.slice(5, 7) - 1, +c.target.slice(8));
    const days = Math.round((tg - today) / 864e5);
    if (days > 1) return { big: String(days), unit: 'jours', pre: 'Plus que' };
    if (days === 1) return { big: 'Demain', unit: '', pre: '' };
    if (days === 0 && c.time) {
      const left = (+c.time.slice(0, 2) * 60 + +c.time.slice(3)) - (t.h * 60 + t.mi);
      if (left > 0) return { big: left >= 60 ? Math.floor(left / 60) + ' h ' + pad(left % 60) : String(left), unit: left >= 60 ? '' : 'minutes', pre: 'Dans' };
    }
    return { big: c.after || 'C\'est aujourd\'hui !', unit: '', pre: '', done: true };
  }

  /* ---------- Bandeau défilant ---------- */
  let tickerText = '';
  function setTicker(text, force) {
    if (text === tickerText && !force) return;
    tickerText = text || '';
    if (tickerText) { if (!/\bhas-ticker\b/.test(root.className)) root.className += ' has-ticker'; }
    else root.className = root.className.replace(/\s*\bhas-ticker\b/g, '');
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

  /* ---------- Colonne d'infos (mise en page à deux zones) ---------- */
  function updatePanel() {
    if (!config || panelLayout === 'full') return;
    const p = $('panel'), s = config.screen;
    p.querySelector('.pname').textContent = (config.settings && config.settings.schoolName) || '';
    const txt = p.querySelector('.ptxt');
    txt.textContent = s.panelText || ''; txt.style.display = s.panelText ? 'block' : 'none';
    const wx = p.querySelector('.pwx');
    if (config.settings && config.settings.weather) {
      wx.style.display = 'block';
      getWeather(d => {
        if (!d) { wx.style.display = 'none'; return; }
        const k = wxInfo(d.current.code, d.current.day);
        wx.innerHTML = '<div class="pw1">' + svgIcon(k.i) + '<div><b>' + d.current.t + '°</b><span>' + esc(d.city) + '</span><span>' + esc(k.l) + '</span></div></div>' +
          '<div class="pw2">' + d.days.slice(1, 4).map(x => '<div>' + JCOURT[dowOf(x.date)] + svgIcon(wxInfo(x.code, true).i) + x.max + '°</div>').join('') + '</div>';
      });
    } else wx.style.display = 'none';
    const fd = p.querySelector('.pfeed');
    // avec des actualités, la colonne garde la météo du jour seulement (place pour les titres)
    if (s.panelFeed) { if (!/\bwith-feed\b/.test(p.className)) p.className += ' with-feed'; } else p.className = p.className.replace(/\s*\bwith-feed\b/g, '');
    if (s.panelFeed) {
      getFeed(s.panelFeed, d => {
        if (!d || !d.items.length) { fd.style.display = 'none'; return; }
        fd.style.display = 'block';
        fd.innerHTML = '<h3>' + esc(d.title || 'Actualités') + '</h3><ul>' + d.items.slice(0, 4).map(x => '<li>' + esc(x.title.length > 110 ? x.title.slice(0, 107) + '…' : x.title) + '</li>').join('') + '</ul>';
        // on retire les titres qui ne tiennent pas en entier dans la colonne
        const ul = fd.querySelector('ul');
        while (ul.lastChild && fd.scrollHeight > fd.clientHeight + 2) ul.removeChild(ul.lastChild);
        if (!ul.firstChild) fd.style.display = 'none';
      });
    } else fd.style.display = 'none';
  }
  function updateTicker() {
    if (!config) return;
    const base = config.screen.ticker || '', id = config.screen.tickerFeed;
    if (!id) { setTicker(base); return; }
    getFeed(id, d => {
      const heads = d && d.items ? d.items.slice(0, 12).map(x => x.title) : [];
      setTicker([base].concat(heads).filter(Boolean).join('     •     '));
    });
  }
  setInterval(() => { try { updatePanel(); updateTicker(); } catch (e) {} }, 5 * 60000);

  /* ---------- Rapport de diffusion : passages et secondes par contenu, cumulés par jour ---------- */
  let pop = { days: {}, dirty: {} }, popCur = null, popAt = 0;
  try { const p0 = JSON.parse(store.get('sc_pop') || 'null'); if (p0 && p0.days) pop = p0; } catch (e) {}
  const todayStr = () => { const t = schoolTime(); return t.y + '-' + pad(t.mo) + '-' + pad(t.d); };
  function popAdd(id, n, sec) {
    const d = todayStr(), day = pop.days[d] || (pop.days[d] = {}), v = day[id] || (day[id] = [0, 0]);
    v[0] += n; v[1] += sec; pop.dirty[d] = 1;
    store.set('sc_pop', JSON.stringify(pop));
  }
  function popAccount() {
    if (popCur && popAt) { const sec = Math.round((Date.now() - popAt) / 1000); if (sec > 0 && sec < 4 * 3600) popAdd(popCur, 0, sec); }
    popAt = Date.now();
  }
  function popSet(id, counted) { if (PREVIEW) return; popAccount(); popCur = id || null; if (id && counted) popAdd(id, 1, 0); }
  function popSend() {
    if (PREVIEW || !paired) return;
    popAccount();
    const limit = (() => { const t = schoolTime(); const d = new Date(Date.UTC(t.y, t.mo - 1, t.d) - 4 * 864e5); return d.toISOString().slice(0, 10); })();
    Object.keys(pop.days).forEach(d => { if (d < limit) { delete pop.days[d]; delete pop.dirty[d]; } });
    Object.keys(pop.dirty).forEach(d => {
      fetch('/api/pop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, date: d, counts: pop.days[d] || {} }) })
        .then(r => { if (r.ok) { delete pop.dirty[d]; store.set('sc_pop', JSON.stringify(pop)); } }).catch(() => {});
    });
  }
  setInterval(() => { try { popSend(); } catch (e) {} }, 5 * 60000);

  /* ---------- Veille programmée (écran noir) ---------- */
  function asleepNow(cfg) {
    const z = cfg && cfg.screen && cfg.screen.sleep;
    if (!z || !z.on || PREVIEW) return false;
    const t = schoolTime(), hm = hhmmNow(t);
    if (z.weekend && (t.dow === 0 || t.dow === 6)) return true;
    return z.start <= z.end ? (hm >= z.start && hm < z.end) : (hm >= z.start || hm < z.end);
  }
  let sleeping = false;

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
    if (c.type === 'weather') {
      const d = document.createElement('div');
      d.className = 'wx' + (c.style === 'today' ? ' today' : '');
      d.innerHTML = '<div class="wmsg">Météo…</div>';
      fillWeather(d, c);
      return d;
    }
    if (c.type === 'countdown') {
      const d = document.createElement('div');
      d.className = 'cd';
      d.style.background = c.bg || '#1d3557'; d.style.color = c.fg || '#fff';
      cdById[c.id] = c; d.setAttribute('data-cd', c.id);
      const x = cdText(c);
      const tg = c.target, dt = { y: +tg.slice(0, 4), mo: +tg.slice(5, 7), d: +tg.slice(8), dow: dowOf(tg) };
      d.innerHTML = '<div class="pre">' + esc(x.pre) + '</div><div class="num" style="color:' + esc(c.accent || '#f4a261') + '"><span class="big">' + esc(x.big) + '</span> <span class="unit">' + esc(x.unit) + '</span></div>' +
        (c.title ? '<h1>' + esc(c.title) + '</h1>' : '') + '<div class="when">' + dateLong(dt) + (c.time ? ' · ' + c.time.replace(':', ' h ') : '') + '</div>';
      return d;
    }
    if (c.type === 'rss') {
      const d = document.createElement('div');
      d.className = 'feed';
      d.innerHTML = '<h1>' + esc(c.title || 'Actualités') + '</h1><ul><li class="fmsg">Chargement des actualités…</li></ul>';
      fillFeed(d, c);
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
  function reportNow(item, dur, state) {
    if (!liveOn()) return;
    const body = { deviceId, elapsed: item ? Date.now() - itemStartedAt : 0, state: item ? 'play' : (state || (sleeping ? 'sleep' : 'idle')) };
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
    if (FIT.test(el.className || '')) fit(el);
    layerIn.classList.add('on'); layerOut.classList.remove('on');
    front = back;
    itemStartedAt = Date.now(); currentItem = item;
    popSet(item.parentId || item.content.id, item.slide == null || item.slide === 0);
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
        clearTimeout(timer); currentItem = null; popSet(null);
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
    // contenu seul dans sa playlist : on le garde tel quel, sauf la météo et les actualités, redessinées
    // à chaque tour pour suivre les mises à jour (et réessayer si le service ne répondait pas)
    if (items.length === 1 && prev === idx && ['video', 'weather', 'rss'].indexOf(items[0].content.type) < 0 && $(front).firstChild) {
      popSet(items[0].content.id, true);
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
    if (asleepNow(config)) {
      if (!sleeping) {
        sleeping = true; sig = 'sleep'; clearTimeout(timer); currentItem = null; items = [];
        popSet(null); reportNow(null, null, 'sleep');
        releaseLayer($('A')); releaseLayer($('B')); $('A').classList.remove('on'); $('B').classList.remove('on');
        $('idle').style.display = 'none'; $('sleep').style.display = 'block';
      }
      return;
    }
    if (sleeping) { sleeping = false; sig = ''; $('sleep').style.display = 'none'; }
    const pid = activePlaylistId(config);
    const pl = pid && config.playlists[pid];
    const today = todayStr();
    const newSig = (pl ? JSON.stringify(pl) : 'none') + '|' + (config.screen.fill || '') + '|' + today;
    if (newSig === sig) return;
    sig = newSig;
    // contenus hors de leur période de diffusion (et comptes à rebours terminés) : ignorés
    const inPeriod = c => (!c.from || c.from <= today) && (!c.to || c.to >= today) &&
      !(c.type === 'countdown' && c.target && c.target < today);
    // un diaporama est déplié en une suite d'images (durée = durée par diapositive)
    items = [];
    (pl ? pl.items : []).filter(it => inPeriod(it.content)).forEach(it => {
      if (it.content.type === 'slides') (it.content.slides || []).forEach((f, i) => items.push({ duration: it.duration,
        content: { type: 'image', file: f, fit: it.content.fit }, parentId: it.content.id, slide: i, slides: it.content.slides.length }));
      else items.push(it);
    });
    syncVideoCache(items);
    idx = -1;
    clearTimeout(timer);
    if (!items.length) {
      currentItem = null; reportNow(null); popSet(null);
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
    const lay = cfg.screen.layout === 'right' || cfg.screen.layout === 'left' ? cfg.screen.layout : 'full';
    if ((cfg.screen.orientation || 0) !== orientation || (cfg.screen.margin || 0) !== margin || lay !== panelLayout) {
      orientation = cfg.screen.orientation || 0; margin = cfg.screen.margin || 0; panelLayout = lay; layout(); fitAll();
    }
    $('panel').style.display = lay === 'full' ? 'none' : 'flex';
    // avec la colonne d'infos, l'heure est dans la colonne
    $('clock').style.display = cfg.screen.showClock && lay === 'full' ? 'block' : 'none';
    updateTicker();
    updatePanel();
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
    fit(el);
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
