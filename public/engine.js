// Version site web : le moteur torrent tourne dans le navigateur, sans serveur.
// Il répond aux mêmes demandes que le serveur Node (/api/…), pour que l'interface reste la même.
import WebTorrent from './vendor/webtorrent.min.js';
import { SUB_EXT, extOf, stemOf, buildSummary, placeholder, tmdbMeta, toVtt, subList } from './shared.js';

// Dans un navigateur, seules les sources WebRTC (trackers « wss ») et les sources web sont joignables.
const TRACKERS = ['wss://tracker.openwebtorrent.com', 'wss://tracker.webtorrent.dev', 'wss://tracker.files.fm:7073/announce'];
const LS = 'vf-web-lib';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

// ───────── bibliothèque (gardée dans ce navigateur) ─────────
let lib = { titles: {}, config: {} };
try { lib = { titles: {}, config: {}, ...JSON.parse(localStorage.getItem(LS) || '{}') }; } catch {}
let saveTimer = null;
const flush = () => { try { localStorage.setItem(LS, JSON.stringify(lib)); } catch {} };
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300); };

// Petite base clé → valeur pour ce qui est trop gros pour localStorage (fichiers .torrent, sous-titres, vignettes).
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('valflix', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
dbp.catch(() => {});
const tx = async (mode, fn) => { const db = await dbp; return new Promise((res, rej) => { const q = fn(db.transaction('kv', mode).objectStore('kv')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
const kv = {
  get: k => tx('readonly', s => s.get(k)).catch(() => undefined),
  set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(() => {}),
  del: k => tx('readwrite', s => s.delete(k)).catch(() => {}),
  keys: () => tx('readonly', s => s.getAllKeys()).catch(() => []),
};
const thumbs = new Map(); // "id:idx" → image (data URL)

// ───────── moteur ─────────
const client = new WebTorrent();
client.on('error', e => console.warn('[torrent]', e.message));
const active = new Map(); // id → torrent
let streamOK = false;

function wire(t, id) {
  active.set(id, t);
  t.on('metadata', () => {
    const e = lib.titles[id]; if (!e) return;
    e.rawName = t.name; e.size = t.length;
    e.files = t.files.map((f, idx) => ({ idx, name: f.name, path: f.path, length: f.length }));
    if (t.torrentFile) kv.set('tor:' + id, t.torrentFile);
    save(); fetchMeta(id).catch(() => {});
  });
  t.on('done', () => { const e = lib.titles[id]; if (e) { e.done = true; e.progress = 1; save(); } });
  t.on('error', e => { console.warn('[torrent]', id.slice(0, 8), e.message); if (active.get(id) === t) active.delete(id); });
}
const starting = new Map();
function start(id) {
  if (active.has(id)) return Promise.resolve(active.get(id));
  if (starting.has(id)) return starting.get(id);
  const p = (async () => {
    const e = lib.titles[id]; if (!e) throw fail('titre inconnu', 404);
    const file = await kv.get('tor:' + id);
    if (active.has(id)) return active.get(id);
    const t = client.add(file || e.magnet, { announce: TRACKERS });
    wire(t, id);
    return t;
  })().finally(() => starting.delete(id));
  starting.set(id, p);
  return p;
}
function addNew(src) {
  return new Promise((resolve, reject) => {
    let t;
    try { t = client.add(src, { announce: TRACKERS }); } catch (e) { return reject(e); }
    t.once('error', e => {
      const dup = /duplicate torrent ([0-9a-f]{40})/i.exec(e.message);
      if (dup && lib.titles[dup[1]]) return resolve(dup[1]);
      reject(e);
    });
    t.once('infoHash', () => {
      const id = t.infoHash;
      if (!lib.titles[id]) lib.titles[id] = { id, magnet: typeof src === 'string' ? src : t.magnetURI, addedAt: Date.now(), progress: 0, watch: {}, subs: {} };
      lib.titles[id].paused = false;
      const dn = typeof src === 'string' && /[?&]dn=([^&]+)/.exec(src);
      if (dn && !lib.titles[id].rawName) { try { lib.titles[id].rawName = decodeURIComponent(dn[1].replace(/\+/g, ' ')); } catch {} }
      wire(t, id); save(); resolve(id);
    });
  });
}
async function ready(id, ms = 60000) {
  const e = lib.titles[id];
  if (!e) throw fail('titre inconnu', 404);
  if (e.paused) { e.paused = false; save(); }
  const t = await start(id);
  if (t.ready) return t;
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(fail('Ce torrent n\'a trouvé aucune source joignable depuis un navigateur. Il se lira avec la version ordinateur de VALFLIX.', 504)), ms);
    t.once('ready', () => { clearTimeout(to); res(); });
    t.once('error', err => { clearTimeout(to); rej(err); });
  });
  return t;
}
function stop(id, destroyStore = false) {
  const t = active.get(id);
  active.delete(id);
  if (!t) return Promise.resolve();
  if (lib.titles[id]) lib.titles[id].progress = t.progress;
  return new Promise(res => { const to = setTimeout(res, 4000); t.destroy({ destroyStore }, () => { clearTimeout(to); res(); }); });
}
async function removeTitle(id) {
  if (!lib.titles[id]) return;
  if (!active.has(id)) { try { await start(id); } catch {} } // pour pouvoir effacer ses fichiers
  await stop(id, true);
  for (const k of await kv.keys()) if (String(k).includes(id)) { await kv.del(k); if (String(k).startsWith('th:')) thumbs.delete(String(k).slice(3)); }
  delete lib.titles[id]; save();
}
async function fetchMeta(id, force = false) {
  const e = lib.titles[id], key = lib.config.tmdbKey;
  if (!e || !key || (e.meta && !force) || !e.rawName) return;
  const m = await tmdbMeta(e.rawName, key);
  if (m && lib.titles[id]) { lib.titles[id].meta = m; save(); }
}
const summary = e => buildSummary(e, active.get(e.id), idx => thumbs.has(e.id + ':' + idx));

// ───────── vignettes : une image prise dans la vidéo ─────────
const thumbQueue = []; const thumbTried = new Map(); let thumbBusy = false;
function wantThumb(id, idx) {
  const key = id + ':' + idx;
  if (!streamOK || thumbs.has(key) || thumbQueue.some(j => j[0] === id && j[1] === idx)) return;
  if (Date.now() - (thumbTried.get(key) || 0) < 180000) return;
  thumbTried.set(key, Date.now()); thumbQueue.push([id, idx]); pumpThumbs();
}
function shot(video, id, idx) {
  const w = Math.min(640, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
  if (!w || !h) return false;
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  c.getContext('2d').drawImage(video, 0, 0, w, h);
  const url = c.toDataURL('image/jpeg', 0.72);
  if (url.length < 6000) return false; // image presque noire : on réessaiera plus tard
  thumbs.set(id + ':' + idx, url); kv.set('th:' + id + ':' + idx, url);
  return true;
}
async function pumpThumbs() {
  if (thumbBusy) return;
  const job = thumbQueue.shift(); if (!job) return;
  thumbBusy = true;
  const [id, idx] = job, v = document.createElement('video');
  const until = (ev, ms) => new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('délai')), ms); v.addEventListener(ev, () => { clearTimeout(to); res(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(to); rej(new Error('illisible')); }, { once: true }); });
  try {
    const t = active.get(id);
    if (!t?.ready || !lib.titles[id] || lib.titles[id].paused) throw new Error('pas prêt');
    v.muted = true; v.preload = 'auto'; v.playsInline = true;
    const meta = until('loadedmetadata', 90000);
    v.src = t.files[idx].streamURL;
    await meta;
    if (isFinite(v.duration) && v.duration > 0) { ((lib.titles[id].probe ||= {})[idx] ||= {}).duration = v.duration; save(); }
    const seeked = until('seeked', 120000);
    v.currentTime = Math.max(5, Math.min((v.duration || 60) * 0.14, 420));
    await seeked;
    if (v.readyState < 2) await until('loadeddata', 30000);
    shot(v, id, idx);
  } catch {}
  v.removeAttribute('src'); v.load();
  thumbBusy = false; pumpThumbs();
}

// ───────── démarrage ─────────
const booted = (async () => {
  for (const k of await kv.keys()) if (String(k).startsWith('th:')) thumbs.set(String(k).slice(3), await kv.get(k));
  try {
    const reg = await navigator.serviceWorker.register('./sw.min.js', { scope: './' });
    const w = reg.active || reg.waiting || reg.installing;
    if (w.state !== 'activated') await new Promise(r => w.addEventListener('statechange', () => { if (w.state === 'activated') r(); }));
    if (!navigator.serviceWorker.controller) await Promise.race([new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })), sleep(2500)]);
    client.createServer({ controller: reg });
    streamOK = true;
  } catch (e) { console.warn('[lecture]', e.message); }
  for (const e of Object.values(lib.titles)) if (!e.paused) start(e.id).catch(() => {});
})();
addEventListener('pagehide', () => { for (const [id, t] of active) if (lib.titles[id]) lib.titles[id].progress = t.progress; flush(); });

// ───────── ce que l'interface demande ─────────
export const thumb = (t, f) => thumbs.get(t.id + ':' + (f ? f.idx : 0)) || 'data:image/svg+xml,' + encodeURIComponent(placeholder(t.rawName || t.id));
export const fileURL = (id, idx) => { const t = active.get(id); try { return t?.ready && streamOK ? t.files[idx].streamURL : ''; } catch { return ''; } };
export function capture(id, idx, video) { if (!thumbs.has(id + ':' + idx)) { try { shot(video, id, idx); } catch {} } }
export async function subText(id, idx, key) {
  const [kind, x] = key.split('/');
  if (kind === 'u') { const v = await kv.get(`sub:${id}:${idx}:${x}`); if (!v) throw fail('introuvable', 404); return v; }
  if (kind === 'f') {
    const f = (await ready(id)).files[+x];
    if (!f || !SUB_EXT.has(extOf(f.name)) || f.length > 8 << 20) throw fail('introuvable', 404);
    return toVtt(new Uint8Array(await f.arrayBuffer()), extOf(f.name));
  }
  throw fail('introuvable', 404);
}

export async function api(method, url, body) {
  await booted;
  const u = new URL(url, 'http://x');
  const [a, id, c, d, e2] = u.pathname.split('/').filter(Boolean).slice(1); // sans "api"
  const M = method.toUpperCase(), idx = +c;

  if (a === 'library' && M === 'GET') {
    const titles = Object.values(lib.titles).map(summary).sort((x, y) => y.addedAt - x.addedAt);
    for (const t of titles) if (t.ready && !t.paused && t.files[0] && !t.files[0].thumb) wantThumb(t.id, t.files[0].idx);
    return { titles, ffmpeg: false, tmdb: !!lib.config.tmdbKey, web: true };
  }
  if (a === 'torrents' && M === 'POST' && !id) {
    let src;
    if (body instanceof Blob) src = new Uint8Array(await body.arrayBuffer());
    else {
      src = String(body?.magnet || '').trim();
      if (!/^magnet:\?/i.test(src) && !/^[0-9a-f]{40}$/i.test(src)) throw fail('Colle un lien magnet (il commence par « magnet:? ») ou dépose un fichier .torrent.');
    }
    try { return { id: await addNew(src) }; } catch (err) { throw fail('Torrent illisible : ' + err.message); }
  }
  if (a === 'config' && M === 'POST') {
    lib.config.tmdbKey = String(body?.tmdbKey || '').trim().slice(0, 80); save();
    if (lib.config.tmdbKey) for (const k of Object.keys(lib.titles)) fetchMeta(k, true).catch(() => {});
    return { ok: true };
  }
  const entry = lib.titles[id];
  if (!entry) throw fail('titre inconnu', 404);

  if (a === 'torrents') {
    if (M === 'DELETE') { await removeTitle(id); return { ok: true }; }
    if (M === 'POST' && c === 'pause') { entry.paused = true; await stop(id); save(); return { ok: true }; }
    if (M === 'POST' && c === 'resume') { entry.paused = false; save(); await start(id); return { ok: true }; }
    if (M === 'POST' && c === 'mylist') { entry.myList = !entry.myList; save(); return { myList: entry.myList }; }
  }
  if (a === 'play') {
    if (!streamOK) throw fail('Ce navigateur bloque la lecture en continu (par exemple en navigation privée). Essaie dans une fenêtre normale de Chrome, Edge ou Safari.', 501);
    const t = await ready(id);
    const f = t.files[idx];
    if (!f) throw fail('fichier inconnu', 404);
    const s = summary(entry), pos = s.files.findIndex(x => x.idx === idx);
    return {
      mode: 'direct', copy: false, duration: entry.watch?.[idx]?.d || entry.probe?.[idx]?.duration || 0, audio: [], src: f.streamURL,
      subs: subList(entry, idx, null), title: s.name, kind: s.kind, file: s.files[pos] || null, next: s.kind === 'series' ? s.files[pos + 1] || null : null, episodes: s.kind === 'series' ? s.files : [], resume: entry.watch?.[idx]?.t || 0,
    };
  }
  if (a === 'progress' && M === 'POST') {
    (entry.watch ||= {})[idx] = { t: Math.max(0, +body?.t || 0), d: Math.max(0, +body?.d || 0), at: Date.now() }; save();
    return { ok: true };
  }
  if (a === 'subs') {
    if (M === 'POST') {
      const name = String(u.searchParams.get('name') || 'sous-titres.srt'), ext = extOf(name);
      if (!SUB_EXT.has(ext)) throw fail('Formats acceptés : .srt, .vtt, .ass');
      if (!(body instanceof Blob) || body.size > 8 << 20) throw fail('Fichier de sous-titres trop gros ou illisible.');
      const vtt = await toVtt(new Uint8Array(await body.arrayBuffer()), ext);
      if (!/-->/.test(vtt)) throw fail('Ce fichier ne contient aucun sous-titre lisible.');
      const sid = Date.now().toString(36);
      await kv.set(`sub:${id}:${idx}:${sid}`, vtt);
      ((entry.subs ||= {})[idx] ||= []).unshift({ id: sid, label: stemOf(name) }); save();
      return { key: 'u/' + sid, label: stemOf(name) };
    }
    if (M === 'DELETE' && d === 'u') {
      entry.subs[idx] = (entry.subs?.[idx] || []).filter(x => x.id !== e2); save();
      await kv.del(`sub:${id}:${idx}:${e2}`);
      return { ok: true };
    }
  }
  throw fail('route inconnue', 404);
}
