// Lecteur : commandes, barre de temps, sous-titres, pistes audio, vitesse, épisodes.
import { I, $, $$, esc, clock, fmtSpeed, pct, call, toast, store, titleOf, thumb, epName, WEB, media } from './ui.js';

const root = document.getElementById('player');
let S = null; // état du lecteur ouvert
export const isPlayerOpen = () => !!S;

const shell = () => `
  <video playsinline></video>
  <div class="pl-subs" aria-live="off"></div>
  <div class="pl-center"></div>
  <div class="pl-load"><div class="spin"></div><p></p></div>
  <div class="pl-ui">
    <div class="pl-top"></div>
    <button class="pl-back" data-a="close" aria-label="Retour à la bibliothèque">${I.back}</button>
    <div class="pl-panel" hidden></div>
    <div class="pl-bottom">
      <div class="pl-time">
        <div class="tl" role="slider" tabindex="0" aria-label="Position dans la vidéo" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="tl-bar"><div class="tl-buf"></div><div class="tl-play"></div></div><div class="tl-knob"></div><div class="tl-tip">00:00</div>
        </div>
        <div class="pl-clock">00:00 / 00:00</div>
      </div>
      <div class="pl-ctrl">
        <div class="pl-left">
          <button class="pb big" data-a="toggle" aria-label="Lecture ou pause">${I.pause}</button>
          <button class="pb big" data-a="back10" aria-label="Reculer de 10 secondes">${I.back10}</button>
          <button class="pb big" data-a="fwd10" aria-label="Avancer de 10 secondes">${I.fwd10}</button>
          <div class="vol"><button class="pb" data-a="mute" aria-label="Couper ou remettre le son">${I.vol}</button><div class="vol-pop"><input type="range" min="0" max="1" step="0.02" aria-label="Volume"></div></div>
        </div>
        <div class="pl-title"><b></b><span></span></div>
        <div class="pl-right">
          <button class="pb" data-a="next" aria-label="Épisode suivant" hidden>${I.next}</button>
          <button class="pb" data-a="eps" aria-label="Épisodes" hidden>${I.eps}</button>
          <button class="pb" data-a="subs" aria-label="Audio et sous-titres">${I.subs}</button>
          <button class="pb" data-a="quality" aria-label="Qualité de l'image">${I.quality}</button>
          <button class="pb opt" data-a="speed" aria-label="Vitesse de lecture">${I.speed}</button>
          <button class="pb" data-a="full" aria-label="Plein écran">${I.full}</button>
        </div>
      </div>
    </div>
  </div>`;

// ───────── temps ─────────
const V = () => $('video', root);
const cur = () => (S.pending != null ? S.pending : S.mode === 'direct' ? V().currentTime : S.offset + V().currentTime);
function dur() {
  const d = V().duration;
  if (S.mode === 'direct') return isFinite(d) && d > 0 ? d : S.dur;
  return S.dur || (isFinite(d) ? S.offset + d : 0);
}

// ───────── synchro : réglages gardés par fichier, dans ce navigateur ─────────
// ad = retard du son en ms (négatif = son plus tôt) ; par sous-titre : [décalage en s, facteur de vitesse]
const syncAll = () => { try { return JSON.parse(localStorage.getItem('vf-sync')) || {}; } catch { return {}; } };
const syncOf = s => syncAll()[`${s.id}:${s.idx}`] || {};
function syncSave() {
  const s = S, all = syncAll(), k = `${s.id}:${s.idx}`, o = all[k] || {};
  delete all[k];
  if (s.ad) o.ad = s.ad; else delete o.ad;
  if (s.subKey) { if (s.subShift || s.subScale !== 1) (o.subs ||= {})[s.subKey] = [s.subShift, s.subScale]; else if (o.subs) delete o.subs[s.subKey]; }
  if (o.subs && !Object.keys(o.subs).length) delete o.subs;
  if (Object.keys(o).length) all[k] = o; // remis en dernier : les plus anciens partent d'abord
  const keys = Object.keys(all); for (const x of keys.slice(0, Math.max(0, keys.length - 200))) delete all[x];
  try { localStorage.setItem('vf-sync', JSON.stringify(all)); } catch {}
}
const fmtShift = x => (x ? `${x > 0 ? '+' : '−'}${Math.abs(x).toFixed(1).replace('.', ',')} s` : '0 s');
const fmtAd = x => (x ? `${x > 0 ? '+' : '−'}${Math.abs(x)} ms` : '0 ms');
function shiftSubs(by) {
  const s = S; if (!s.subKey) return toast('Choisis d\'abord des sous-titres.');
  s.subShift = Math.max(-600, Math.min(600, Math.round((s.subShift + by) * 10) / 10)); syncSave();
  if (s.panel === 'subs') panel('subs', true); else toast(`Sous-titres : ${fmtShift(s.subShift)}`);
}
// Le son se règle côté serveur : le flux repart au même endroit avec le son décalé, une fois les clics terminés.
function shiftAudio(by) {
  const s = S;
  if (!store.lib.ffmpeg) return toast(WEB ? 'Le site web ne peut pas décaler le son. La version serveur de VALFLIX le fait.' : 'Décaler le son demande ffmpeg sur cet ordinateur.');
  s.ad = by === 0 ? 0 : Math.max(-10000, Math.min(10000, s.ad + by)); syncSave();
  if (s.panel === 'subs') panel('subs', true); else toast(`Son : ${fmtAd(s.ad)}`);
  clearTimeout(s.adTimer);
  s.adTimer = setTimeout(() => { if (S !== s || !s.info) return; s.retries = 0; pickMode(); start(s.lastT, !V().paused); }, 700);
}
const FIND_LANGS = [['fr', 'Français'], ['en', 'Anglais'], ['es', 'Espagnol'], ['it', 'Italien'], ['de', 'Allemand'], ['pt', 'Portugais'], ['ar', 'Arabe']];
const findLang = () => { const l = localStorage.getItem('vf-sublang'); return FIND_LANGS.some(x => x[0] === l) ? l : 'fr'; };
// Le serveur cherche tout seul les sous-titres d'un titre ajouté : tant que ça tourne, on recharge la liste des pistes.
async function watchSubs(s) {
  s.subsPending = true;
  for (let i = 0; i < 80 && S === s && s.subsPending; i++) {
    await new Promise(r => setTimeout(r, 3000));
    if (S !== s) return;
    let r; try { r = await call('GET', `/api/sublist/${s.id}/${s.idx}`); } catch { continue; }
    if (S !== s) return;
    const before = new Set(s.info.subs.map(x => x.key)), fresh = r.subs.filter(x => !before.has(x.key)), cur = s.info.subs.find(x => x.key === s.subKey);
    s.info.subs = r.subs; s.subsPending = !!r.pending;
    const pref = localStorage.getItem('vf-sub');
    // la piste choisie a été remplacée par sa version recalée, ou la langue préférée vient d'arriver
    const swap = cur && !r.subs.some(x => x.key === cur.key) ? r.subs.find(x => x.label === cur.label) : !s.subKey && pref ? fresh.find(x => x.label.toLowerCase() === pref.toLowerCase()) : null;
    if (swap) await setSub(swap.key, swap.label, true);
    if (S === s && s.panel === 'subs' && (fresh.length || swap || !r.pending)) panel('subs', true);
  }
  if (S === s && s.subsPending) { s.subsPending = false; if (s.panel === 'subs') panel('subs', true); }
}
async function findSub() {
  const s = S; if (!s?.info || s.finding) return;
  s.finding = true; if (s.panel === 'subs') panel('subs', true);
  try {
    const r = await call('GET', `/api/subfind/${s.id}/${s.idx}?lang=${findLang()}&a=${s.audio}`);
    if (S !== s) return;
    s.info.subs.unshift({ key: r.key, label: r.label, source: 'internet' });
    await setSub(r.key, r.label);
    toast(r.checked ? 'Sous-titres trouvés et calés sur les dialogues.' : 'Sous-titres trouvés, calage non vérifié. S\'ils sont décalés : « Caler automatiquement », ou cherche une autre version.');
  } catch (e) { if (S === s) toast(e.message); }
  finally { if (S === s) { s.finding = false; if (s.panel === 'subs') panel('subs', true); } }
}
async function autoSync() {
  const s = S; if (!s.subKey || s.syncing) return;
  s.syncing = true; if (s.panel === 'subs') panel('subs', true);
  try {
    const r = await call('GET', `/api/subsync/${s.id}/${s.idx}/${s.subKey}?a=${s.audio}`);
    if (S !== s) return;
    s.subShift = r.shift; s.subScale = r.scale || 1; syncSave();
    toast(r.shift || s.subScale !== 1 ? `Sous-titres recalés sur les dialogues : ${fmtShift(r.shift)}${s.subScale !== 1 ? ', vitesse corrigée' : ''}.` : 'Ces sous-titres sont déjà calés sur les dialogues.');
  } catch (e) { if (S === s) toast(e.message); }
  finally { if (S === s) { s.syncing = false; if (s.panel === 'subs') panel('subs', true); } }
}

export async function openPlayer(id, idx, { onClose, onNav } = {}) {
  if (S) teardown();
  const s = S = { id, idx, onClose, onNav, mode: 'direct', offset: 0, dur: 0, audio: 0, q: 0, h264: false, rate: 1, seq: 0, subSeq: 0, cues: [], subKey: null, subShift: 0, subScale: 1, ad: 0, adTimer: 0, syncing: false, panel: null, drag: false, lastT: 0, lastSave: 0, retries: 0, pending: null, raf: 0, idleTimer: 0 };
  root.innerHTML = shell(); root.hidden = false; root.classList.remove('idle');
  document.body.classList.add('locked');
  bind(); load$('Préparation de la lecture…');
  const vol = +(localStorage.getItem('vf-vol') ?? 1);
  V().volume = isFinite(vol) ? vol : 1; V().muted = localStorage.getItem('vf-muted') === '1'; syncVol();
  s.raf = requestAnimationFrame(tick);
  try { s.info = await call('GET', `/api/play/${id}/${idx}`); } catch (e) { if (S === s) fail(e.message); return; }
  if (S !== s) return;
  const info = s.info;
  s.mode = info.mode; s.dur = info.duration || 0;
  $('.pl-title b', root).textContent = info.title;
  $('.pl-title span', root).textContent = info.kind === 'series' && info.file ? epName(info.file) : '';
  $('[data-a=next]', root).hidden = !info.next;
  $('[data-a=eps]', root).hidden = !info.episodes.length;
  const pa = localStorage.getItem('vf-audio'), am = pa && info.audio.find(a => a.label.split(' · ')[0] === pa);
  if (am && am.n !== 0 && store.lib.ffmpeg) s.audio = am.n;
  const pq = +localStorage.getItem('vf-quality') || 0;
  if (pq && qualities(info).some(x => x.q === pq)) s.q = pq;
  if (store.lib.ffmpeg && !WEB) s.ad = Math.round(+syncOf(s).ad || 0);
  pickMode();
  const resume = info.resume > 10 && (!s.dur || info.resume < s.dur * 0.95) ? info.resume : 0;
  start(resume);
  const pref = localStorage.getItem('vf-sub');
  // à langue égale, la piste fournie avec le film passe avant celle trouvée sur internet : elle est forcément calée
  const same = pref ? info.subs.filter(x => x.label.toLowerCase() === pref.toLowerCase()) : [], match = same.find(x => x.source !== 'internet') || same[0];
  if (match) setSub(match.key, match.label, true);
  if (info.subsPending) watchSubs(s);
  wake();
}

// Hauteurs proposées : seulement celles en dessous de la taille d'origine, et seulement si l'ordinateur sait convertir.
const QUALITIES = [[1080, 1920, '1080p', 'Full HD'], [720, 1280, '720p', 'HD, plus léger'], [480, 854, '480p', 'Connexion lente']];
function qualities(info) {
  const w = info.video?.width || 0;
  return !store.lib.ffmpeg || !w ? [] : QUALITIES.filter(x => x[1] < w - 16).map(x => ({ q: x[0], label: x[2], hint: x[3] }));
}
const origLabel = info => { const v = info.video; if (!v?.width) return ''; const p = v.width >= 3800 ? '4K' : v.width >= 2500 ? '1440p' : v.width >= 1900 ? '1080p' : v.width >= 1260 ? '720p' : v.height + 'p'; return p; };
function pickMode() { const s = S; s.mode = s.info.mode === 'direct' && s.audio === 0 && !s.q && !s.ad && !s.triedConvert ? 'direct' : 'convert'; }
function setQuality(q) {
  const s = S; if (q === s.q) return;
  if (q) localStorage.setItem('vf-quality', q); else localStorage.removeItem('vf-quality');
  s.q = q; s.retries = 0; pickMode();
  start(s.lastT, !V().paused); panel('quality', true);
}

async function start(T, autoplay = true) {
  const s = S, v = V(), seq = ++s.seq;
  load$(); $('.pl-error', root)?.remove();
  if (s.mode === 'direct') {
    s.offset = 0; s.pending = T > 0 ? T : null;
    v.src = s.info.src || `/api/stream/${s.id}/${s.idx}`;
    if (T > 0) v.addEventListener('loadedmetadata', () => { if (S === s && s.seq === seq) { v.currentTime = T; s.pending = null; } }, { once: true });
  } else {
    let k = T; s.pending = T;
    if (s.info.copy && !s.h264 && !s.q && T > 0) { try { k = (await call('GET', `/api/keyframe/${s.id}/${s.idx}?t=${T.toFixed(3)}`)).t; } catch {} }
    if (S !== s || s.seq !== seq) return;
    s.offset = k; s.pending = null;
    v.src = `/api/video/${s.id}/${s.idx}?t=${T.toFixed(3)}&a=${s.audio}${s.ad ? '&ad=' + s.ad : ''}${s.q ? '&q=' + s.q : s.h264 ? '&v=h264' : ''}`;
  }
  v.playbackRate = s.rate;
  // Si le navigateur refuse le démarrage automatique, on montre le bouton lecture.
  if (autoplay) v.play().catch(() => { if (S === s && v.paused) $('[data-a=toggle]', root).innerHTML = I.play; });
}
function seek(T) {
  const s = S, v = V(), d = dur();
  if (!s.info) return;
  T = Math.max(0, d ? Math.min(T, d - 1) : T);
  s.retries = 0;
  if (s.mode === 'direct') { v.currentTime = T; return; }
  const rel = T - s.offset;
  for (let i = 0; i < v.buffered.length; i++) if (rel >= v.buffered.start(i) && rel <= v.buffered.end(i) - 0.5) { v.currentTime = rel; return; }
  start(T, !v.paused || v.ended);
}

// ───────── affichage ─────────
function load$(msg) { const el = $('.pl-load', root); el.hidden = false; if (msg !== undefined) $('p', el).textContent = msg; }
function fail(msg) {
  $('.pl-load', root).hidden = true;
  $('.pl-error', root)?.remove();
  root.insertAdjacentHTML('beforeend', `<div class="pl-error"><div><h3>Lecture impossible</h3><p>${esc(msg)}</p><button class="pill white" data-a="retry">Réessayer</button> <button class="pill grey" data-a="close">Retour</button></div></div>`);
  root.classList.remove('idle');
}
function tick() {
  if (!S) return;
  const s = S, v = V(), t = cur(), d = dur();
  if (!v.seeking && s.pending == null && v.readyState > 1) s.lastT = t;
  if (!s.drag) setBar(d ? t / d : 0);
  let buf = 0;
  for (let i = 0; i < v.buffered.length; i++) if (v.currentTime >= v.buffered.start(i) - 1 && v.currentTime <= v.buffered.end(i) + 1) buf = v.buffered.end(i);
  $('.tl-buf', root).style.width = d ? Math.min(100, (((s.mode === 'direct' ? 0 : s.offset) + buf) / d) * 100) + '%' : '0';
  const txt = `${clock(s.drag ? s.dragT : t)} / ${clock(d)}`;
  const ck = $('.pl-clock', root); if (ck.textContent !== txt) ck.textContent = txt;
  // sous-titres
  const st = (t - s.subShift) / s.subScale; let line = '';
  if (s.cues.length) for (const c of s.cues) { if (c.s > st) break; if (st < c.e) line += (line ? '\n' : '') + c.t; }
  const sub = $('.pl-subs', root); if (sub.textContent !== line) sub.textContent = line;
  // message de chargement : état du torrent
  const ld = $('.pl-load', root);
  if (!ld.hidden && s.info) {
    const tt = titleOf(s.id), f = tt?.files.find(x => x.idx === s.idx);
    const msg = f && f.progress < 1 ? (WEB && !tt.peers && !tt.speed ? 'Aucune source compatible navigateur pour l\'instant…' : `${tt.peers} source${tt.peers > 1 ? 's' : ''} · ${fmtSpeed(tt.speed)} · fichier reçu à ${pct(f.progress)} %`) : s.mode === 'convert' ? 'Conversion de la vidéo…' : '';
    const p = $('p', ld); if (p.textContent !== msg) p.textContent = msg;
  }
  if (WEB && !s.shot && v.currentTime > 12 && v.readyState > 2 && s.info) { s.shot = true; media.capture(s.id, s.idx, v); }
  if (performance.now() - s.lastSave > 5000 && !v.paused) saveProgress();
  s.raf = requestAnimationFrame(tick);
}
function setBar(frac) {
  const p = Math.max(0, Math.min(1, frac)) * 100;
  $('.tl-play', root).style.width = p + '%'; $('.tl-knob', root).style.left = p + '%';
  $('.tl', root).setAttribute('aria-valuenow', Math.round(p));
}
function saveProgress(end) {
  const s = S; if (!s?.info) return;
  const d = dur(), t = end ? d : s.lastT;
  s.lastSave = performance.now();
  if (!(t > 0)) return;
  if (WEB) { call('POST', `/api/progress/${s.id}/${s.idx}`, { t, d }).catch(() => {}); return; }
  fetch(`/api/progress/${s.id}/${s.idx}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t, d }), keepalive: true }).catch(() => {});
}
function syncVol() {
  const v = V(); if (!v) return;
  $('[data-a=mute]', root).innerHTML = v.muted || v.volume === 0 ? I.mute : I.vol;
  $('.vol-pop input', root).value = v.muted ? 0 : v.volume;
}
function flash(icon) { const c = $('.pl-center', root); c.innerHTML = icon; c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); }
function wake() {
  if (!S) return;
  root.classList.remove('idle'); clearTimeout(S.idleTimer);
  S.idleTimer = setTimeout(() => { if (S && !V().paused && !S.panel && !S.drag && !$('.pl-error', root)) root.classList.add('idle'); }, 3000);
}
function toggle() {
  const v = V(); if (!S.info || $('.pl-error', root)) return;
  if (v.paused) { v.play().catch(() => {}); flash(I.play); } else { v.pause(); flash(I.pause); }
}
const fullEl = () => document.fullscreenElement || document.webkitFullscreenElement;
function toggleFull() {
  if (fullEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root).catch?.(() => {});
}

// ───────── sous-titres ─────────
const ts = m => (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +(m[4] + '00').slice(0, 3) / 1000;
function parseVtt(text) {
  const out = [], re = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n'); const i = lines.findIndex(l => l.includes('-->')); if (i < 0) continue;
    const m = re.exec(lines[i]); if (!m) continue;
    const t = lines.slice(i + 1).join('\n').replace(/<[^>]+>|\{\\[^}]*\}/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
    if (t) out.push({ s: ts(m), e: ts(m.slice(4)), t });
  }
  return out.sort((a, b) => a.s - b.s);
}
async function setSub(key, label, quiet) {
  const s = S, seq = ++s.subSeq;
  s.subKey = key; s.cues = []; $('.pl-subs', root).textContent = '';
  const sv = key && syncOf(s).subs?.[key]; s.subShift = +sv?.[0] || 0; s.subScale = +sv?.[1] || 1;
  $('[data-a=subs]', root).classList.toggle('on', !!key);
  if (!quiet) { if (key) localStorage.setItem('vf-sub', label); else localStorage.removeItem('vf-sub'); }
  if (!key) return;
  try {
    if (WEB) { const text = await media.subText(s.id, s.idx, key); if (S !== s || s.subSeq !== seq) return; s.cues = parseVtt(text); if (!s.cues.length && !quiet) toast('Ces sous-titres sont vides.'); return; }
    const r = await fetch(`/api/subs/${s.id}/${s.idx}/${key}`);
    if (!r.ok) throw 0;
    const reader = r.body.getReader(), dec = new TextDecoder(); let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (S !== s || s.subSeq !== seq) { reader.cancel().catch(() => {}); return; }
      if (value) { text += dec.decode(value, { stream: true }); s.cues = parseVtt(text); }
      if (done) break;
    }
    if (!s.cues.length && !quiet) toast('Ces sous-titres sont vides.');
  } catch { if (S === s && s.subSeq === seq && !quiet) toast('Impossible de charger ces sous-titres.'); }
}
async function importSub(file) {
  const s = S; if (!s?.info) return;
  if (!/\.(srt|vtt|ass|ssa)$/i.test(file.name)) return toast('Formats acceptés pour les sous-titres : .srt, .vtt, .ass');
  try {
    const r = await call('POST', `/api/subs/${s.id}/${s.idx}?name=${encodeURIComponent(file.name)}`, file, 'application/octet-stream');
    if (S !== s) return;
    s.info.subs.unshift({ key: r.key, label: r.label, source: 'import' });
    await setSub(r.key, r.label); toast(`Sous-titres « ${r.label} » ajoutés.`);
    if (s.panel === 'subs') panel('subs', true);
  } catch (e) { toast(e.message); }
}
export function playerDrop(file) { importSub(file); }
const subPicker = Object.assign(document.createElement('input'), { type: 'file', id: 'vf-subfile', className: 'file-hidden', accept: '.srt,.vtt,.ass,.ssa,text/plain,text/vtt', tabIndex: -1 });
subPicker.setAttribute('aria-hidden', 'true');
document.body.append(subPicker);
subPicker.addEventListener('change', () => { if (subPicker.files[0] && S) importSub(subPicker.files[0]); subPicker.value = ''; });

// ───────── panneaux ─────────
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
function panel(name, keep) {
  const el = $('.pl-panel', root), s = S;
  if (!keep && s.panel === name) name = null;
  s.panel = name; el.hidden = !name;
  $$('.pl-right .pb', root).forEach(b => b.setAttribute('aria-expanded', b.dataset.a === name));
  if (!name) return wake();
  if (name === 'subs') {
    const audio = s.info.audio.length ? s.info.audio : [{ n: 0, label: 'Piste d\'origine' }], can = !!store.lib.ffmpeg && !WEB;
    el.innerHTML = `<div class="pp-cols"><div class="pp-col"><h4>Audio</h4>${audio.map(a => `<button class="pp-item${a.n === s.audio ? ' sel' : ''}" data-audio="${a.n}">${esc(a.label)}</button>`).join('')}</div>
      <div class="pp-col"><h4>Sous-titres</h4><button class="pp-item${!s.subKey ? ' sel' : ''}" data-sub="">Désactivés</button>${s.info.subs.map(x => `<button class="pp-item${x.key === s.subKey ? ' sel' : ''}" data-sub="${esc(x.key)}" data-label="${esc(x.label)}">${esc(x.label)}<small>${esc(x.source)}</small></button>`).join('')}${s.subsPending ? '<div class="pp-wait">Recherche de sous-titres sur internet…</div>' : ''}</div></div>
      <div class="pp-foot"><label class="btn ghost" for="vf-subfile" role="button" tabindex="0" data-import>Importer un fichier de sous-titres</label><span class="pp-tip">ou glisse le fichier sur la vidéo</span>${WEB ? '' : `<div class="pp-find"><select data-findlang aria-label="Langue des sous-titres à chercher"${s.finding ? ' disabled' : ''}>${FIND_LANGS.map(([c, n]) => `<option value="${c}"${c === findLang() ? ' selected' : ''}>${n}</option>`).join('')}</select><button class="btn red" data-a="findsub"${s.finding ? ' disabled' : ''}>${s.finding ? 'Recherche en cours…' : s.info.subs.some(x => x.source === 'internet') ? 'Chercher une autre version' : 'Chercher sur internet'}</button></div>`}</div>
      <div class="pp-sync"><h4>Synchronisation</h4>
        <div class="sync-row"><b>Son</b><div class="sync"><button data-ad="-50" aria-label="Avancer le son de 50 millisecondes"${can ? '' : ' disabled'}>−</button><output>${fmtAd(s.ad)}</output><button data-ad="50" aria-label="Retarder le son de 50 millisecondes"${can ? '' : ' disabled'}>+</button></div><span>${can ? 'Le son arrive avant l\'image : appuie sur +. Après l\'image : sur −.' : 'Réglage du son : seulement dans la version serveur.'}</span>${s.ad ? '<button class="sync-link" data-ad="0">Remettre à zéro</button>' : ''}</div>
        <div class="sync-row"><b>Sous-titres</b><div class="sync"><button data-shift="-0.1" aria-label="Avancer les sous-titres d'un dixième de seconde"${s.subKey ? '' : ' disabled'}>−</button><output>${fmtShift(s.subShift)}</output><button data-shift="0.1" aria-label="Retarder les sous-titres d'un dixième de seconde"${s.subKey ? '' : ' disabled'}>+</button></div><span>${s.subKey ? 'Le texte arrive avant la voix : appuie sur +. Maj + clic : une seconde.' : 'Choisis des sous-titres pour les régler.'}</span>${s.subKey && can ? `<button class="sync-link" data-a="autosync"${s.syncing ? ' disabled' : ''}>${s.syncing ? 'Analyse des dialogues…' : 'Caler automatiquement'}</button>` : ''}${s.subKey && (s.subShift || s.subScale !== 1) ? '<button class="sync-link" data-shift="0">Remettre à zéro</button>' : ''}</div>
      </div>`;
  } else if (name === 'quality') {
    const list = qualities(s.info), o = origLabel(s.info);
    const note = WEB ? 'Le site web lit le fichier tel quel. Le choix de qualité se fait dans la version ordinateur de VALFLIX.' : !store.lib.ffmpeg ? 'Changer de qualité demande ffmpeg sur cet ordinateur.' : !list.length ? 'Ce fichier est déjà dans une petite taille : rien de plus léger à proposer.' : 'Une qualité plus basse demande moins de débit : utile sur une connexion lente ou à distance.';
    el.innerHTML = `<div class="pp-quality"><h4>Qualité</h4><button class="pp-item${!s.q ? ' sel' : ''}" data-q="0">Originale${o ? ` (${o})` : ''}<small>la meilleure</small></button>${list.map(x => `<button class="pp-item${x.q === s.q ? ' sel' : ''}" data-q="${x.q}">${x.label}<small>${x.hint}</small></button>`).join('')}<p>${note}</p></div>`;
  } else if (name === 'speed') {
    el.innerHTML = `<div class="pp-speed"><h4>Vitesse de lecture</h4><div class="speeds">${SPEEDS.map(x => `<button class="${x === s.rate ? 'sel' : ''}" data-rate="${x}"><i></i>${x === 1 ? '1x (Normale)' : String(x).replace('.', ',') + 'x'}</button>`).join('')}</div></div>`;
  } else if (name === 'eps') {
    const t = titleOf(s.id);
    el.innerHTML = `<div class="pp-eps"><h4>${esc(s.info.title)}</h4>${s.info.episodes.map((e, i) => `<button class="pp-ep${e.idx === s.idx ? ' sel' : ''}" data-ep="${e.idx}"><em>${e.episode ?? i + 1}</em><img src="${t ? thumb(t, t.files.find(f => f.idx === e.idx) || e) : ''}" alt="" loading="lazy"><b>${esc(e.label || 'Épisode ' + (e.episode ?? i + 1))}</b></button>`).join('')}</div>`;
    $('.pp-ep.sel', el)?.scrollIntoView({ block: 'center' });
  }
}
function setAudio(n) {
  const s = S; if (n === s.audio) return;
  if (!store.lib.ffmpeg) return toast(WEB ? 'Le site web ne peut pas changer de piste audio. La version ordinateur de VALFLIX le fait.' : 'Changer de piste audio demande ffmpeg sur cet ordinateur.');
  const lab = s.info.audio.find(a => a.n === n)?.label; if (lab) localStorage.setItem('vf-audio', lab.split(' · ')[0]);
  s.audio = n; pickMode();
  start(s.lastT, true); panel('subs', true);
}

// ───────── événements ─────────
function bind() {
  const v = V();
  bindRoot();
  const hide = () => { $('.pl-load', root).hidden = true; };
  v.addEventListener('playing', () => { hide(); S.retries = 0; wake(); });
  v.addEventListener('canplay', hide);
  v.addEventListener('waiting', () => load$());
  v.addEventListener('seeking', () => load$());
  v.addEventListener('seeked', () => { if (v.readyState > 2) hide(); });
  v.addEventListener('play', () => { $('[data-a=toggle]', root).innerHTML = I.pause; wake(); });
  v.addEventListener('pause', () => { $('[data-a=toggle]', root).innerHTML = I.play; root.classList.remove('idle'); saveProgress(); });
  v.addEventListener('volumechange', () => { localStorage.setItem('vf-vol', v.volume); localStorage.setItem('vf-muted', v.muted ? '1' : '0'); syncVol(); });
  v.addEventListener('error', () => {
    const s = S; if (!s || !v.getAttribute('src')) return;
    if (s.mode === 'direct' && store.lib.ffmpeg && !s.triedConvert) { s.triedConvert = true; s.mode = 'convert'; return start(s.lastT); }
    if (s.mode === 'convert' && !s.h264 && !s.q && s.info?.copy) { s.h264 = true; return start(s.lastT); }
    if (s.retries++ < 2) return setTimeout(() => { if (S === s) start(s.lastT); }, 1500);
    fail(WEB ? 'Ce fichier ne se lit pas dans un navigateur, ou plus aucune source ne l\'envoie. Les .mp4 et .webm passent ; un .mkv ou un son AC3/DTS demande la version ordinateur de VALFLIX.' : store.lib.ffmpeg ? 'La vidéo n\'arrive pas. Le torrent n\'a peut-être plus de source, ou le fichier est abîmé.' : 'Ce format demande ffmpeg, qui n\'est pas installé sur cet ordinateur. Les fichiers .mp4 et .webm se lisent sans lui.');
  });
  v.addEventListener('ended', () => {
    const s = S, d = dur();
    // En conversion, le flux peut s'arrêter avant la fin (source lente) : on relance là où on en était.
    if (s.mode === 'convert' && d && s.lastT < d - 20 && s.retries++ < 3) return start(s.lastT);
    saveProgress(true);
    if (s.info?.next) s.onNav?.(s.info.next.idx); else close();
  });
  bindTimeline();
}
let rootBound = false;
function bindRoot() {
  if (rootBound) return; rootBound = true;
  root.addEventListener('mousemove', wake);
  root.addEventListener('pointerdown', wake);
  root.addEventListener('click', e => {
    const v = V();
    const s = S; if (!s) return;
    const b = e.target.closest('[data-a],[data-sub],[data-audio],[data-rate],[data-ep],[data-shift],[data-ad],[data-q]');
    if (!b) {
      if (s.panel && !e.target.closest('.pl-panel')) return panel(null);
      if (e.target.matches('video, .pl-ui, .pl-top, .pl-subs, .pl-load, .pl-bottom')) toggle();
      return;
    }
    const d = b.dataset;
    if ('sub' in d) { setSub(d.sub || null, d.label || ''); return panel('subs', true); }
    if ('audio' in d) return setAudio(+d.audio);
    if ('q' in d) return setQuality(+d.q);
    if (d.rate) { s.rate = +d.rate; V().playbackRate = s.rate; return panel('speed', true); }
    if (d.ep) { if (+d.ep !== s.idx) s.onNav?.(+d.ep); return panel(null); }
    if (d.shift) { if (+d.shift === 0) { s.subShift = 0; s.subScale = 1; syncSave(); return panel('subs', true); } return shiftSubs(+d.shift * (e.shiftKey ? 10 : 1)); }
    if (d.ad) return shiftAudio(+d.ad);
    switch (d.a) {
      case 'close': return close();
      case 'toggle': return toggle();
      case 'back10': return seek(cur() - 10);
      case 'fwd10': return seek(cur() + 10);
      case 'mute': v.muted = !v.muted; if (!v.muted && v.volume === 0) v.volume = 0.5; return;
      case 'next': return s.info?.next && s.onNav?.(s.info.next.idx);
      case 'full': return toggleFull();
      case 'retry': s.retries = 0; s.h264 = false; if (!s.info) return openPlayer(s.id, s.idx, { onClose: s.onClose, onNav: s.onNav }); return start(s.lastT);
      case 'autosync': return autoSync();
      case 'findsub': return findSub();
      case 'subs': case 'speed': case 'eps': case 'quality': return s.info && panel(d.a);
    }
  });
  root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-import]')) { e.preventDefault(); e.stopPropagation(); subPicker.click(); } });
  root.addEventListener('change', e => { if (e.target.matches('[data-findlang]')) localStorage.setItem('vf-sublang', e.target.value); });
  root.addEventListener('dblclick', e => { if (S && e.target.matches('video, .pl-ui, .pl-top, .pl-subs')) toggleFull(); });
}
function bindTimeline() {
  const v = V(), tl = $('.tl', root);
  $('.vol-pop input', root).addEventListener('input', e => { v.volume = +e.target.value; v.muted = v.volume === 0; });
  const fracAt = e => { const r = tl.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  const tip = e => { const f = fracAt(e), el = $('.tl-tip', root); el.style.left = f * 100 + '%'; el.textContent = clock(f * dur()); return f; };
  tl.addEventListener('pointermove', e => { const f = tip(e); if (S.drag) { S.dragT = f * dur(); setBar(f); } });
  tl.addEventListener('pointerdown', e => { if (!S.info || !dur()) return; tl.setPointerCapture(e.pointerId); S.drag = true; tl.classList.add('drag'); const f = tip(e); S.dragT = f * dur(); setBar(f); });
  const up = e => { if (!S?.drag) return; S.drag = false; tl.classList.remove('drag'); seek(fracAt(e) * dur()); };
  tl.addEventListener('pointerup', up); tl.addEventListener('pointercancel', () => { if (S) { S.drag = false; tl.classList.remove('drag'); } });
}
document.addEventListener('fullscreenchange', () => { if (S) $('[data-a=full]', root).innerHTML = fullEl() ? I.unfull : I.full; });
document.addEventListener('keydown', e => {
  if (!S || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.matches?.('input:not([type=range]), select, textarea')) return;
  const v = V(); let done = true;
  switch (e.key) {
    case ' ': case 'k': case 'K': if (e.target.matches?.('button') && e.key === ' ') { done = false; break; } toggle(); break;
    case 'ArrowLeft': seek(cur() - 10); flash(I.back10); break;
    case 'ArrowRight': seek(cur() + 10); flash(I.fwd10); break;
    case 'ArrowUp': v.muted = false; v.volume = Math.min(1, v.volume + 0.1); break;
    case 'ArrowDown': v.volume = Math.max(0, v.volume - 0.1); break;
    case 'm': case 'M': v.muted = !v.muted; break;
    case 'f': case 'F': toggleFull(); break;
    case 'c': case 'C': if (S.info) { if (S.subKey) setSub(null, ''); else if (S.info.subs[0]) setSub(S.info.subs[0].key, S.info.subs[0].label); } break;
    case 'g': case 'G': if (S.info) shiftSubs(-0.1); break;
    case 'h': case 'H': if (S.info) shiftSubs(0.1); break;
    case 'b': case 'B': if (S.info) shiftAudio(-50); break;
    case 'n': case 'N': if (S.info) shiftAudio(50); break;
    case 'Escape': if (S.panel) panel(null); else if (!fullEl()) close(); break;
    default: done = false;
  }
  if (done) { e.preventDefault(); wake(); }
});
addEventListener('pagehide', () => { if (S) saveProgress(); });

function teardown() {
  const s = S; if (!s) return;
  saveProgress();
  cancelAnimationFrame(s.raf); clearTimeout(s.idleTimer);
  const v = V(); if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
  S = null; root.innerHTML = '';
}
function close() { const cb = S?.onClose; if (fullEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); if (cb) cb(); else closePlayer(); }
export function closePlayer() {
  teardown(); root.hidden = true; root.classList.remove('idle');
  document.body.classList.remove('locked');
}
