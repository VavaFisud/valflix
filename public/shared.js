// Fonctions communes au serveur (Node) et à la version site web (navigateur). Aucune dépendance.
export const extOf = n => (/\.[^./\\]+$/.exec(n || '')?.[0] || '').toLowerCase();
export const stemOf = n => { const b = String(n || '').split(/[/\\]/).pop(); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(0, i) : b; };
export const dirOf = p => { const x = String(p || '').replace(/\\/g, '/'); const i = x.lastIndexOf('/'); return i < 0 ? '.' : x.slice(0, i); };

export const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.avi', '.mov', '.ts', '.m2ts', '.wmv', '.flv', '.mpg', '.mpeg', '.ogv']);
export const SUB_EXT = new Set(['.srt', '.vtt', '.ass', '.ssa']);

// ───────── noms de fichiers → titres ─────────
export const JUNK = /\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|web|hdtv|hdrip|dvdrip|x264|x265|h\.?264|h\.?265|hevc|avc|aac|ac3|dts|multi|french|truefrench|vostfr|vff|vfq|vf2|subfrench|remux|proper|repack|extended|10bit|hdr|imax)\b/i;
export function parseName(raw) {
  // « www.site.org - Titre… » : l'adresse du site en tête ne fait pas partie du titre
  raw = raw.replace(/^\s*(?:\[[^\]]*\]\s*)?(?:www\.)?[a-z0-9-]+\.(?:org|com|net|io|to|cc|me|tv|lol|mx|lt|se|ws|info)\s*[-–_ ]+\s*/i, '');
  let s = raw.replace(/\.[a-z0-9]{2,4}$/i, m => (VIDEO_EXT.has(m.toLowerCase()) || SUB_EXT.has(m.toLowerCase()) ? '' : m));
  s = s.replace(/[._]/g, ' ').replace(/\[[^\]]*\]|\([^)]*(?:p|bit|x26\d)[^)]*\)/gi, ' ');
  const ep = s.match(/\bS(\d{1,2})[ .-]?E(\d{1,3})\b/i) || s.match(/\b(\d{1,2})x(\d{2,3})\b/);
  const year = s.match(/\b(19[3-9]\d|20[0-4]\d)\b/);
  const quality = /2160p|4k|uhd/i.test(s) ? '4K' : /1080p|720p/i.test(s) ? 'HD' : '';
  let cut = s.length;
  const pack = s.match(/\b(?:S\d{1,2}(?:\s*-\s*S?\d{1,2})?|saisons?\s*\d{1,2}|seasons?\s*\d{1,2}|int[ée]grale|complete(?:\s+series)?)\b/i);
  for (const m of [ep, pack, year && year.index > 0 ? year : null, s.match(JUNK)]) if (m && m.index < cut && m.index > 0) cut = m.index;
  const title = s.slice(0, cut).replace(/[-–\s(\[]+$/, '').replace(/\s+/g, ' ').trim() || s.trim();
  let epTitle = '';
  if (ep) {
    const rest = s.slice(ep.index + ep[0].length);
    const j = rest.match(JUNK);
    epTitle = rest.slice(0, j ? j.index : rest.length).replace(/^[-–\s]+|[-–\s]+$/g, '').replace(/\s+/g, ' ').trim();
  }
  return { title, year: year ? +year[1] : null, quality, season: ep ? +ep[1] : null, episode: ep ? +ep[2] : null, epTitle };
}


// ───────── résumé envoyé à l'interface ─────────
export function videosOf(e) {
  const all = (e.files || []).filter(f => VIDEO_EXT.has(extOf(f.name)));
  const max = Math.max(0, ...all.map(f => f.length));
  return all.filter(f => !/\bsample\b/i.test(f.name) && f.length >= max * 0.05);
}
export function buildSummary(e, t, hasThumb) {
  const p = parseName(e.rawName || 'Torrent');
  const vids = videosOf(e).map(f => {
    const fp = parseName(f.name);
    const w = e.watch?.[f.idx];
    const tf = t?.ready ? t.files[f.idx] : null;
    return { idx: f.idx, name: f.name, length: f.length, season: fp.season, episode: fp.episode, label: fp.epTitle || (fp.episode ? '' : fp.title), quality: fp.quality, progress: tf ? tf.progress : (e.done ? 1 : 0), t: w?.t || 0, d: w?.d || e.probe?.[f.idx]?.duration || 0, at: w?.at || 0, thumb: !!hasThumb(f.idx) };
  });
  const series = vids.length > 1 && (vids.filter(v => v.episode != null).length >= vids.length / 2 || vids.length > 2);
  if (series) vids.sort((a, b) => (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 999) - (b.episode ?? 999) || a.name.localeCompare(b.name, 'fr', { numeric: true }));
  else vids.sort((a, b) => b.length - a.length);
  const m = e.meta || {};
  return {
    id: e.id, name: m.title || p.title, rawName: e.rawName || '', year: m.year || p.year, quality: p.quality || vids[0]?.quality || '',
    kind: series ? 'series' : 'movie', addedAt: e.addedAt, myList: !!e.myList, paused: !!e.paused, ready: !!e.files,
    done: t ? t.done : !!e.done, progress: t ? t.progress : (e.done ? 1 : e.progress || 0), size: e.size || 0,
    speed: t ? t.downloadSpeed : 0, up: t ? t.uploadSpeed : 0, peers: t ? t.numPeers : 0, eta: t && isFinite(t.timeRemaining) ? Math.round(t.timeRemaining / 1000) : null,
    overview: m.overview || '', genres: m.genres || [], backdrop: m.backdrop || '', rating: m.rating || null, files: vids,
  };
}


// ───────── image d'attente ─────────
export function placeholder(name) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 45% 24%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 55% 9%)"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/></svg>`;
}


// ───────── fiches (TMDB, facultatif) ─────────
export async function tmdbMeta(rawName, key) {
  const p = parseName(rawName);
  const q = new URLSearchParams({ api_key: key, query: p.title, language: 'fr-FR', include_adult: 'false' });
  const r = await fetch('https://api.themoviedb.org/3/search/multi?' + q, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) return null;
  const list = ((await r.json()).results || []).filter(x => x.media_type === 'movie' || x.media_type === 'tv');
  const hit = list.find(x => p.year && (x.release_date || x.first_air_date || '').startsWith(String(p.year))) || list[0];
  if (!hit) return null;
  let genres = [];
  try {
    const d = await (await fetch(`https://api.themoviedb.org/3/${hit.media_type}/${hit.id}?` + new URLSearchParams({ api_key: key, language: 'fr-FR' }), { signal: AbortSignal.timeout(10000) })).json();
    genres = (d.genres || []).map(g => g.name).slice(0, 3);
  } catch {}
  return { title: hit.title || hit.name, overview: hit.overview || '', year: +(hit.release_date || hit.first_air_date || '').slice(0, 4) || null, backdrop: hit.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + hit.backdrop_path : '', rating: hit.vote_average ? Math.round(hit.vote_average * 10) : null, genres };
}

// ───────── sous-titres ─────────
export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}
export async function toVtt(buf, ext) {
  let text = decodeText(buf).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (ext === '.vtt' || /^WEBVTT/.test(text)) return /^WEBVTT/.test(text) ? text : 'WEBVTT\n\n' + text;
  if (ext === '.ass' || ext === '.ssa') {
    const out = [];
    const ts = s => { const [h, m, r] = s.trim().split(':'); const [sec, cs = '0'] = r.split('.'); return `${h.padStart(2, '0')}:${m}:${sec.padStart(2, '0')}.${cs.padEnd(3, '0').slice(0, 3)}`; };
    let fmt = null;
    for (const line of text.split('\n')) {
      if (/^Format:/i.test(line) && /Text/i.test(line)) fmt = line.slice(7).split(',').map(s => s.trim().toLowerCase());
      const m = /^Dialogue:\s*(.*)$/i.exec(line);
      if (!m || !fmt) continue;
      const parts = m[1].split(','); const txt = parts.slice(fmt.length - 1).join(',');
      const clean = txt.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
      if (clean) out.push(`${ts(parts[fmt.indexOf('start')])} --> ${ts(parts[fmt.indexOf('end')])}\n${clean}`);
    }
    return 'WEBVTT\n\n' + out.join('\n\n') + '\n';
  }
  // SRT
  text = text.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, (_, a, b) => `${a}.${b.padEnd(3, '0')}`).replace(/\{\\[^}]*\}/g, '');
  return 'WEBVTT\n\n' + text.trim() + '\n';
}
export function subList(e, idx, info) {
  const out = [];
  for (const s of e.subs?.[idx] || []) out.push({ key: 'u/' + s.id, label: s.label, source: s.web ? 'internet' : 'import' });
  const vid = e.files?.[idx];
  const stem = vid ? stemOf(vid.name).toLowerCase() : '';
  const sidecars = (e.files || []).filter(f => SUB_EXT.has(extOf(f.name)));
  const vids = videosOf(e).length;
  for (const f of sidecars) {
    const base = stemOf(f.name);
    if (vids > 1 && !base.toLowerCase().startsWith(stem) && dirOf(f.path) !== dirOf(vid.path) + '/Subs') {
      const fp = parseName(f.name), vp = parseName(vid.name);
      if (!(fp.episode != null && fp.episode === vp.episode && fp.season === vp.season)) continue;
    }
    const tail = base.toLowerCase().startsWith(stem) && base.length > stem.length ? base.slice(stem.length).replace(/^[.\-_ ]+/, '') || base : base;
    // un fichier qui porte le nom exact de la vidéo n'a pas de langue dans son nom : un libellé clair plutôt que le nom du fichier
    out.push({ key: 'f/' + f.idx, label: LANGS[tail.toLowerCase()] || (base.toLowerCase() === stem ? 'Fournis avec le film' : tail), source: 'torrent' });
  }
  // Pistes intégrées au fichier : la langue d'abord (le titre de la piste est souvent « full » ou « SDH »), numérotées si elles se répètent.
  const seen = {};
  for (const s of info?.subs || []) {
    if (!s.text) continue;
    const lang = langName(s.lang), t = String(s.title || '').trim(), low = t.toLowerCase();
    const extra = /forc/.test(low) ? 'forcés' : /sdh|hearing|malentendant|\bcc\b/.test(low) ? 'malentendants' : /comment/.test(low) ? 'commentaires' : '';
    const base = lang ? (extra ? `${lang} · ${extra}` : lang) : t || 'Piste ' + s.index, n = (seen[base] = (seen[base] || 0) + 1);
    out.push({ key: 'e/' + s.index, label: n > 1 ? `${base} ${n}` : base, source: 'intégré' });
  }
  return out;
}
export const LANGS = { fre: 'Français', fra: 'Français', fr: 'Français', eng: 'Anglais', en: 'Anglais', spa: 'Espagnol', es: 'Espagnol', ger: 'Allemand', deu: 'Allemand', de: 'Allemand', ita: 'Italien', it: 'Italien', jpn: 'Japonais', ja: 'Japonais', por: 'Portugais', pt: 'Portugais', kor: 'Coréen', ko: 'Coréen', rus: 'Russe', ru: 'Russe', pol: 'Polonais', pl: 'Polonais', nl: 'Néerlandais', tur: 'Turc', tr: 'Turc', swe: 'Suédois', sv: 'Suédois', ara: 'Arabe', ar: 'Arabe', zh: 'Chinois', chi: 'Chinois', zho: 'Chinois', dut: 'Néerlandais', nld: 'Néerlandais' , dan: 'Danois', da: 'Danois', fin: 'Finnois', fi: 'Finnois', nor: 'Norvégien', nob: 'Norvégien', no: 'Norvégien', cze: 'Tchèque', ces: 'Tchèque', cs: 'Tchèque', hun: 'Hongrois', hu: 'Hongrois', gre: 'Grec', ell: 'Grec', el: 'Grec', heb: 'Hébreu', he: 'Hébreu', rum: 'Roumain', ron: 'Roumain', ro: 'Roumain', ukr: 'Ukrainien', uk: 'Ukrainien', hin: 'Hindi', hi: 'Hindi', tha: 'Thaï', th: 'Thaï', vie: 'Vietnamien', vi: 'Vietnamien', ind: 'Indonésien', id: 'Indonésien' };
export const langName = l => LANGS[(l || '').toLowerCase()] || (l && l !== 'und' ? l.toUpperCase() : '');
