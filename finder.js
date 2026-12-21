// Recherche sur internet : torrents (index public The Pirate Bay, Torrents-CSV en secours) et sous-titres (OpenSubtitles).
// Aucune clé à fournir. Rien n'est téléchargé ici à part du texte : la liste des résultats et les fichiers de sous-titres.
import { parseName } from './public/shared.js';

const HEAD = { 'User-Agent': 'Mozilla/5.0 (VALFLIX)', Accept: 'application/json' };
async function getJson(url, ms = 12000) {
  const r = await fetch(url, { headers: HEAD, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// ───────────────────────── torrents ─────────────────────────
const TRACKERS = ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce', 'udp://tracker.torrent.eu.org:451/announce', 'udp://exodus.desync.com:6969/announce', 'udp://open.demonii.com:1337/announce', 'udp://tracker.dler.org:6969/announce', 'udp://explodie.org:6969/announce'];
export const magnetOf = (hash, name) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(name)}${TRACKERS.map(t => '&tr=' + encodeURIComponent(t)).join('')}`;

// Ce qu'on lit dans le nom d'un torrent : taille d'image, langue, et les copies filmées en salle (à éviter).
export function tagsOf(name) {
  const s = name.replace(/[._]/g, ' '), out = [];
  const q = /\b(2160p|4k)\b/i.test(s) ? '4K' : /\b1080p\b/i.test(s) ? '1080p' : /\b720p\b/i.test(s) ? '720p' : /\buhd\b/i.test(s) ? '4K' : /\b(480p|dvdrip|xvid)\b/i.test(s) ? '480p' : '';
  if (q) out.push(q);
  if (/\b(truefrench|french|vff|vfq|vf2?|vfi)\b/i.test(s)) out.push('VF');
  if (/\bmulti\b/i.test(s)) out.push('Multi');
  if (/\b(vostfr|subfrench)\b/i.test(s)) out.push('VOSTFR');
  if (/\b(cam|camrip|hdcam|ts|hdts|telesync|tc|telecine)\b/i.test(s)) out.push('Filmé en salle');
  return out;
}
const LOOKS_VIDEO = /\b(2160p|1080p|720p|480p|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|hdtv|hdrip|dvdrip|x264|x265|h\.?264|h\.?265|hevc|xvid|s\d{1,2}e\d{1,3})\b/i;
const ADULT = /\b(xxx|porn|hentai|brazzers|onlyfans)\b/i;

const found = new Map();              // recherche → { at, data }
export const imdbHint = new Map();   // empreinte du torrent → fiche IMDb (sert ensuite à trouver les sous-titres)

async function fromPirateBay(q) {
  const j = await getJson(`https://apibay.org/q.php?q=${encodeURIComponent(q)}&cat=200`);
  if (!Array.isArray(j)) throw new Error('réponse inattendue');
  return j.filter(x => /^[0-9a-f]{40}$/i.test(x.info_hash) && !/^0+$/.test(x.info_hash))
    .map(x => ({ hash: x.info_hash.toLowerCase(), name: String(x.name), size: +x.size || 0, seeders: +x.seeders || 0, imdb: /^tt\d+$/.test(x.imdb) ? x.imdb : '', trusted: x.status === 'vip' || x.status === 'trusted' }));
}
async function fromCsv(q) {
  const j = await getJson(`https://torrents-csv.com/service/search?q=${encodeURIComponent(q)}&size=60`);
  return (j.torrents || []).filter(x => /^[0-9a-f]{40}$/i.test(x.infohash) && LOOKS_VIDEO.test(x.name))
    .map(x => ({ hash: x.infohash.toLowerCase(), name: String(x.name), size: +x.size_bytes || 0, seeders: +x.seeders || 0, imdb: '', trusted: false }));
}
export async function searchTorrents(query) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 80), key = q.toLowerCase();
  if (q.length < 2) return { results: [], source: '' };
  const hit = found.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  let list, source = 'The Pirate Bay';
  try { list = await fromPirateBay(q); }
  catch { source = 'Torrents-CSV'; try { list = await fromCsv(q); } catch { throw Object.assign(new Error('Les sites de torrents ne répondent pas pour l\'instant. Réessaie dans une minute, ou colle un lien magnet.'), { status: 502 }); } }
  const seen = new Set();
  const results = list.filter(x => x.seeders > 0 && !ADULT.test(x.name) && !seen.has(x.hash) && seen.add(x.hash))
    .sort((a, b) => b.seeders - a.seeders).slice(0, 40)
    .map(x => { const p = parseName(x.name); if (x.imdb) imdbHint.set(x.hash, x.imdb); return { hash: x.hash, name: x.name, title: p.title, year: p.year, season: p.season, episode: p.episode, size: x.size, seeders: x.seeders, trusted: x.trusted, tags: tagsOf(x.name), magnet: magnetOf(x.hash, x.name) }; });
  if (imdbHint.size > 3000) for (const k of [...imdbHint.keys()].slice(0, 1000)) imdbHint.delete(k);
  const data = { results, source };
  if (found.size > 200) found.delete(found.keys().next().value);
  found.set(key, { at: Date.now(), data });
  return data;
}

// ───────────────────────── sous-titres ─────────────────────────
export const SUB_LANGS = { fr: ['Français', 'fra', 'fre'], en: ['Anglais', 'eng'], es: ['Espagnol', 'spa'], it: ['Italien', 'ita'], de: ['Allemand', 'deu', 'ger'], pt: ['Portugais', 'por', 'pob'], ar: ['Arabe', 'ara'] };
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Fiche IMDb d'un titre à partir de son nom (catalogue public Cinemeta).
export async function findImdb(title, year, series) {
  const want = norm(title); if (!want) return '';
  for (const type of series ? ['series', 'movie'] : ['movie', 'series']) {
    let metas = [];
    try { metas = (await getJson(`https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(title)}.json`)).metas || []; } catch { continue; }
    const close = metas.filter(m => { const n = norm(m.name); return n === want || n.startsWith(want + ' ') || want.startsWith(n + ' '); });
    const hit = (year && close.find(m => String(m.releaseInfo || '').startsWith(String(year)))) || close.find(m => norm(m.name) === want) || close[0];
    if (hit && /^tt\d+$/.test(hit.id)) return hit.id;
  }
  return '';
}

const SOURCES = [/\b(blu-?ray|bdrip|brrip|bdremux|remux)\b/i, /\b(web-?dl|webrip|web|amzn|nf)\b/i, /\bhdtv\b/i, /\b(dvdrip|dvdr|dvd)\b/i, /\b(hdrip|xvid)\b/i];
const sourceOf = s => SOURCES.findIndex(r => r.test(s));
const groupOf = s => (/-([a-z0-9]{2,})(?:\[[^\]]*\])?(?:\.[a-z0-9]{2,4})?$/i.exec(String(s).trim())?.[1] || '').toLowerCase().replace(/\d+$/, '');
// Les sous-titres faits pour la même copie du film (même équipe, même origine) passent devant.
function closeness(sub, release) {
  const a = `${sub.movieReleaseName || ''} ${sub.subtitleFileName || ''}`.replace(/[._]/g, ' '), b = release.replace(/[._]/g, ' ');
  let n = 0;
  const g = groupOf(release); if (g && norm(a).split(' ').includes(g)) n += 5;
  const sa = sourceOf(a), sb = sourceOf(b); if (sa >= 0 && sa === sb) n += 3; else if (sa >= 0 && sb >= 0) n -= 1;
  const qa = /\b(2160p|1080p|720p|480p)\b/i.exec(a)?.[1], qb = /\b(2160p|1080p|720p|480p)\b/i.exec(b)?.[1]; if (qa && qb && qa.toLowerCase() === qb.toLowerCase()) n += 1;
  if (/\b(forced|forces?)\b/i.test(a)) n -= 6;
  return n;
}
export async function listSubs(imdb, lang, release, season, episode) {
  const codes = (SUB_LANGS[lang] || SUB_LANGS.fr).slice(1);
  const where = season != null && episode != null ? `series/${imdb}:${season}:${episode}` : `movie/${imdb}`;
  const j = await getJson(`https://opensubtitles-v3.strem.io/subtitles/${where}.json`, 20000);
  return (j.subtitles || []).filter(x => codes.includes(x.lang) && /^https:\/\/[a-z0-9.-]+\.strem\.io\//i.test(x.url || ''))
    .map((x, i) => ({ id: String(x.id), url: x.url, release: String(x.movieReleaseName || x.subtitleFileName || ''), score: closeness(x, release), i }))
    .sort((a, b) => b.score - a.score || a.i - b.i);
}
export async function fetchSub(url) {
  if (!/^https:\/\/[a-z0-9.-]+\.strem\.io\//i.test(url)) throw new Error('adresse refusée');
  const r = await fetch(url, { headers: { 'User-Agent': HEAD['User-Agent'] }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 3 << 20) throw new Error('fichier trop gros');
  return buf;
}
// Décale (et, au besoin, étire) tous les horaires d'un fichier de sous-titres.
export function retime(vtt, shift, scale = 1) {
  const fmt = x => { const ms = Math.max(0, Math.round(x * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
  return vtt.split('\n').map(line => !line.includes('-->') ? line : line.replace(/(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{1,3})/g, (_, h, m, s, ms) => fmt(((+h || 0) * 3600 + +m * 60 + +s + +(ms + '00').slice(0, 3) / 1000) * scale + shift))).join('\n');
}
