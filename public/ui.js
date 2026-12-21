// Outils partagés : icônes, formats, appels au serveur.
// Deux façons de tourner : avec le serveur VALFLIX (ordinateur), ou seul dans le navigateur (site web, sans serveur).
const probe = async () => { try { const r = await fetch('api/library'); return r.ok && (r.headers.get('content-type') || '').includes('json'); } catch { return false; } };
export const WEB = /\.github\.io$/.test(location.hostname) || new URLSearchParams(location.search).has('web') || !(await probe());
const eng = WEB ? await import('./engine.js') : null;
export const media = {
  fileURL: (id, idx) => (WEB ? eng.fileURL(id, idx) : `/api/download/${id}/${idx}`),
  subText: (id, idx, key) => eng.subText(id, idx, key),
  capture: (id, idx, video) => { if (WEB) eng.capture(id, idx, video); },
};
const svg = (d, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/>${extra}</svg>`;
const REPLAY = 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z';
export const I = {
  play: svg('M5 2.7l16 9.3-16 9.3z'),
  pause: svg('M5 3h5v18H5zM14 3h5v18h-5z'),
  back: svg('M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z'),
  search: svg('M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z'),
  add: svg('M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z'),
  check: svg('M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'),
  close: svg('M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z'),
  down: svg('M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z'),
  right: svg('M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z'),
  left: svg('M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z'),
  trash: svg('M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z'),
  download: svg('M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z'),
  info: svg('M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z'),
  vol: svg('M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'),
  mute: svg('M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z'),
  next: svg('M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z'),
  full: svg('M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z'),
  unfull: svg('M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z'),
  subs: svg('M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V6h16v12zM6 10h2v2H6zm0 4h8v2H6zm10 0h2v2h-2zm-6-4h8v2h-8z'),
  edit: svg('M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z'),
  quality: svg('M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.48.48 0 0 0-.12-.61l-2.01-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z'),
  speed: svg('M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z'),
  eps: svg('M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z'),
  back10: svg(REPLAY, '<text x="12" y="15.8" text-anchor="middle">10</text>'),
  fwd10: `<svg viewBox="0 0 24 24" aria-hidden="true"><path transform="translate(24 0) scale(-1 1)" d="${REPLAY}"/><text x="12" y="15.8" text-anchor="middle">10</text></svg>`,
};

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 1) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
export const fmtSize = b => (b >= 1e9 ? nf(b / 1e9) + ' Go' : b >= 1e6 ? nf(b / 1e6, 0) + ' Mo' : nf(b / 1e3, 0) + ' ko');
export const fmtSpeed = b => (b >= 1e6 ? nf(b / 1e6) + ' Mo/s' : nf(b / 1e3, 0) + ' ko/s');
export const fmtDur = s => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
export const fmtEta = s => (s == null ? '' : s < 60 ? 'moins d’une minute' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`);
export const clock = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${String(m).padStart(2, '0')}:${x}`; };
export const pct = p => Math.floor((p || 0) * 100);

export const store = { lib: { titles: [], ffmpeg: true, tmdb: false } };
export const titleOf = id => store.lib.titles.find(t => t.id === id);
export const thumb = (t, f) => WEB ? eng.thumb(t, f) : (f ? `/api/thumb/${t.id}/${f.idx}?v=${f.thumb ? 1 : 0}` : `/api/thumb/${t.id}/0?v=0`);
export const cover = (t, f) => t.backdrop || thumb(t, f);
export const started = f => !!f && f.t > 10 && (!f.d || f.t < f.d * 0.95);
export const watched = f => !!f && f.d > 0 && f.t >= f.d * 0.95;
// Le fichier à lancer : l'épisode en cours, sinon le suivant, sinon le premier.
export function nextFile(t) {
  if (!t.files.length) return null;
  if (t.kind !== 'series') return t.files[0];
  const last = [...t.files].filter(f => f.at).sort((a, b) => b.at - a.at)[0];
  if (!last) return t.files[0];
  if (!watched(last)) return last;
  return t.files[t.files.indexOf(last) + 1] || t.files[0];
}
export const epName = f => (f.episode != null ? `S${f.season ?? 1}:E${f.episode}${f.label ? ' ' + f.label : ''}` : f.label || f.name);

export async function call(method, url, body, type) {
  if (WEB) return eng.api(method, url, body);
  const opt = { method, headers: {} };
  if (body !== undefined) {
    if (type) { opt.headers['Content-Type'] = type; opt.body = body; } else { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  }
  let r;
  try { r = await fetch(url, opt); } catch { throw new Error('Le serveur VALFLIX ne répond pas. Relance-le puis réessaie.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Erreur ' + r.status);
  return j;
}
let toastTimer;
export function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3800);
}
