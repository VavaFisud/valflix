// Recherche sur internet : torrents (index public The Pirate Bay, Torrents-CSV en secours) et sous-titres (OpenSubtitles).
// Aucune clé à fournir. Rien n'est téléchargé ici à part du texte : la liste des résultats et les fichiers de sous-titres.
import { gunzipSync } from 'node:zlib';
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

// Série : un épisode, une saison entière ou toute la série ?
function packOf(name, p) {
  if (p.episode != null) return { season: p.season, episode: p.episode, whole: false };
  const s = name.replace(/[._]/g, ' ');
  if (/\b(complete series|the complete|int[ée]grale|S\d{1,2}\s*-\s*S?\d{1,2}|seasons?\s*\d{1,2}\s*(?:-|to|a|à|&)\s*\d{1,2})\b/i.test(s)) return { season: null, episode: null, whole: true };
  const m = /\b(?:S|season|saison)\s*(\d{1,2})\b/i.exec(s);
  return { season: m ? +m[1] : null, episode: null, whole: false };
}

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
    .map(x => { const p = parseName(x.name); if (x.imdb) imdbHint.set(x.hash, x.imdb); return { hash: x.hash, name: x.name, title: p.title, year: p.year, ...packOf(x.name, p), size: x.size, seeders: x.seeders, trusted: x.trusted, tags: tagsOf(x.name), magnet: magnetOf(x.hash, x.name) }; });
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
const SUB_HOSTS = /^https:\/\/(?:[a-z0-9.-]+\.strem\.io|dl\.opensubtitles\.org)\//i;
const rank = list => list.sort((a, b) => b.score - a.score || a.i - b.i);
// Source principale : le catalogue de sous-titres de Stremio (OpenSubtitles), quelques fichiers par langue.
async function listSubsMain(imdb, codes, release, season, episode) {
  const where = season != null && episode != null ? `series/${imdb}:${season}:${episode}` : `movie/${imdb}`;
  const j = await getJson(`https://opensubtitles-v3.strem.io/subtitles/${where}.json`, 20000);
  return rank((j.subtitles || []).filter(x => codes.includes(x.lang) && SUB_HOSTS.test(x.url || ''))
    .map((x, i) => ({ id: String(x.id), url: x.url, release: String(x.movieReleaseName || x.subtitleFileName || ''), score: closeness(x, release), i })));
}
// Source de secours : la recherche publique d'OpenSubtitles, pour les langues absentes de la première (souvent le français).
async function listSubsOld(imdb, codes, release, season, episode) {
  const code = codes.includes('fre') ? 'fre' : codes.includes('ger') ? 'ger' : codes[0], num = String(+imdb.slice(2));
  const where = season != null && episode != null ? `episode-${episode}/imdbid-${num}/season-${season}` : `imdbid-${num}`;
  const r = await fetch(`https://rest.opensubtitles.org/search/${where}/sublanguageid-${code}`, { headers: { 'User-Agent': 'TemporaryUserAgent', 'X-User-Agent': 'TemporaryUserAgent' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return rank((Array.isArray(j) ? j : []).filter(x => x.SubFormat === 'srt' && String(x.SubSumCD || '1') === '1' && x.SubForeignPartsOnly !== '1' && SUB_HOSTS.test(x.SubDownloadLink || ''))
    .map((x, i) => ({ id: 'o' + x.IDSubtitleFile, url: x.SubDownloadLink, release: String(x.MovieReleaseName || x.SubFileName || ''), score: closeness({ movieReleaseName: x.MovieReleaseName, subtitleFileName: x.SubFileName }, release) + (x.SubHearingImpaired === '1' ? -1 : 0), i })));
}
export async function listSubs(imdb, lang, release, season, episode) {
  const codes = (SUB_LANGS[lang] || SUB_LANGS.fr).slice(1);
  let main = null, list = [];
  try { list = await listSubsMain(imdb, codes, release, season, episode); } catch (e) { main = e; }
  if (list.length) return list;
  try { return await listSubsOld(imdb, codes, release, season, episode); } catch (e) { if (main) throw main; return []; }
}
// Retire les répliques publicitaires que les sites de sous-titres glissent au début et à la fin.
const SUB_AD = /opensubtitles|osdb\.link|%url%|valuer ces sous-titres|rate this subtitle|subtitles for any video|advertise your product|become vip member|www\.[a-z0-9-]+\.(?:com|org|net)\b.*(?:sous-titres|subtitles)|(?:sous-titres|subtitles) (?:par|by) .*www\./i;
export const cleanSub = vtt => vtt.split(/\n{2,}/).filter((b, i) => i === 0 || !(/-->/.test(b) && SUB_AD.test(b))).join('\n\n');
export async function fetchSub(url) {
  if (!SUB_HOSTS.test(url)) throw new Error('adresse refusée');
  const r = await fetch(url, { headers: { 'User-Agent': /opensubtitles\.org/i.test(url) ? 'TemporaryUserAgent' : HEAD['User-Agent'] }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  let buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 3 << 20) throw new Error('fichier trop gros');
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: 3 << 20 }); // la source de secours envoie les fichiers compressés
  return buf;
}
// Décale (et, au besoin, étire) tous les horaires d'un fichier de sous-titres.
export function retime(vtt, shift, scale = 1) {
  const fmt = x => { const ms = Math.max(0, Math.round(x * 1000)), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
  return vtt.split('\n').map(line => !line.includes('-->') ? line : line.replace(/(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{1,3})/g, (_, h, m, s, ms) => fmt(((+h || 0) * 3600 + +m * 60 + +s + +(ms + '00').slice(0, 3) / 1000) * scale + shift))).join('\n');
}

// ───────────────────────── catalogue : cartes avec images, fiche d'un titre, versions ─────────────────────────
// Avec une clé TMDB : titres, résumés et images en français. Sans clé : catalogue public Cinemeta (en anglais).
const TMDB = 'https://api.themoviedb.org/3', TIMG = 'https://image.tmdb.org/t/p/', MH = 'https://images.metahub.space';
const memo = new Map();
async function keep(key, ms, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.v;
  const v = await fn();
  if (memo.size > 400) memo.delete(memo.keys().next().value);
  memo.set(key, { at: Date.now(), v });
  return v;
}
const tmdbUrl = (path, key, extra = {}) => `${TMDB}${path}?${new URLSearchParams({ api_key: key, language: 'fr-FR', ...extra })}`;
const yearOf = v => +String(v || '').slice(0, 4) || null;

const brief = v => { v = String(v || '').replace(/\s+/g, ' ').trim(); return v.length > 230 ? v.slice(0, 228).replace(/\s+\S*$/, '') + '…' : v; };
function tmdbItem(x, forced) {
  const type = forced || (x.media_type === 'tv' ? 'series' : 'movie');
  return { key: (type === 'movie' ? 'm' : 's') + x.id, type, name: x.title || x.name, year: yearOf(x.release_date || x.first_air_date), image: x.backdrop_path ? `${TIMG}w500${x.backdrop_path}` : `${TIMG}w342${x.poster_path}`, overview: brief(x.overview), rating: x.vote_average ? Math.round(x.vote_average * 10) : null };
}
async function tmdbSearch(q, key) {
  const j = await getJson(tmdbUrl('/search/multi', key, { query: q, include_adult: 'false' }));
  return (j.results || []).filter(x => (x.media_type === 'movie' || x.media_type === 'tv') && (x.backdrop_path || x.poster_path)).slice(0, 18)
    .map(x => tmdbItem(x));
}
const cineItem = (m, type) => ({ key: `${m.id}.${type[0]}`, type, name: m.name, year: yearOf(m.releaseInfo), image: `${MH}/background/small/${m.id}/img`, overview: brief(m.description), rating: +m.imdbRating ? Math.round(+m.imdbRating * 10) : null });
async function cineSearch(q) {
  const one = async type => { try { return ((await getJson(`https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(q)}.json`)).metas || []).filter(m => /^tt\d+$/.test(m.id) && m.poster && m.releaseInfo).slice(0, 10); } catch { return []; } };
  const [films, series] = await Promise.all([one('movie'), one('series')]), out = [];
  for (let i = 0; i < 10; i++) for (const [list, type] of [[films, 'movie'], [series, 'series']]) if (list[i]) out.push(cineItem(list[i], type));
  return out.slice(0, 18);
}
export async function catalog(query, tmdbKey) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (q.length < 2) return [];
  return keep(`cat:${tmdbKey ? 1 : 0}:${q.toLowerCase()}`, 600000, async () => {
    if (tmdbKey) { try { return await tmdbSearch(q, tmdbKey); } catch {} }
    return cineSearch(q);
  });
}

async function cineInfo(imdb, type) {
  const m = (await getJson(`https://v3-cinemeta.strem.io/meta/${type}/${imdb}.json`)).meta;
  if (!m?.name) return null;
  return { imdb, type, name: m.name, original: m.name, year: yearOf(m.releaseInfo || m.year), overview: m.description || '', genres: (m.genres || []).slice(0, 3), rating: +m.imdbRating ? Math.round(+m.imdbRating * 10) : null, runtime: parseInt(m.runtime) || null, backdrop: `${MH}/background/medium/${imdb}/img`, image: `${MH}/background/small/${imdb}/img` };
}
// Fiche complète d'un titre du catalogue (clé rendue par catalog()).
export async function titleInfo(key, tmdbKey) {
  key = String(key || '');
  return keep(`info:${tmdbKey ? 1 : 0}:${key}`, 3600000, async () => {
    let m = /^([ms])(\d+)$/.exec(key);
    if (m && tmdbKey) {
      const tv = m[1] === 's', d = await getJson(tmdbUrl(`/${tv ? 'tv' : 'movie'}/${m[2]}`, tmdbKey, { append_to_response: 'external_ids' }));
      const imdb = d.imdb_id || d.external_ids?.imdb_id || '';
      return { imdb: /^tt\d+$/.test(imdb) ? imdb : '', type: tv ? 'series' : 'movie', name: d.title || d.name, original: d.original_title || d.original_name || d.title || d.name, year: yearOf(d.release_date || d.first_air_date), overview: d.overview || '',
        genres: (d.genres || []).map(g => g.name).slice(0, 3), rating: d.vote_average ? Math.round(d.vote_average * 10) : null, runtime: d.runtime || d.episode_run_time?.[0] || null, seasons: d.number_of_seasons || null,
        backdrop: d.backdrop_path ? `${TIMG}w1280${d.backdrop_path}` : d.poster_path ? `${TIMG}w780${d.poster_path}` : '', image: d.backdrop_path ? `${TIMG}w500${d.backdrop_path}` : '' };
    }
    m = /^(tt\d+)\.([ms])$/.exec(key);
    if (m) return cineInfo(m[1], m[2] === 's' ? 'series' : 'movie');
    return null;
  });
}
// Fiche IMDb d'un titre par TMDB, quand le catalogue public ne le connaît pas (courts-métrages, titres français…).
export async function findImdbTmdb(title, year, series, tmdbKey) {
  if (!tmdbKey || !title) return '';
  try {
    const kind = series ? 'tv' : 'movie', norm = v => String(v || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');
    const j = await getJson(tmdbUrl(`/search/${kind}`, tmdbKey, { query: title, ...(year ? { [series ? 'first_air_date_year' : 'year']: String(year) } : {}) }));
    const hit = (j.results || []).find(x => [x.title, x.name, x.original_title, x.original_name].some(n => norm(n) === norm(title)));
    if (!hit) return '';
    const ids = await getJson(tmdbUrl(`/${kind}/${hit.id}/external_ids`, tmdbKey));
    return /^tt\d+$/.test(ids.imdb_id || '') ? ids.imdb_id : '';
  } catch { return ''; }
}
// Les torrents d'un titre précis : par sa fiche IMDb (résultats exacts), sinon par son nom.
export async function versionsFor(info) {
  let data = info.imdb ? await searchTorrents(info.imdb).catch(() => null) : null;
  if (!data?.results.length) data = await searchTorrents(`${info.original || info.name}${info.type === 'movie' && info.year ? ' ' + info.year : ''}`);
  if (info.imdb) for (const r of data.results) imdbHint.set(r.hash, info.imdb);
  return data;
}
// Fiche d'un titre de la bibliothèque (titre, résumé, image) à partir de sa fiche IMDb.
export async function metaByImdb(imdb, tmdbKey, series) {
  if (tmdbKey) {
    try {
      const j = await getJson(tmdbUrl(`/find/${imdb}`, tmdbKey, { external_source: 'imdb_id' }));
      const tv = !j.movie_results?.[0], hit = j.movie_results?.[0] || j.tv_results?.[0];
      if (hit) {
        let genres = [];
        try { genres = ((await getJson(tmdbUrl(`/${tv ? 'tv' : 'movie'}/${hit.id}`, tmdbKey))).genres || []).map(g => g.name).slice(0, 3); } catch {}
        return { title: hit.title || hit.name, overview: hit.overview || '', year: yearOf(hit.release_date || hit.first_air_date), backdrop: hit.backdrop_path ? `${TIMG}w1280${hit.backdrop_path}` : '', rating: hit.vote_average ? Math.round(hit.vote_average * 10) : null, genres };
      }
    } catch {}
  }
  for (const type of series ? ['series', 'movie'] : ['movie', 'series']) {
    const i = await cineInfo(imdb, type).catch(() => null);
    if (i) return { title: i.name, overview: i.overview, year: i.year, backdrop: i.backdrop, rating: i.rating, genres: i.genres };
  }
  return null;
}

// ───────────────────────── rangées de l'accueil et des pages Films / Séries ─────────────────────────
// Seuils de votes : sans eux, les rangées se remplissent de titres que personne ne connaît.
const TV_OFF = { without_genres: '10763,10764,10766,10767' }; // pas de journaux, télé-réalité, feuilletons, débats
const filmsBy = (sort, votes, extra = {}) => ['/discover/movie', { sort_by: sort, 'vote_count.gte': String(votes), ...extra }];
const tvBy = (sort, votes, extra = {}) => ['/discover/tv', { sort_by: sort, 'vote_count.gte': String(votes), ...TV_OFF, ...extra }];
const movieGenre = id => filmsBy('popularity.desc', 1000, { with_genres: String(id) }), tvGenre = id => tvBy('popularity.desc', 700, { with_genres: String(id), 'first_air_date.gte': '2008-01-01' });
const FILMS_POP = filmsBy('popularity.desc', 1000), FILMS_TOP = filmsBy('vote_average.desc', 5000), TV_POP = tvBy('popularity.desc', 1500, { 'first_air_date.gte': '2016-01-01' }), TV_TOP = tvBy('vote_average.desc', 1500);
const SHELVES = {
  home: [['Tendances de la semaine', '/trending/all/week'], ['Films populaires', ...FILMS_POP], ['Séries populaires', ...TV_POP], ['Films les mieux notés', ...FILMS_TOP], ['Séries les mieux notées', ...TV_TOP], ['Films d\'action', ...movieGenre(28)], ['Comédies', ...movieGenre(35)]],
  films: [['Films du moment', '/trending/movie/week'], ['Populaires', ...FILMS_POP], ['Les mieux notés', ...FILMS_TOP], ['Action', ...movieGenre(28)], ['Comédie', ...movieGenre(35)], ['Science-fiction', ...movieGenre(878)], ['Thriller', ...movieGenre(53)], ['Animation', ...movieGenre(16)], ['Horreur', ...movieGenre(27)], ['Drame', ...movieGenre(18)]],
  series: [['Séries du moment', '/trending/tv/week'], ['Populaires', ...TV_POP], ['Les mieux notées', ...TV_TOP], ['Drame', ...tvGenre(18)], ['Comédie', ...tvGenre(35)], ['Crime', ...tvGenre(80)], ['Science-fiction et fantastique', ...tvGenre(10765)], ['Action et aventure', ...tvGenre(10759)], ['Animation', ...tvGenre(16)]],
};
const CINE = {
  home: [['Films du moment', 'movie', ''], ['Séries du moment', 'series', ''], ['Films d\'action', 'movie', 'Action'], ['Comédies', 'movie', 'Comedy']],
  films: [['Films du moment', 'movie', ''], ['Action', 'movie', 'Action'], ['Comédie', 'movie', 'Comedy'], ['Science-fiction', 'movie', 'Sci-Fi'], ['Thriller', 'movie', 'Thriller'], ['Animation', 'movie', 'Animation'], ['Horreur', 'movie', 'Horror'], ['Drame', 'movie', 'Drama']],
  series: [['Séries du moment', 'series', ''], ['Drame', 'series', 'Drama'], ['Comédie', 'series', 'Comedy'], ['Crime', 'series', 'Crime'], ['Science-fiction', 'series', 'Sci-Fi'], ['Action', 'series', 'Action'], ['Animation', 'series', 'Animation']],
};
// Un même titre ne revient pas dans chaque rangée, sauf si la rangée deviendrait trop courte.
function spread(rows) {
  const seen = new Set();
  return rows.filter(r => r.items.length >= 6).map(r => {
    const fresh = r.items.filter(x => !seen.has(x.key)), items = fresh.length >= 10 ? fresh : r.items;
    for (const x of items) seen.add(x.key);
    return { title: r.title, items };
  });
}
export async function browse(page, tmdbKey) {
  if (!SHELVES[page]) return [];
  return keep(`browse:${tmdbKey ? 1 : 0}:${page}`, 6 * 3600000, async () => {
    let rows = [];
    if (tmdbKey) {
      rows = (await Promise.all(SHELVES[page].map(async ([title, path, extra]) => {
        try {
          const forced = path.includes('/movie') ? 'movie' : path.includes('/tv') ? 'series' : null;
          const j = await getJson(tmdbUrl(path, tmdbKey, { include_adult: 'false', ...extra }));
          return { title, items: (j.results || []).filter(x => x.backdrop_path && (forced || x.media_type === 'movie' || x.media_type === 'tv')).map(x => tmdbItem(x, forced)) };
        } catch { return { title, items: [] }; }
      }))).filter(r => r.items.length);
    }
    if (!rows.length) {
      rows = (await Promise.all(CINE[page].map(async ([title, type, genre]) => {
        try { return { title, items: ((await getJson(`https://v3-cinemeta.strem.io/catalog/${type}/top${genre ? '/genre=' + genre : ''}.json`)).metas || []).filter(m => /^tt\d+$/.test(m.id) && m.poster).slice(0, 24).map(m => cineItem(m, type)) }; }
        catch { return { title, items: [] }; }
      }))).filter(r => r.items.length);
    }
    rows = spread(rows);
    if (!rows.length) throw new Error('catalogue vide');
    return rows;
  });
}
