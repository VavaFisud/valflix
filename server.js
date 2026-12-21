// VALFLIX — serveur : moteur torrent + streaming + conversion vidéo + sous-titres.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import os from 'node:os';
import WebTorrent from 'webtorrent';
import { VIDEO_EXT, SUB_EXT, parseName, videosOf, buildSummary, placeholder, tmdbMeta, toVtt, subList, langName } from './public/shared.js';
import { speechTrack, parseCues, align } from './subsync.js';
import { searchTorrents, imdbHint, SUB_LANGS, findImdb, listSubs, fetchSub, retime, catalog, titleInfo, versionsFor, metaByImdb, browse, findImdbTmdb, cleanSub } from './finder.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.VALFLIX_DATA || path.join(ROOT, 'data');
const DL = path.join(DATA, 'downloads');
const TOR = path.join(DATA, 'torrents');
const SUBS = path.join(DATA, 'subs');
const THUMBS = path.join(DATA, 'thumbs');
const PUBLIC = path.join(ROOT, 'public');
const PORT = +process.env.PORT || 8765;
const HOST = process.env.HOST || '127.0.0.1';
const SELF = `http://127.0.0.1:${PORT}`;
// Réglages pour une installation sur un serveur (tous facultatifs).
const PLACE = process.env.VALFLIX_PLACE || '';                       // « ton serveur » : mot affiché à la place de « cet ordinateur »
const MIN_FREE = (+process.env.VALFLIX_MIN_FREE_GB || 3) * 1e9;       // place à toujours garder libre sur le disque
const UP_LIMIT = +process.env.VALFLIX_UPLOAD_KBPS || 0;               // plafond d'envoi vers les autres, en ko/s (0 = sans plafond)
for (const d of [DL, TOR, SUBS, THUMBS]) fs.mkdirSync(d, { recursive: true });

// ffmpeg : on ajoute les dossiers habituels au PATH (lancement hors terminal).
process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(path.delimiter);
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const HW_H264 = HAS_FFMPEG && process.platform === 'darwin';

const DIRECT_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov']);
const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.vtt': 'text/vtt; charset=utf-8' };

// ───────────────────────── bibliothèque (fichier JSON) ─────────────────────────
const LIB_FILE = path.join(DATA, 'library.json');
let lib = { titles: {}, config: {} };
try { lib = { titles: {}, config: {}, ...JSON.parse(fs.readFileSync(LIB_FILE, 'utf8')) }; } catch {}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fsp.writeFile(LIB_FILE + '.tmp', JSON.stringify(lib)).then(() => fsp.rename(LIB_FILE + '.tmp', LIB_FILE)).catch(e => console.error('sauvegarde', e.message));
  }, 300);
}

// ───────────────────────── noms de fichiers → titres ─────────────────────────
// ───────────────────────── moteur torrent ─────────────────────────
const client = new WebTorrent(UP_LIMIT > 0 ? { uploadLimit: UP_LIMIT * 1000 } : {});
client.on('error', e => console.error('[torrent]', e.message));
const freeBytes = async () => { try { const s = await fsp.statfs(DL); return s.bavail * s.bsize; } catch { return Infinity; } };
let notice = null; // message à montrer une fois dans l'interface
const say = text => { notice = { at: Date.now(), text }; };
const active = new Map(); // id → torrent

function torrentSource(id) {
  const f = path.join(TOR, id + '.torrent');
  return fs.existsSync(f) ? fs.readFileSync(f) : lib.titles[id]?.magnet;
}
function wire(t, id) {
  active.set(id, t);
  t.on('metadata', () => {
    const e = lib.titles[id]; if (!e) return;
    e.rawName = t.name; e.size = t.length;
    e.files = t.files.map((f, idx) => ({ idx, name: f.name, path: f.path, length: f.length }));
    if (t.torrentFile) fsp.writeFile(path.join(TOR, id + '.torrent'), t.torrentFile).catch(() => {});
    save(); fetchMeta(id).catch(() => {}); autoFirst(id);
    // Pas assez de place pour ce qu'il reste à recevoir : on retire le titre plutôt que de remplir le disque.
    freeBytes().then(free => {
      if (free - t.length * (1 - t.progress) >= MIN_FREE || !lib.titles[id]) return;
      say(`« ${parseName(t.name).title} » est trop gros pour la place libre (${(t.length / 1e9).toFixed(1)} Go à recevoir, ${(free / 1e9).toFixed(0)} Go libres). Supprime un titre puis réessaie.`);
      removeTitle(id).catch(() => {});
    });
  });
  t.on('done', () => { const e = lib.titles[id]; if (e) { e.done = true; e.progress = 1; save(); autoFirst(id); } });
  t.on('error', e => { console.error('[torrent]', id.slice(0, 8), e.message); if (active.get(id) === t) active.delete(id); });
}
function start(id) {
  if (active.has(id)) return active.get(id);
  const src = torrentSource(id);
  if (!src) throw new Error('source du torrent introuvable');
  const t = client.add(src, { path: DL });
  wire(t, id);
  return t;
}
function addNew(src) {
  return new Promise((resolve, reject) => {
    let t;
    try { t = client.add(src, { path: DL }); } catch (e) { return reject(e); }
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
  if (!e) throw Object.assign(new Error('titre inconnu'), { status: 404 });
  if (e.paused) { e.paused = false; save(); }
  const t = start(id);
  if (t.ready) return t;
  await new Promise((res, rej) => {
    const to = setTimeout(() => rej(Object.assign(new Error('le torrent ne répond pas encore (aucune source trouvée)'), { status: 504 })), ms);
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
  return new Promise(res => t.destroy({ destroyStore }, () => res()));
}
async function removeTitle(id) {
  const e = lib.titles[id]; if (!e) return;
  await stop(id, true);
  // Fichiers restés sur le disque (torrent en pause) : on ne supprime que dans le dossier de téléchargement.
  if (e.rawName && !/[\\/]/.test(e.rawName) && !e.rawName.startsWith('..')) {
    const target = path.resolve(DL, e.rawName);
    if (target.startsWith(DL + path.sep)) await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
  }
  for (const dir of [TOR, SUBS, THUMBS]) for (const f of await fsp.readdir(dir).catch(() => [])) if (f.startsWith(id)) await fsp.rm(path.join(dir, f), { force: true }).catch(() => {});
  delete lib.titles[id]; save();
}

// ───────────────────────── résumé envoyé à l'interface ─────────────────────────
const summary = e => buildSummary(e, active.get(e.id), idx => fs.existsSync(thumbPath(e.id, idx)));

// ───────────────────────── ffmpeg / ffprobe ─────────────────────────
function run(cmd, args, { timeout = 60000, max = 16 << 20 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = []; let size = 0, err = '';
    const to = setTimeout(() => { p.kill('SIGKILL'); reject(new Error(cmd + ' : délai dépassé')); }, timeout);
    p.stdout.on('data', d => { size += d.length; if (size <= max) out.push(d); });
    p.stderr.on('data', d => { if (err.length < 4000) err += d; });
    p.on('error', e => { clearTimeout(to); reject(e); });
    p.on('close', code => { clearTimeout(to); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim().split('\n').pop() || cmd + ' a échoué')); });
  });
}
const streamUrl = (id, idx) => `${SELF}/api/stream/${id}/${idx}`;
const probing = new Map();
function probe(id, idx) {
  const e = lib.titles[id];
  if (e?.probe?.[idx] && 'start' in e.probe[idx]) return Promise.resolve(e.probe[idx]);
  if (!HAS_FFMPEG) return Promise.reject(new Error('ffmpeg absent'));
  const key = id + ':' + idx;
  if (probing.has(key)) return probing.get(key);
  const p = run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', streamUrl(id, idx)], { timeout: 120000 })
    .then(buf => {
      const j = JSON.parse(buf.toString());
      const v = j.streams.find(s => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
      const info = {
        duration: +j.format?.duration || 0,
        start: +j.format?.start_time || 0, // horodatage du tout début du fichier : le temps du lecteur compte à partir de là
        video: v ? { codec: v.codec_name, width: v.width, height: v.height, pix: v.pix_fmt } : null,
        audio: j.streams.filter(s => s.codec_type === 'audio').map((s, n) => ({ n, codec: s.codec_name, lang: s.tags?.language || '', title: s.tags?.title || '', channels: s.channels || 2 })),
        subs: j.streams.filter(s => s.codec_type === 'subtitle').map(s => ({ index: s.index, codec: s.codec_name, lang: s.tags?.language || '', title: s.tags?.title || '', text: TEXT_SUBS.has(s.codec_name) })),
      };
      if (lib.titles[id]) { (lib.titles[id].probe ||= {})[idx] = info; save(); }
      return info;
    })
    .finally(() => probing.delete(key));
  probing.set(key, p);
  return p;
}
const V_OK = new Set(['h264', 'vp8', 'vp9', 'av1', 'hevc']);
const A_OK = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const COPY_OK = new Set(['h264', 'hevc']);

// ───────────────────────── vignettes ─────────────────────────
const thumbPath = (id, idx) => path.join(THUMBS, `${id}_${idx}.jpg`);
const thumbQueue = []; const thumbState = new Map(); let thumbBusy = false;
function wantThumb(id, idx) {
  const key = id + ':' + idx;
  if (!HAS_FFMPEG || fs.existsSync(thumbPath(id, idx))) return;
  const st = thumbState.get(key);
  if (st === 'queued' || (typeof st === 'number' && Date.now() - st < 180000)) return;
  thumbState.set(key, 'queued'); thumbQueue.push([id, idx]); pumpThumbs();
}
async function pumpThumbs() {
  if (thumbBusy) return;
  const job = thumbQueue.shift(); if (!job) return;
  thumbBusy = true;
  const [id, idx] = job, key = id + ':' + idx;
  try {
    if (!lib.titles[id] || lib.titles[id].paused) throw new Error('en pause');
    const info = await probe(id, idx);
    const at = Math.max(5, Math.min(info.duration * 0.14, 420));
    const tmp = thumbPath(id, idx) + '.tmp.jpg';
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(at), '-i', streamUrl(id, idx), '-frames:v', '1', '-vf', "thumbnail=48,scale='min(1280,iw)':-2", '-q:v', '3', '-y', tmp], { timeout: 120000 });
    await fsp.rename(tmp, thumbPath(id, idx));
    thumbState.delete(key);
  } catch { thumbState.set(key, Date.now()); }
  thumbBusy = false; pumpThumbs();
}
// ───────────────────────── fiches (TMDB, facultatif) ─────────────────────────
async function fetchMeta(id, force = false) {
  const e = lib.titles[id], key = lib.config.tmdbKey;
  if (!e || (e.meta && !force) || !e.rawName) return;
  // La fiche IMDb du torrent donne le bon film à coup sûr ; à défaut, on cherche par le nom.
  const p = parseName(e.rawName), series = /\b(S\d{1,2}|seasons?|saisons?|complete|int[ée]grale)\b/i.test(e.rawName.replace(/[._]/g, ' ')) || videosOf(e).length > 2;
  if (!e.imdb) { e.imdb = imdbHint.get(id) || await findImdb(p.title, p.year, series).catch(() => '') || await findImdbTmdb(p.title, p.year, series, key) || undefined; }
  let m = e.imdb ? await metaByImdb(e.imdb, key, series).catch(() => null) : null;
  if (!m && key) m = await tmdbMeta(e.rawName, key).catch(() => null);
  if (m && lib.titles[id]) { lib.titles[id].meta = m; save(); }
}

// ───────────────────────── sous-titres ─────────────────────────

// ───────────────────────── HTTP ─────────────────────────
const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
function body(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('fichier trop gros'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function fileOf(id, idx) {
  const t = await ready(id);
  const f = t.files[idx];
  if (!f) throw Object.assign(new Error('fichier inconnu'), { status: 404 });
  return { t, f };
}

async function serveStream(req, res, id, idx, download) {
  const { t, f } = await fileOf(id, idx);
  const size = f.length;
  let start = 0, end = size - 1, status = 200;
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); } else { start = Math.max(0, size - +m[2]); }
    if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    status = 206;
  }
  const headers = { 'Content-Type': MIME[path.extname(f.name).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'no-store' };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  if (download) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') return res.end();
  const disk = path.join(t.path, f.path);
  const s = f.progress === 1 && fs.existsSync(disk) ? fs.createReadStream(disk, { start, end }) : f.createReadStream({ start, end });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

// Première image que ffmpeg copiera pour un saut à t (l'image clé d'avant, pas forcément la plus proche) : on le lui demande
// plutôt que de le deviner. Horodatages de la source, en secondes ; `dts` = l'instant où la piste vidéo commence.
const copyStarts = new Map();
async function copyStart(id, idx, t) {
  const key = `${id}:${idx}:${t.toFixed(3)}`;
  if (copyStarts.has(key)) return copyStarts.get(key);
  const out = (await run('ffmpeg', ['-v', 'error', ...(t > 0 ? ['-ss', t.toFixed(3)] : []), '-i', streamUrl(id, idx), '-map', '0:v:0', '-c:v', 'copy', '-copyts', '-frames:v', '1', '-f', 'framecrc', '-'], { timeout: 25000 })).toString();
  const tb = /#tb 0: (\d+)\/(\d+)/.exec(out), row = out.split('\n').find(l => /^\s*0,/.test(l))?.split(',').map(x => +x);
  if (!tb || !row || !isFinite(row[2])) throw new Error('image clé introuvable');
  const unit = +tb[1] / +tb[2], pts = row[2] * unit, r = { pts, dts: isFinite(row[1]) ? Math.min(pts, row[1] * unit) : pts };
  if (copyStarts.size > 300) copyStarts.delete(copyStarts.keys().next().value);
  copyStarts.set(key, r);
  return r;
}
const AAC_LEAD = 1024 / 48000; // l'encodeur AAC ajoute un paquet d'amorce : tout le flux commence 21 ms plus tard

async function serveVideo(req, res, id, idx, q) {
  if (!HAS_FFMPEG) return json(res, { error: 'ffmpeg absent' }, 501);
  await fileOf(id, idx);
  const info = await probe(id, idx).catch(() => null);
  const t = Math.max(0, +q.get('t') || 0), a = Math.max(0, +q.get('a') || 0);
  const ad = Math.max(-10, Math.min(10, (+q.get('ad') || 0) / 1000)); // réglage manuel : retard du son en secondes (négatif = son plus tôt)
  // Qualité choisie dans le lecteur : largeur maximale, débit (encodeur matériel), finesse (encodeur logiciel).
  const [W, rate, crf] = { 1080: [1920, '6M', 21], 720: [1280, '3M', 23], 480: [854, '1400k', 25] }[q.get('q')] || [1920, '7M', 22];
  const copy = !q.get('q') && q.get('v') !== 'h264' && info?.video && COPY_OK.has(info.video.codec);
  const vf = `scale='min(${W},iw)':-2,format=yuv420p`;
  const vArgs = copy ? ['-c:v', 'copy', ...(info.video.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]
    : HW_H264 ? ['-c:v', 'h264_videotoolbox', '-b:v', rate, '-vf', vf, '-g', '48']
      : ['-c:v', 'libx264', '-preset', os.cpus().length <= 2 ? 'superfast' : 'veryfast', '-bf', '0', '-crf', String(crf), '-maxrate', rate, '-bufsize', rate, '-vf', vf, '-g', '48']; // -bf 0 : pas d'images réordonnées, sinon l'image prend du retard sur le son
  // Son et image doivent partir du même instant, sans trou au début : beaucoup de navigateurs jouent le son bout à bout
  // sans tenir compte d'un trou d'horodatage. En copie, la vidéo ne peut partir que d'une image clé (souvent avant t) :
  // on lit donc le son une seconde fois, depuis l'instant exact où la vidéo démarre. `base` = cet instant dans la source.
  const start = info?.start || 0, url = streamUrl(id, idx), SR = 48000;
  let base = t + start;
  if (copy) { try { base = (await copyStart(id, idx, t)).dts; } catch {} }
  const own = copy || ad !== 0;                       // le son a sa propre lecture du fichier
  const aAbs = base - ad, aRel = aAbs - start;        // où le son doit commencer dans la source
  const aArgs = info && !info.audio.length ? [] : ['-af', `aresample=${SR}:async=1:first_pts=${Math.round(aAbs * SR)}${ad ? `,asetpts=PTS+(${ad})/TB` : ''}`, '-c:a', 'aac', '-ac', '2', '-b:a', '192k'];
  const args = ['-hide_banner', '-loglevel', 'error', '-copyts', ...(t > 0 ? ['-ss', t.toFixed(3)] : []), '-i', url, ...(own ? [...(aRel > 0 ? ['-ss', aRel.toFixed(6)] : []), '-i', url] : []),
    '-map', '0:v:0', '-map', `${own ? 1 : 0}:a:${a}?`, ...vArgs, ...aArgs, '-sn', '-dn', '-map_chapters', '-1', '-output_ts_offset', (-base).toFixed(6), '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let sent = false, err = '';
  p.stderr.on('data', d => { if (err.length < 2000) err += d; });
  p.stdout.once('data', () => { sent = true; res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' }); });
  p.stdout.on('data', d => { if (!res.write(d)) { p.stdout.pause(); res.once('drain', () => p.stdout.resume()); } });
  p.on('close', () => { if (!sent) { if (err) console.error('[ffmpeg]', err.trim().split('\n').pop()); json(res, { error: 'conversion impossible' }, 500); } else res.end(); });
  p.on('error', () => res.destroy());
  res.on('close', () => p.kill('SIGKILL'));
}

// ───────────────────────── profils ─────────────────────────
// Chaque profil a son lien privé (sa clé), sa progression de lecture et sa liste. Le premier profil est l'administrateur :
// lui seul gère les profils, les réglages, et peut supprimer n'importe quel titre.
const MAX_PROFILES = 12, AVATARS = 8;
const newKey = () => crypto.randomBytes(18).toString('base64url');
lib.profiles ||= {};
if (!Object.values(lib.profiles).some(p => p.admin)) {
  const id = 'p' + crypto.randomBytes(4).toString('hex');
  lib.profiles = { [id]: { id, name: 'Moi', avatar: 0, admin: true, canAdd: true, key: lib.config.key || newKey(), createdAt: Date.now() }, ...lib.profiles };
  delete lib.config.key;
  // La progression et la liste d'avant les profils reviennent au premier profil.
  for (const e of Object.values(lib.titles)) {
    if (e.watch) (e.watchBy ||= {})[id] = e.watch;
    if (e.myList) (e.listBy ||= {})[id] = true;
    delete e.watch; delete e.myList;
  }
  try { fs.writeFileSync(LIB_FILE, JSON.stringify(lib)); } catch {}
}
const adminProfile = () => Object.values(lib.profiles).find(p => p.admin);
const KEY = adminProfile().key;
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const profileByKey = k => (k && Object.values(lib.profiles).find(p => safeEq(String(k), p.key))) || null;
const pub = p => ({ id: p.id, name: p.name, avatar: p.avatar, admin: !!p.admin, canAdd: !!p.canAdd });
const cleanName = v => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
const cookieOf = (req, name) => new RegExp('(?:^|;\\s*)' + name + '=([^;]+)').exec(req.headers.cookie || '')?.[1] || '';
const cookieTail = req => `; Path=/; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
const deny = (res, msg = 'Seul l\'administrateur peut faire ça.') => json(res, { error: msg }, 403);

async function profilesApi(req, res, { M, id, c, boss, acct }) {
  const readBody = async () => JSON.parse((await body(req, 4096)).toString() || '{}');
  if (!id && M === 'POST') {
    if (!boss) return deny(res);
    if (Object.keys(lib.profiles).length >= MAX_PROFILES) return json(res, { error: `Pas plus de ${MAX_PROFILES} profils.` }, 400);
    const j = await readBody(), name = cleanName(j.name);
    if (!name) return json(res, { error: 'Donne un nom à ce profil.' }, 400);
    const pid = 'p' + crypto.randomBytes(4).toString('hex');
    lib.profiles[pid] = { id: pid, name, avatar: Math.abs(+j.avatar || 0) % AVATARS, admin: false, canAdd: j.canAdd !== false, key: newKey(), createdAt: Date.now() };
    save();
    return json(res, pub(lib.profiles[pid]));
  }
  const p = lib.profiles[id];
  if (!p) return json(res, { error: 'profil inconnu' }, 404);
  if (M === 'POST' && !c) { // modifier : l'administrateur, ou chacun pour son nom et sa couleur
    if (!boss && acct.id !== p.id) return deny(res);
    const j = await readBody();
    if ('name' in j) { const name = cleanName(j.name); if (!name) return json(res, { error: 'Donne un nom à ce profil.' }, 400); p.name = name; }
    if ('avatar' in j) p.avatar = Math.abs(+j.avatar || 0) % AVATARS;
    if (boss && 'canAdd' in j && !p.admin) p.canAdd = !!j.canAdd;
    save();
    return json(res, pub(p));
  }
  if (!boss) return deny(res);
  if (M === 'GET' && c === 'link') {
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    const proto = req.headers['x-forwarded-proto'] || 'http';
    return json(res, { link: `${proto}://${host}/?k=${p.key}`, local: /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) });
  }
  if (p.admin) return json(res, { error: 'Le profil administrateur ne peut être ni supprimé ni changé de lien.' }, 400);
  if (M === 'POST' && c === 'renew') { p.key = newKey(); save(); return json(res, { ok: true }); }
  if (M === 'DELETE') {
    delete lib.profiles[id];
    for (const e of Object.values(lib.titles)) { delete e.watchBy?.[id]; delete e.listBy?.[id]; }
    save();
    return json(res, { ok: true });
  }
  return json(res, { error: 'route inconnue' }, 404);
}

// ───────────────────────── calage automatique des sous-titres ─────────────────────────
async function subVtt(id, idx, kind, ref) {
  if (kind === 'u' && /^[a-z0-9]+$/.test(ref || '')) return fsp.readFile(path.join(SUBS, `${id}_${idx}_u${ref}.vtt`), 'utf8');
  if (kind === 'f') {
    const { f } = await fileOf(id, +ref), ext = path.extname(f.name).toLowerCase();
    if (SUB_EXT.has(ext) && f.length <= 8 << 20) return toVtt(Buffer.from(await f.arrayBuffer()), ext);
  }
  if (kind === 'e' && Number.isInteger(+ref)) {
    const cache = path.join(SUBS, `${id}_${idx}_e${+ref}.vtt`);
    if (fs.existsSync(cache)) return fsp.readFile(cache, 'utf8');
    await fileOf(id, idx);
    return (await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', streamUrl(id, idx), '-map', `0:${+ref}`, '-f', 'webvtt', 'pipe:1'], { timeout: 240000 })).toString();
  }
  throw Object.assign(new Error('Sous-titres introuvables.'), { status: 404 });
}
const speechCache = new Map();
let syncQueue = Promise.resolve();
// Bande « ça parle » d'un fichier (gardée en mémoire et sur le disque : l'analyse décode 45 minutes de son).
async function speechOf(id, idx, audio, timeout, low) {
  await fileOf(id, idx);
  const info = await probe(id, idx), key = `${id}:${idx}:${audio}`, file = path.join(SUBS, `${id}_${idx}_voix${audio}.bin`);
  if (!info.audio[audio]) throw Object.assign(new Error('Ce fichier n\'a pas de son à analyser.'), { status: 422 });
  let sp = speechCache.get(key);
  if (!sp) {
    try { const b = await fsp.readFile(file); sp = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); } catch {}
    if (!sp) { sp = await speechTrack(streamUrl(id, idx), { audio, channels: info.audio[audio].channels, ...(timeout ? { timeout } : {}), low: !!low }); fsp.writeFile(file, Buffer.from(sp.buffer, sp.byteOffset, sp.byteLength)).catch(() => {}); }
    if (speechCache.size >= 3) speechCache.delete(speechCache.keys().next().value);
    speechCache.set(key, sp);
  }
  return sp;
}
const sure = r => !!r && r.z >= 5 && r.margin >= 1.4;
function subSync(id, idx, kind, ref, audio) {
  // une analyse à la fois
  const job = syncQueue.then(async () => {
    const unsure = () => Object.assign(new Error('Calage automatique impossible : je ne retrouve pas assez nettement les dialogues dans le son (film très musical, ou sous-titres d\'une autre version du film). Règle-les avec − et +.'), { status: 422 });
    const cues = parseCues(await subVtt(id, idx, kind, ref).catch(e => { throw e.status ? e : Object.assign(new Error('Sous-titres introuvables.'), { status: 404 }); }));
    if (cues.length < 20) throw unsure();
    const r = align(cues, await speechOf(id, idx, audio));
    if (!sure(r)) throw unsure();
    const shift = Math.round(r.shift * 10) / 10;
    return { shift: r.ratio === 1 && Math.abs(r.shift) < 0.15 ? 0 : shift, scale: r.ratio === 1 ? 1 : +r.ratio.toFixed(6) };
  });
  syncQueue = job.catch(() => {});
  return job;
}

// ───────────────────────── sous-titres cherchés sur internet ─────────────────────────
// On récupère les quelques sous-titres les plus proches de cette copie du film, puis on garde celui qui tombe
// le mieux sur les dialogues (même analyse que le calage automatique) et on l'enregistre déjà calé.
const inSync = fn => { const job = syncQueue.then(fn); syncQueue = job.catch(() => {}); return job; };
const oops = (status, msg) => Object.assign(new Error(msg), { status });
let sidSeq = 0;
const newSid = () => Date.now().toString(36) + (sidSeq++ % 36).toString(36);
const wholeFile = (id, idx) => { const t = active.get(id); return t?.ready ? t.files[idx]?.progress >= 1 : !!lib.titles[id]?.done; };
const subFile = (id, idx, sid) => path.join(SUBS, `${id}_${idx}_u${sid}.vtt`);

// Les sous-titres candidats pour un fichier, du plus proche de cette copie au plus éloigné (déjà téléchargés et lus).
async function subCands(id, idx, lang, skip) {
  const e = lib.titles[id], f = e?.files?.[idx], name = SUB_LANGS[lang]?.[0];
  if (!f || !name) throw oops(404, 'Sous-titres introuvables.');
  const p = parseName(e.rawName || f.name), fp = parseName(f.name), series = fp.season != null && fp.episode != null;
  if (!e.imdb) {
    // 1. la fiche notée par l'index de torrents pour ce torrent précis ; 2. sinon, le catalogue, par le nom
    if (!imdbHint.has(id)) await searchTorrents(`${p.title}${p.year ? ' ' + p.year : ''}`).catch(() => {});
    e.imdb = imdbHint.get(id) || await findImdb(p.title, p.year || fp.year, series) || (fp.title !== p.title ? await findImdb(fp.title, fp.year, series) : '') || await findImdbTmdb(p.title, p.year || fp.year, series, lib.config.tmdbKey);
    if (e.imdb) save();
  }
  if (!e.imdb) throw oops(404, 'Je n\'ai pas reconnu ce titre, donc pas de sous-titres trouvés. Importe un fichier .srt à la place.');
  const list = await listSubs(e.imdb, lang, `${e.rawName || ''} ${f.name}`, series ? fp.season : null, series ? fp.episode : null)
    .catch(() => { throw oops(502, 'Le site de sous-titres ne répond pas pour l\'instant. Réessaie dans une minute.'); });
  const pool = list.filter(x => !skip.has(x.id)).slice(0, 6);
  if (!pool.length) throw oops(404, list.length ? `Plus d'autres sous-titres en ${name.toLowerCase()} à essayer pour ce titre.` : `Aucun sous-titre en ${name.toLowerCase()} trouvé pour ce titre.`);
  let cands = (await Promise.all(pool.map(async c => { try { const vtt = cleanSub(await toVtt(await fetchSub(c.url), '.srt')); return { ...c, vtt, cues: parseCues(vtt) }; } catch { return null; } }))).filter(c => c && c.cues.length >= 20);
  const most = Math.max(0, ...cands.map(c => c.cues.length));
  cands = cands.filter(c => c.cues.length >= most * 0.4); // écarte les sous-titres « forcés » (seulement les passages en langue étrangère)
  if (!cands.length) throw oops(502, 'Les sous-titres trouvés sont illisibles. Réessaie, ou importe un fichier .srt.');
  return { e, name, cands };
}
// Parmi les candidats, celui qui tombe le plus nettement sur les dialogues (rien si aucun n'est sûr).
const bestAligned = (cands, sp) => cands.map(c => ({ c, r: align(c.cues, sp) })).filter(x => sure(x.r)).sort((a, b) => b.r.z - a.r.z)[0];
const timed = ok => (ok.r.ratio !== 1 || Math.abs(ok.r.shift) >= 0.15 ? retime(ok.c.vtt, ok.r.shift, ok.r.ratio) : ok.c.vtt);

// On garde le sous-titre qui tombe le mieux sur les dialogues (même analyse que le calage automatique), enregistré déjà calé.
// quick : sans analyser le son (fichier pas encore reçu) ; on prend alors le plus proche de cette copie d'après son nom.
async function subFindNow(id, idx, lang, audio, o = {}) {
  const { e, name, cands } = await subCands(id, idx, lang, new Set((lib.titles[id]?.subs?.[idx] || []).map(x => x.os).filter(Boolean)));
  let pick = cands[0], vtt = pick.vtt, checked = false, analysed = false;
  if (HAS_FFMPEG && !o.quick) {
    const whole = wholeFile(id, idx);
    const sp = await speechOf(id, idx, audio, whole ? 0 : 40000, o.auto).catch(() => null);
    if (sp) { analysed = whole; const ok = bestAligned(cands, sp); if (ok) { pick = ok.c; vtt = timed(ok); checked = true; } }
  }
  if (lib.titles[id] !== e) throw oops(404, 'Sous-titres introuvables.');
  const sid = newSid(), list0 = ((e.subs ||= {})[idx] ||= []);
  const n = list0.filter(x => x.label === name || x.label.startsWith(name + ' ')).length, label = n ? `${name} ${n + 1}` : name;
  await fsp.writeFile(subFile(id, idx, sid), vtt);
  list0.unshift({ id: sid, label, os: pick.id, web: true, ...(o.auto ? { auto: true, lang } : {}), ...(checked ? { checked: true } : analysed ? { tried: true } : {}) }); save();
  return { key: 'u/' + sid, label, checked, release: pick.release.slice(0, 120) };
}
const subFind = (id, idx, lang, audio) => inSync(() => subFindNow(id, idx, lang, audio));

// ───────────────────────── sous-titres cherchés tout seuls ─────────────────────────
// Dès qu'un titre est ajouté, on met ses sous-titres français et anglais dans les pistes (le plus proche de la copie).
// Une fois le fichier entièrement reçu, on vérifie sur le son lequel tombe sur les dialogues et on le recale.
const AUTO_LANGS = ['en', 'fr']; // le français en dernier : il arrive en tête des pistes
const autoBusy = new Set();
let autoQueue = Promise.resolve();
function autoSubs(id, idxs) {
  const e = lib.titles[id];
  if (!e?.files || lib.config.autoSubs === false) return;
  for (const idx of idxs) {
    const k = `${id}:${idx}`;
    if (autoBusy.has(k) || !e.files[idx]) continue;
    const st = ((e.autoSubs ||= {})[idx] ||= {}), own = subList(e, idx, null).filter(x => x.source !== 'internet').map(x => x.label.toLowerCase());
    for (const l of AUTO_LANGS) if (!st[l] && own.some(n => n.startsWith(SUB_LANGS[l][0].toLowerCase()))) st[l] = 'own'; // déjà fournie avec le torrent
    const todo = AUTO_LANGS.filter(l => !st[l] || st[l] === 'none' || (st[l] === 'vide' && Date.now() - (st.at || 0) > 3 * 864e5)); // rien trouvé : on réessaie trois jours plus tard
    const toCheck = () => (HAS_FFMPEG && wholeFile(id, idx) ? (lib.titles[id]?.subs?.[idx] || []).filter(x => x.auto && !x.checked && !x.tried) : []);
    if (!todo.length && !toCheck().length) continue;
    autoBusy.add(k);
    autoQueue = autoQueue.then(async () => {
      for (const lang of todo) {
        if (lib.titles[id] !== e) return;
        try {
          if (HAS_FFMPEG && wholeFile(id, idx)) await inSync(() => subFindNow(id, idx, lang, 0, { auto: true }));
          else await subFindNow(id, idx, lang, 0, { auto: true, quick: true });
          st[lang] = 'ok';
        } catch (err) { if (err.status === 404) { st[lang] = 'vide'; st.at = Date.now(); } else if (st[lang] === 'none') delete st[lang]; } // site en panne : on réessaiera au prochain passage
        save();
      }
      if (lib.titles[id] === e && toCheck().length) await inSync(() => autoCheck(id, idx, toCheck()));
    }).catch(err => console.error('[sous-titres]', err.message)).finally(() => autoBusy.delete(k));
  }
}
async function autoCheck(id, idx, pending) {
  const sp = await speechOf(id, idx, 0, 0, true).catch(() => null), e = lib.titles[id];
  if (!sp || !e) return;
  for (const x of pending) {
    const list = e.subs?.[idx] || [];
    if (!list.includes(x)) continue; // retiré entre-temps
    x.tried = true;
    try {
      const { cands } = await subCands(id, idx, x.lang, new Set(list.filter(y => y !== x).map(y => y.os).filter(Boolean)));
      const ok = bestAligned(cands, sp);
      if (ok && (e.subs?.[idx] || []).includes(x)) {
        const vtt = timed(ok);
        if (ok.c.id !== x.os || vtt !== ok.c.vtt) {
          // nouvelle clé : un réglage manuel fait sur l'ancienne version ne s'ajoute pas au calage
          const sid = newSid(), old = x.id;
          await fsp.writeFile(subFile(id, idx, sid), vtt);
          x.id = sid; x.os = ok.c.id;
          fsp.rm(subFile(id, idx, old), { force: true }).catch(() => {});
        }
        x.checked = true; delete x.tried;
      }
    } catch {}
    save();
  }
}
const autoFirst = id => { const e = lib.titles[id]; if (e) autoSubs(id, videosOf(e).slice(0, 8).map(f => f.idx)); };

async function api(req, res, url) {
  const seg = url.pathname.split('/').filter(Boolean).slice(1); // sans "api"
  const q = url.searchParams, M = req.method;
  const [a, id, c, d, e2] = seg;
  const idx = +c;
  // acct : le profil du lien utilisé ; me : le profil choisi (un administrateur peut passer sur un autre profil).
  const { acct, me } = req, boss = !!acct.admin;
  const view = e => ({ ...e, watch: e.watchBy?.[me.id] || {}, myList: !!e.listBy?.[me.id] });
  const mine = e => boss || e.addedBy === me.id;
  const sum = e => ({ ...summary(view(e)), mine: mine(e) });

  if (a === 'library' && M === 'GET') {
    const titles = Object.values(lib.titles).map(sum).sort((x, y) => y.addedAt - x.addedAt);
    for (const t of titles) if (t.ready && !t.paused && t.files[0] && !t.files[0].thumb) wantThumb(t.id, t.files[0].idx);
    const free = await freeBytes();
    return json(res, { titles, ffmpeg: HAS_FFMPEG, tmdb: !!lib.config.tmdbKey, place: PLACE, free: isFinite(free) ? free : null,
      me: pub(me), boss, canAdd: boss || !!me.canAdd, profiles: boss ? Object.values(lib.profiles).map(pub) : [pub(me)], notice: notice && Date.now() - notice.at < 90000 ? notice : null });
  }
  if (a === 'profiles') return profilesApi(req, res, { M, id, c, boss, acct });
  if (a === 'switch' && M === 'POST') {
    if (!boss) return deny(res);
    const j = JSON.parse((await body(req, 4096)).toString() || '{}');
    if (!lib.profiles[j.id]) return json(res, { error: 'profil inconnu' }, 404);
    res.setHeader('Set-Cookie', `vp=${j.id}; Max-Age=31536000${cookieTail(req)}`);
    return json(res, pub(lib.profiles[j.id]));
  }
  if (a === 'torrents' && M === 'POST' && !id) {
    if (!boss && !me.canAdd) return deny(res, 'Ton profil ne peut pas ajouter de titres.');
    const ct = req.headers['content-type'] || '';
    if (await freeBytes() < MIN_FREE) return json(res, { error: 'Le disque est presque plein. Supprime un titre avant d\'en ajouter un autre.' }, 507);
    let src;
    if (ct.includes('json')) {
      src = String(JSON.parse((await body(req, 1 << 20)).toString()).magnet || '').trim();
      if (!/^magnet:\?/i.test(src) && !/^[0-9a-f]{40}$/i.test(src)) return json(res, { error: 'Colle un lien magnet (il commence par « magnet:? ») ou dépose un fichier .torrent.' }, 400);
    } else src = await body(req, 12 << 20);
    try {
      const t0 = Date.now(), nid = await addNew(src), en = lib.titles[nid];
      if (en && !en.addedBy && en.addedAt >= t0) { en.addedBy = me.id; save(); }
      if (en && !en.imdb && imdbHint.has(nid)) { en.imdb = imdbHint.get(nid); save(); }
      fetchMeta(nid).catch(() => {});
      return json(res, { id: nid });
    } catch (err) { return json(res, { error: 'Torrent illisible : ' + err.message }, 400); }
  }
  if (a === 'search' && M === 'GET') {
    if (!boss && !me.canAdd) return deny(res, 'Ton profil ne peut pas ajouter de titres.');
    const data = await searchTorrents(q.get('q')), free = await freeBytes();
    return json(res, { source: data.source, results: data.results.map(r => ({ ...r, have: !!lib.titles[r.hash], fits: free - r.size >= MIN_FREE })) });
  }
  if ((a === 'catalog' || a === 'title' || a === 'browse') && M === 'GET') {
    if (!boss && !me.canAdd) return deny(res, 'Ton profil ne peut pas ajouter de titres.');
    const down = () => json(res, { error: 'Le catalogue ne répond pas pour l\'instant. Réessaie dans une minute.' }, 502);
    if (a === 'browse') { try { return json(res, { rows: await browse(q.get('page'), lib.config.tmdbKey) }); } catch { return down(); } }
    if (a === 'catalog') { try { return json(res, { items: await catalog(q.get('q'), lib.config.tmdbKey) }); } catch { return down(); } }
    const info = await titleInfo(q.get('key'), lib.config.tmdbKey).catch(() => undefined);
    if (info === undefined) return down();
    if (!info) return json(res, { error: 'Titre introuvable.' }, 404);
    let data = { results: [], source: '' }, error = '';
    try { data = await versionsFor(info); } catch (err) { error = err.message; }
    const free = await freeBytes(), w = { '1080p': 1, '720p': 0.7, '4K': 0.25, '480p': 0.3 };
    const results = data.results.map(r => ({ ...r, have: !!lib.titles[r.hash], fits: free - r.size >= MIN_FREE }));
    // version conseillée d'un film : beaucoup de sources, 1080p de préférence, pas une copie filmée en salle, pas un fichier énorme
    const score = r => (!r.fits || r.tags.includes('Filmé en salle') ? 0 : r.seeders * (w[r.tags[0]] || 0.5) * (r.size > 12e9 ? 0.3 : 1));
    const best = info.type === 'movie' ? [...results].sort((x, y) => score(y) - score(x))[0] : null;
    if (best && score(best) > 0) best.best = true;
    return json(res, { info, source: data.source, results, error });
  }
  if (a === 'config' && M === 'POST') {
    if (!boss) return deny(res);
    const j = JSON.parse((await body(req, 1 << 16)).toString());
    lib.config.tmdbKey = String(j.tmdbKey || '').trim().slice(0, 80); save();
    if (lib.config.tmdbKey) for (const k of Object.keys(lib.titles)) fetchMeta(k, true).catch(() => {});
    return json(res, { ok: true });
  }
  if (!lib.titles[id]) return json(res, { error: 'titre inconnu' }, 404);
  const entry = lib.titles[id];

  if (a === 'torrents') {
    if (M === 'POST' && c === 'mylist') { const L = (entry.listBy ||= {}); if (L[me.id]) delete L[me.id]; else L[me.id] = true; save(); return json(res, { myList: !!L[me.id] }); }
    if (!mine(entry)) return deny(res, 'Seul l\'administrateur ou la personne qui a ajouté ce titre peut faire ça.');
    if (M === 'DELETE') { await removeTitle(id); return json(res, { ok: true }); }
    if (M === 'POST' && c === 'pause') { entry.paused = true; await stop(id); save(); return json(res, { ok: true }); }
    if (M === 'POST' && c === 'resume') { entry.paused = false; start(id); save(); return json(res, { ok: true }); }
  }
  if (a === 'stream' || a === 'download') return serveStream(req, res, id, idx, a === 'download');
  if (a === 'video') return serveVideo(req, res, id, idx, q);
  if (a === 'play') {
    await fileOf(id, idx);
    const info = await probe(id, idx).catch(() => null);
    const ext = path.extname(entry.files[idx].name).toLowerCase();
    const direct = !HAS_FFMPEG || (DIRECT_EXT.has(ext) && (!info || ((!info.video || V_OK.has(info.video.codec)) && (!info.audio.length || A_OK.has(info.audio[0].codec)))));
    const s = sum(entry); const pos = s.files.findIndex(f => f.idx === idx);
    autoSubs(id, [idx, ...(s.kind === 'series' && s.files[pos + 1] ? [s.files[pos + 1].idx] : [])]);
    return json(res, {
      subsPending: autoBusy.has(`${id}:${idx}`),
      mode: direct ? 'direct' : 'convert', video: info?.video ? { width: info.video.width, height: info.video.height } : null, copy: !!(info?.video && COPY_OK.has(info.video.codec)), duration: info?.duration || 0,
      audio: (info?.audio || []).map(x => ({ n: x.n, label: [langName(x.lang) || 'Piste ' + (x.n + 1), x.title && x.title !== langName(x.lang) && x.title.length <= 24 ? x.title : '', x.channels > 2 ? x.channels === 6 ? '5.1' : x.channels + ' canaux' : ''].filter(Boolean).join(' · ') })),
      subs: subList(entry, idx, info), title: s.name, kind: s.kind, file: s.files[pos] || null, next: s.kind === 'series' ? s.files[pos + 1] || null : null, episodes: s.kind === 'series' ? s.files : [], resume: entry.watchBy?.[me.id]?.[idx]?.t || 0,
    });
  }
  if (a === 'keyframe') {
    const t = Math.max(0, +q.get('t') || 0);
    if (!HAS_FFMPEG || t === 0) return json(res, { t });
    try {
      const info = await probe(id, idx), k = (await copyStart(id, idx, t)).dts - (info.start || 0) - (info.audio.length ? AAC_LEAD : 0);
      return json(res, { t: k <= t + 1 ? Math.max(0, k) : t });
    } catch { return json(res, { t }); }
  }
  if (a === 'progress' && M === 'POST') {
    const j = JSON.parse((await body(req, 4096)).toString());
    ((entry.watchBy ||= {})[me.id] ||= {})[idx] = { t: Math.max(0, +j.t || 0), d: Math.max(0, +j.d || 0), at: Date.now() }; save();
    return json(res, { ok: true });
  }
  if (a === 'thumb') {
    const f = thumbPath(id, idx);
    if (fs.existsSync(f)) { res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' }); return fs.createReadStream(f).pipe(res); }
    if (!entry.paused && entry.files) wantThumb(id, idx);
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(placeholder(entry.rawName || id));
  }
  if (a === 'subsync' && M === 'GET') {
    if (!HAS_FFMPEG) return json(res, { error: 'Le calage automatique demande ffmpeg.' }, 501);
    try { return json(res, await subSync(id, idx, d, e2, Math.max(0, +q.get('a') || 0))); }
    catch (err) { return json(res, { error: err.status ? err.message : 'Calage automatique impossible pour l\'instant : le son du film n\'a pas pu être lu (fichier pas assez téléchargé ?). Règle les sous-titres avec − et +.' }, err.status || 500); }
  }
  if (a === 'sublist' && M === 'GET') return json(res, { subs: subList(entry, idx, await probe(id, idx).catch(() => null)), pending: autoBusy.has(`${id}:${idx}`) });
  if (a === 'subfind' && M === 'GET') {
    try { return json(res, await subFind(id, idx, q.get('lang') || 'fr', Math.max(0, +q.get('a') || 0))); }
    catch (err) { return json(res, { error: err.status ? err.message : 'La recherche de sous-titres a échoué. Réessaie dans une minute.' }, err.status || 500); }
  }
  if (a === 'subs') {
    if (M === 'POST') {
      const name = String(q.get('name') || 'sous-titres.srt'); const ext = path.extname(name).toLowerCase();
      if (!SUB_EXT.has(ext)) return json(res, { error: 'Formats acceptés : .srt, .vtt, .ass' }, 400);
      const vtt = await toVtt(await body(req, 8 << 20), ext);
      if (!/-->/.test(vtt)) return json(res, { error: 'Ce fichier ne contient aucun sous-titre lisible.' }, 400);
      const sid = Date.now().toString(36);
      await fsp.writeFile(path.join(SUBS, `${id}_${idx}_u${sid}.vtt`), vtt);
      ((entry.subs ||= {})[idx] ||= []).unshift({ id: sid, label: path.basename(name, ext) }); save();
      return json(res, { key: 'u/' + sid, label: path.basename(name, ext) });
    }
    if (M === 'DELETE' && d === 'u') {
      entry.subs[idx] = (entry.subs?.[idx] || []).filter(x => x.id !== e2); save();
      if (/^[a-z0-9]+$/.test(e2 || '')) await fsp.rm(path.join(SUBS, `${id}_${idx}_u${e2}.vtt`), { force: true });
      return json(res, { ok: true });
    }
    const send = text => { res.writeHead(200, { 'Content-Type': MIME['.vtt'], 'Cache-Control': 'no-store' }); res.end(text); };
    if (d === 'u') {
      if (!/^[a-z0-9]+$/.test(e2 || '')) return json(res, { error: 'introuvable' }, 404);
      return send(await fsp.readFile(path.join(SUBS, `${id}_${idx}_u${e2}.vtt`), 'utf8'));
    }
    if (d === 'f') {
      const { f } = await fileOf(id, +e2);
      if (!SUB_EXT.has(path.extname(f.name).toLowerCase()) || f.length > 8 << 20) return json(res, { error: 'introuvable' }, 404);
      return send(await toVtt(Buffer.from(await f.arrayBuffer()), path.extname(f.name).toLowerCase()));
    }
    if (d === 'e') {
      const n = +e2, cache = path.join(SUBS, `${id}_${idx}_e${n}.vtt`);
      if (fs.existsSync(cache)) return send(await fsp.readFile(cache, 'utf8'));
      if (!HAS_FFMPEG) return json(res, { error: 'ffmpeg absent' }, 501);
      await fileOf(id, idx);
      res.writeHead(200, { 'Content-Type': MIME['.vtt'], 'Cache-Control': 'no-store' });
      const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', streamUrl(id, idx), '-map', `0:${n}`, '-f', 'webvtt', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      const parts = [];
      p.stdout.on('data', x => { parts.push(x); res.write(x); });
      p.on('close', code => { res.end(); if (code === 0 && parts.length) fsp.writeFile(cache, Buffer.concat(parts)).catch(() => {}); });
      res.on('close', () => { if (p.exitCode === null) p.kill('SIGKILL'); });
      return;
    }
  }
  json(res, { error: 'route inconnue' }, 404);
}

const isLocal = req => !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'] && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    // Une autre page web ne doit pas pouvoir piloter l'appli : on refuse les requêtes venues d'un autre site.
    const origin = req.headers.origin;
    if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
      let host = ''; try { host = new URL(origin).host; } catch {}
      if (host !== req.headers.host && host !== req.headers['x-forwarded-host']) return json(res, { error: 'origine refusée' }, 403);
    }
    // Hors de cet ordinateur (tunnel, autre appareil du réseau) : il faut le lien privé, gardé ensuite dans un cookie.
    // Chaque lien privé ouvre le profil auquel il appartient.
    let acct;
    if (!isLocal(req)) {
      const byLink = profileByKey(url.searchParams.get('k'));
      if (byLink) { res.writeHead(302, { 'Set-Cookie': [`vk=${byLink.key}; Max-Age=31536000${cookieTail(req)}`, `vp=; Max-Age=0${cookieTail(req)}`], Location: '/' }); return res.end(); }
      acct = profileByKey(cookieOf(req, 'vk'));
      if (!acct) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Accès privé. Ouvre ton lien complet, celui qui finit par ?k=…'); }
    } else {
      if (url.pathname === '/api/key') return json(res, { key: KEY });
      acct = adminProfile(); // sur l'ordinateur lui-même : pas de lien à présenter
    }
    req.acct = acct;
    req.me = (acct.admin && lib.profiles[cookieOf(req, 'vp')]) || acct;
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || !path.extname(rel)) rel = '/index.html';
    const file = path.join(PUBLIC, path.normalize(rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
    const data = await fsp.readFile(file).catch(() => null);
    if (!data) { res.writeHead(404); return res.end('Introuvable'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': file.includes('fonts') ? 'public, max-age=604800' : 'no-cache' });
    res.end(data);
  } catch (e) {
    if (!res.headersSent) json(res, { error: e.message || 'erreur' }, e.status || 500); else res.destroy();
  }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `\n  VALFLIX tourne déjà : ouvre http://localhost:${PORT}\n` : e.message); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log(`\n  VALFLIX est lancé → http://localhost:${PORT}\n  Téléchargements : ${DL}\n  ffmpeg : ${HAS_FFMPEG ? 'oui' : 'NON (seuls les fichiers .mp4/.webm seront lisibles)'}\n`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
    const ip = Object.values(os.networkInterfaces()).flat().find(n => n && n.family === 'IPv4' && !n.internal)?.address;
    if (ip) console.log(`  Autres appareils du même Wi-Fi → http://${ip}:${PORT}/?k=${KEY}\n`);
  }
  for (const e of Object.values(lib.titles)) if (!e.paused) { try { start(e.id); } catch (err) { console.error(err.message); } }
  (async () => { for (const e of Object.values(lib.titles)) if (!e.meta) await fetchMeta(e.id).catch(() => {}); })();
});
process.on('uncaughtException', e => console.error('[erreur]', e.message));
process.on('unhandledRejection', e => console.error('[erreur]', e?.message || e));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const [id, t] of active) if (lib.titles[id]) lib.titles[id].progress = t.progress; try { fs.writeFileSync(LIB_FILE, JSON.stringify(lib)); } catch {} process.exit(0); });
