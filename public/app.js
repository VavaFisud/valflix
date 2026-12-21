import { I, $, $$, esc, fmtSize, fmtSpeed, fmtDur, fmtEta, pct, store, titleOf, thumb, cover, started, watched, nextFile, epName, call, toast, WEB, media } from './ui.js';
import { openPlayer, closePlayer, isPlayerOpen, playerDrop } from './player.js';
import { initProfiles, syncProfiles } from './profiles.js';
import { placeholder } from './shared.js';

const app = $('#app'), hc = $('#hovercard'), modalRoot = $('#modal-root');
const SINTEL = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel&tr=udp%3A%2F%2Fexplodie.org%3A6969&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337&tr=wss%3A%2F%2Ftracker.btorrent.xyz&tr=wss%3A%2F%2Ftracker.openwebtorrent.com&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F&xs=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2Fsintel.torrent';
let sig = '', detail = null, lastView = '#/', loaded = false;

const place = () => store.lib?.place || 'cet ordinateur';

// ───────── recherche sur internet : cartes du catalogue, fiche d'un titre, torrents ─────────
const canFind = () => !WEB && store.lib.canAdd !== false;
const isLink = v => /^magnet:\?/i.test(v) || /^[0-9a-f]{40}$/i.test(v);
const web = { q: '', state: 'idle', items: [], err: '', raw: false, rawState: 'idle', results: [], source: '', rawErr: '' };
let webTimer = 0, webSeq = 0, cat = null;
const fallbackImg = name => 'data:image/svg+xml,' + encodeURIComponent(placeholder(name || 'VALFLIX'));
// Une image du catalogue qui manque est remplacée par l'image d'attente du titre.
document.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && i.dataset.fb != null && !i.dataset.failed) { i.dataset.failed = 1; i.src = fallbackImg(i.dataset.fb); } }, true);

// Rangées du catalogue sur l'accueil et les pages Films / Séries (tendances, populaires, genres).
const shelves = {}, catItems = new Map();
const remember = list => { for (const x of list) catItems.set(x.key, x); return list; };
const skeleton = `<section class="row skel"><h2><i></i></h2><div class="skel-track">${'<span class="card"></span>'.repeat(6)}</div></section>`.repeat(2);
function shelfRows(page) {
  const s = shelves[page];
  if (s?.state === 'err') return '';
  if (s?.state !== 'done') return skeleton;
  const mine = new Set(store.lib.titles.map(t => `${t.name.toLowerCase()}|${t.year || ''}`));
  return s.rows.map(r => row(r.title, r.items.filter(x => !mine.has(`${x.name.toLowerCase()}|${x.year || ''}`)), catCard)).join('');
}
function shelf(page) {
  if (!loaded || !canFind()) return '';
  if (!shelves[page]) loadShelf(page);
  return `<div class="rows shelf" data-shelf="${page}">${shelfRows(page)}</div>`;
}
async function loadShelf(page) {
  const s = shelves[page] = { state: 'wait', rows: [] };
  try { s.rows = (await call('GET', '/api/browse?page=' + page)).rows; for (const r of s.rows) remember(r.items); s.state = 'done'; }
  catch { s.state = 'err'; setTimeout(() => { if (shelves[page] === s) delete shelves[page]; }, 60000); }
  const el = $(`[data-shelf="${page}"]`, app);
  if (el) { el.innerHTML = shelfRows(page); $$('.track', el).forEach(syncArrows); }
}
function catHoverHTML(x) {
  const meta = [x.rating ? `<span class="match">Note ${x.rating} %</span>` : '', x.type === 'series' ? 'Série' : 'Film', x.year || ''].filter(Boolean);
  return `<div class="hc-img" data-cat="${esc(x.key)}"><img src="${esc(x.image || fallbackImg(x.name))}" data-fb="${esc(x.name)}" alt=""><span class="card-name">${esc(x.name)}</span></div>
  <div class="hc-body"><div class="hc-actions"><button class="rb primary" data-cat="${esc(x.key)}" data-tip="Ajouter" aria-label="Ajouter">${I.add}</button><button class="rb" data-cat="${esc(x.key)}" data-tip="Plus d'infos" aria-label="Plus d'infos">${I.down}</button></div>
  <div class="meta">${meta.map(m => `<span>${m}</span>`).join('')}</div>${x.overview ? `<p class="hc-desc">${esc(x.overview)}</p>` : ''}</div>`;
}

const catCard = x => `<a class="card cat" href="#" data-cat="${esc(x.key)}" draggable="false" aria-label="${esc(x.name)}"><img src="${esc(x.image || fallbackImg(x.name))}" data-fb="${esc(x.name)}" alt="" loading="lazy"><span class="card-name">${esc(x.name)}</span><span class="tag dark">${x.type === 'series' ? 'Série' : 'Film'}${x.year ? ' · ' + x.year : ''}</span></a>`;
// Une ligne par torrent. mode 'raw' : le nom du film en titre ; dans une fiche : ce qui distingue les versions entre elles.
function versionRow(r, mode) {
  const quality = r.tags.filter(t => t !== 'Filmé en salle'), cam = r.tags.includes('Filmé en salle');
  const pack = r.whole ? 'Série complète' : r.episode != null ? `Saison ${r.season ?? 1} · épisode ${r.episode}` : r.season != null ? `Saison ${r.season} complète` : '';
  const head = mode === 'raw' ? `${r.title}${r.year ? ` (${r.year})` : ''}${pack ? ' · ' + pack : ''}` : mode === 'series' ? pack || r.title : quality.join(' · ') || 'Qualité non précisée';
  const badges = (mode === 'movie' ? [] : quality).map(t => `<span class="badge">${esc(t)}</span>`).join('') + (cam ? '<span class="badge warn">Filmé en salle</span>' : '') + (r.best ? '<span class="badge good">Conseillée</span>' : '');
  const btn = r.have ? `<button class="btn ghost" data-info="${r.hash}">Déjà ajouté</button>` : !r.fits ? '<button class="btn ghost" disabled>Trop gros</button>' : `<button class="btn red" data-web="${r.hash}">Ajouter</button>`;
  return `<div class="wr"><div class="wr-main"><b>${esc(head)}</b><small>${esc(r.name)}</small><div class="wr-tags">${badges}<span>${fmtSize(r.size)}</span><span>${r.seeders} source${r.seeders > 1 ? 's' : ''}</span>${r.fits || r.have ? '' : `<span>pas assez de place libre sur ${esc(place())}</span>`}</div></div>${btn}</div>`;
}
function catGrid() {
  if (web.state === 'wait') return '<div class="wr-note">Recherche…</div>';
  if (web.state === 'err') return `<div class="wr-note">${esc(web.err)}</div>`;
  if (web.state !== 'done') return '';
  return web.items.length ? `<div class="grid">${web.items.map(catCard).join('')}</div>` : `<div class="wr-note">Aucun film ni série trouvé pour « ${esc(web.q)} ». Vérifie l'orthographe, ou essaie le titre d'origine.</div>`;
}
function rawBlock() {
  if (web.state !== 'done' && !web.raw) return '';
  if (!web.raw) return `<div class="raw-more"><button data-act="raw">Tu ne trouves pas ? Voir tous les torrents pour « ${esc(web.q)} »</button></div>`;
  let body;
  if (web.rawState === 'err') body = `<div class="wr-note">${esc(web.rawErr)}</div>`;
  else if (web.rawState !== 'done') body = '<div class="wr-note">Recherche des torrents…</div>';
  else if (!web.results.length) body = `<div class="wr-note">Aucun torrent trouvé pour « ${esc(web.q)} ». Essaie le titre d'origine (souvent en anglais), avec l'année : « Elysium 2013 ».</div>`;
  else body = web.results.map(r => versionRow(r, 'raw')).join('') + `<div class="wr-foot">Résultats de ${esc(web.source)}, les plus partagés d'abord. Plus un torrent a de sources, plus il démarre vite.</div>`;
  return `<h2 class="sec">Torrents trouvés</h2><div class="wr-list">${body}</div>`;
}
function paintWeb() { const a = $('#cat-results'), b = $('#raw-results'); if (a) a.innerHTML = catGrid(); if (b) b.innerHTML = rawBlock(); }
function webSearch(q, now) {
  q = q.trim();
  if (!canFind() || q.length < 2 || isLink(q)) { clearTimeout(webTimer); webSeq++; Object.assign(web, { q: '', state: 'idle', items: [], raw: false, results: [] }); return paintWeb(); }
  if (q === web.q && !(now && web.state === 'err')) { if (now && web.state === 'wait') { clearTimeout(webTimer); runWeb(); } return; }
  Object.assign(web, { q, state: 'wait', items: [], raw: false, rawState: 'idle', results: [] }); paintWeb();
  clearTimeout(webTimer); webSeq++;
  if (now) runWeb(); else webTimer = setTimeout(runWeb, 600);
}
async function runWeb() {
  const seq = ++webSeq, q = web.q;
  try { const r = await call('GET', '/api/catalog?q=' + encodeURIComponent(q)); if (seq !== webSeq) return; Object.assign(web, { state: 'done', items: remember(r.items) }); }
  catch (e) { if (seq !== webSeq) return; Object.assign(web, { state: 'err', err: e.message }); }
  paintWeb();
  if (!web.items.length) runRaw(); // rien au catalogue : on montre directement les torrents
}
async function runRaw() {
  const seq = webSeq, q = web.q;
  Object.assign(web, { raw: true, rawState: 'wait' }); paintWeb();
  try { const r = await call('GET', '/api/search?q=' + encodeURIComponent(q)); if (seq !== webSeq) return; Object.assign(web, { rawState: 'done', results: r.results, source: r.source }); }
  catch (e) { if (seq !== webSeq) return; Object.assign(web, { rawState: 'err', rawErr: e.message }); }
  paintWeb();
}
function searchPage(titles, raw) {
  const words = raw.toLowerCase().split(/\s+/).filter(Boolean), mine = titles.filter(t => { const hay = `${t.name} ${t.rawName} ${t.year || ''}`.toLowerCase(); return words.every(w => hay.includes(w)); });
  if (!canFind()) return gridPage('Recherche', mine, `Aucun résultat pour « ${esc(raw)} » dans ta bibliothèque.`, `Titres associés à : ${raw}`);
  return `<div class="page"><h1>Recherche</h1><div class="sub">${esc(`Résultats pour : ${raw}`)}</div>
    ${mine.length ? `<h2 class="sec">Dans ta bibliothèque</h2><div class="grid">${mine.map(card).join('')}</div>` : ''}
    <h2 class="sec">Films et séries à ajouter</h2><div id="cat-results">${catGrid()}</div><div id="raw-results">${rawBlock()}</div></div>`;
}
function goSearch(q) { closeDialog(); sInput.value = q; $('#search').classList.add('open'); location.hash = '#/search/' + encodeURIComponent(q); webSearch(q, true); }

// ───────── fiche d'un titre du catalogue : image, résumé, versions à ajouter ─────────
function catFiche() {
  const c = cat, i = c.info || c.item || {}, name = i.name || '', series = i.type === 'series', done = c.state === 'done';
  const have = c.results.find(r => r.have), best = c.results.find(r => r.best);
  let action = '';
  if (c.state === 'wait') action = '<span class="dm-wait">Recherche des versions disponibles…</span>';
  else if (have && !series) action = `<button class="btn-play" data-info="${have.hash}">${I.play}Déjà dans ta bibliothèque</button>`;
  else if (best) action = `<button class="btn-play" data-web="${best.hash}">${I.add}Ajouter${best.tags[0] ? ' · ' + esc(best.tags[0]) : ''} · ${fmtSize(best.size)}</button>`;
  else if (done && series && c.results.length) action = '<span class="dm-wait">Choisis une saison ou un épisode plus bas.</span>';
  const meta = [i.rating ? `<span class="match">Note ${i.rating} %</span>` : '', i.year || '', series ? (i.seasons ? `${i.seasons} saison${i.seasons > 1 ? 's' : ''}` : 'Série') : i.runtime ? fmtDur(i.runtime * 60) : 'Film'].filter(Boolean);
  const seasons = [...new Set(c.results.filter(r => !r.whole && r.season != null).map(r => r.season))].sort((a, b) => a - b), whole = c.results.some(r => r.whole);
  const shown = !series || c.season === '' ? c.results : c.season === 'w' ? c.results.filter(r => r.whole) : c.results.filter(r => !r.whole && r.season === +c.season);
  let list;
  if (c.state === 'wait') list = '<div class="wr-note">Recherche des versions disponibles…</div>';
  else if (c.state === 'err' || (c.error && !c.results.length)) list = `<div class="wr-note">${esc(c.error)}</div>`;
  else if (!c.results.length) list = '<div class="wr-note">Aucun torrent trouvé pour ce titre pour l\'instant. Les sorties récentes mettent parfois quelques semaines à arriver.</div>';
  else list = shown.map(r => versionRow(r, series ? 'series' : 'movie')).join('') + `<div class="wr-foot">Résultats de ${esc(c.source)}, les plus partagés d'abord. Plus une version a de sources, plus elle démarre vite.</div>`;
  const pick = series && seasons.length + (whole ? 1 : 0) > 1 ? `<select data-cat-season aria-label="Saison"><option value="">Tout voir</option>${seasons.map(n => `<option value="${n}"${String(n) === c.season ? ' selected' : ''}>Saison ${n}</option>`).join('')}${whole ? `<option value="w"${c.season === 'w' ? ' selected' : ''}>Série complète</option>` : ''}</select>` : done && c.results.length ? `<span>${c.results.length} version${c.results.length > 1 ? 's' : ''}</span>` : '';
  return `<div class="dm" role="dialog" aria-modal="true" aria-label="${esc(name)}">
    <button class="dm-close" data-close aria-label="Fermer">${I.close}</button>
    <div class="dm-hero"><img src="${esc(i.backdrop || i.image || fallbackImg(name))}" data-fb="${esc(name)}" alt=""><div class="dm-hero-in"><div class="treatment">${esc(name)}</div><div class="dm-actions">${action}</div></div></div>
    <div class="dm-body"><div class="dm-cols"><div><div class="meta">${meta.map(m => `<span>${m}</span>`).join('')}</div><p>${esc(i.overview || (c.info ? 'Pas de résumé pour ce titre.' : ''))}</p></div>
      <div class="facts"><div><span>Type : </span>${series ? 'Série' : 'Film'}</div>${i.genres?.length ? `<div><span>Genres : </span>${i.genres.map(esc).join(', ')}</div>` : ''}${i.original && i.original !== name ? `<div><span>Titre d'origine : </span>${esc(i.original)}</div>` : ''}</div></div>
      <div class="ep-head"><h3>Versions disponibles</h3>${pick}</div><div class="wr-list">${list}</div>
    </div></div>`;
}
function renderCat() {
  if (!cat) return;
  let ov = $('.overlay[data-catov]', modalRoot);
  if (!ov) { modalRoot.innerHTML = '<div class="overlay" data-catov></div>'; ov = modalRoot.firstChild; document.body.classList.add('locked'); }
  const top = ov.scrollTop, fresh = !ov.firstChild;
  ov.innerHTML = catFiche(); ov.scrollTop = top;
  if (!fresh) ov.firstChild.style.animation = 'none';
}
async function openCat(key) {
  hideHover(); detail = null;
  const mine = cat = { key, item: catItems.get(key), state: 'wait', results: [], season: '', source: '', error: '' };
  renderCat();
  try { const r = await call('GET', '/api/title?key=' + encodeURIComponent(key)); if (cat !== mine) return; Object.assign(cat, { state: 'done', info: r.info, results: r.results, source: r.source, error: r.error }); }
  catch (e) { if (cat !== mine) return; Object.assign(cat, { state: 'err', error: e.message }); }
  renderCat();
}

// ───────── état d'un titre, en mots ─────────
function status(t) {
  if (!t.ready) return t.paused ? 'En pause' : WEB ? 'Recherche d\'une source compatible navigateur…' : 'Recherche du torrent…';
  if (t.done) return 'Téléchargé';
  if (t.paused) return `En pause · ${pct(t.progress)} %`;
  if (WEB && !t.peers && !t.speed) return `${pct(t.progress)} % · aucune source compatible navigateur pour l'instant`;
  const bits = [`${pct(t.progress)} %`, `${t.peers} source${t.peers > 1 ? 's' : ''}`];
  if (t.speed > 1000) bits.push(fmtSpeed(t.speed));
  if (t.eta) bits.push('reste ' + fmtEta(t.eta));
  return bits.join(' · ');
}
const kindLabel = t => (t.kind === 'series' ? 'Série' : 'Film');
const isRecent = t => Date.now() - t.addedAt < 36 * 3600e3;
const route = () => {
  const [name = 'home', a, b] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: name || 'home', a: a ? decodeURIComponent(a) : '', b };
};

// ───────── briques HTML ─────────
function card(t) {
  const f = nextFile(t);
  let extra = '';
  if (started(f)) extra = `<span class="bar"><i style="width:${Math.round((f.t / (f.d || f.t * 2)) * 100)}%"></i></span>`;
  else if (!t.ready) extra = `<span class="tag dark">${t.paused ? 'En pause' : 'Recherche…'}</span>`;
  else if (!t.done) extra = `<span class="tag dark" data-live-tag="${t.id}">${t.paused ? 'En pause' : pct(t.progress) + ' %'}</span>`;
  else if (isRecent(t)) extra = '<span class="tag">Ajout récent</span>';
  return `<a class="card" href="#" data-id="${t.id}" draggable="false" aria-label="${esc(t.name)}"><img src="${esc(cover(t, f))}" alt="" loading="lazy"><span class="card-name">${esc(t.name)}</span>${extra}</a>`;
}
const row = (title, list, make = card) => (list.length ? `<section class="row"><h2>${esc(title)}</h2><button class="arrow l" aria-label="Voir les titres précédents" disabled><span>${I.left}</span></button><div class="track">${list.map(x => make(x)).join('')}</div><button class="arrow r" aria-label="Voir plus de titres"><span>${I.right}</span></button></section>` : '');
const dot = '<i></i>';

function billboard(t) {
  const f = nextFile(t);
  const meta = [kindLabel(t), ...(t.genres || []).slice(0, 1), t.year, t.kind === 'series' ? `${t.files.length} épisodes` : f?.d ? fmtDur(f.d) : '', t.quality, t.size ? fmtSize(t.size) : ''].filter(Boolean);
  const resume = started(f);
  const badges = [];
  if (!t.done) badges.push(`<span class="bb-badge"><b></b><span data-live="${t.id}">${esc(status(t))}</span></span>`);
  else if (isRecent(t)) badges.push('<span class="bb-badge"><b></b>Ajout récent</span>');
  return `<section class="billboard"><img src="${esc(cover(t, f))}" alt=""><div class="bb-in">
    <div class="treatment">${esc(t.name)}</div>
    <div class="bb-meta">${meta.map((m, i) => `<span${i ? ' class="soft"' : ''}>${esc(m)}</span>`).join(dot)}</div>
    ${t.overview ? `<p class="bb-desc">${esc(t.overview)}</p>` : ''}
    <div class="bb-row">
      <button class="pill white" data-play="${t.id}" ${f ? '' : 'disabled'}>${I.play}${resume ? 'Reprendre' : 'Lecture'}</button>
      <button class="pill grey" data-info="${t.id}">Plus d'infos</button>
      <div class="bb-badges">${badges.join('')}</div>
    </div></div></section>`;
}
const emptyBoard = () => `<section class="billboard empty"><div class="empty-in">
  <div class="treatment">Ta séance commence ici</div>
  <p>${WEB ? 'Colle un lien magnet ou dépose un fichier .torrent : la lecture démarre dans ce navigateur pendant que le fichier arrive.' : 'Écris le nom d\'un film ou d\'une série, ou colle un lien magnet : la lecture démarre pendant que le fichier se télécharge sur ' + place() + '.'}</p>
  <form class="magnet-form" data-form="magnet"><input class="field" name="magnet" placeholder="${WEB ? 'magnet:?xt=urn:btih:…' : 'Nom d\'un film, ou lien magnet'}" autocomplete="off" aria-label="${WEB ? 'Lien magnet' : 'Nom d\'un film ou lien magnet'}"><button class="pill red">${WEB ? 'Ajouter' : 'Chercher'}</button></form>
  <div class="empty-links"><button data-act="pick">Choisir un fichier .torrent</button><button data-act="sintel">Essayer avec « Sintel », un film libre de droits</button></div>
  ${WEB ? '<p class="web-note">Version site web : tout tourne dans cet onglet, sans serveur. Un navigateur ne peut joindre que les sources WebTorrent ; un torrent classique qui n\'en a aucune ne démarrera pas ici.</p>' : ''}
</div></section>`;

const emptyGuest = () => `<section class="billboard empty"><div class="empty-in"><div class="treatment">Rien à regarder pour l'instant</div><p>La bibliothèque est vide. Les titres ajoutés par l'administrateur apparaîtront ici.</p></div></section>`;

function home(titles) {
  const sh = shelf('home');
  if (!titles.length) return `<div class="top-wrap">${store.lib.canAdd === false ? emptyGuest() : emptyBoard()}</div>${sh}`;
  const byWatch = [...titles].filter(t => t.files.some(f => started(f) || (t.kind === 'series' && f.at))).sort((a, b) => Math.max(...b.files.map(f => f.at)) - Math.max(...a.files.map(f => f.at)));
  const feat = byWatch.find(t => started(nextFile(t))) || titles.find(t => t.ready && t.files.length) || titles[0];
  const rows = [row('Reprendre la lecture', byWatch), row('Ma liste', titles.filter(t => t.myList)), row('Ajouts récents', titles), row('En cours de téléchargement', titles.filter(t => !t.done))];
  const films = titles.filter(t => t.kind === 'movie'), series = titles.filter(t => t.kind === 'series');
  if (films.length && series.length) rows.push(row('Films', films), row('Séries', series));
  const genres = {};
  for (const t of titles) for (const g of t.genres || []) (genres[g] ||= []).push(t);
  for (const [g, list] of Object.entries(genres)) if (list.length > 1) rows.push(row(g, list));
  rows.push(row('Déjà vus', titles.filter(t => t.files.length && t.files.every(watched))));
  return `<div class="top-wrap">${billboard(feat)}</div><div class="rows${sh ? ' joined' : ''}">${rows.join('')}</div>${sh}`;
}
function gridPage(title, list, emptyMsg, sub = '') {
  return `<div class="page"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : `<div class="nothing">${emptyMsg}</div>`}</div>`;
}
// Pages Séries et Films : ce que tu as déjà, puis les rangées du catalogue.
function kindPage(title, list, page, emptyMsg) {
  const sh = shelf(page);
  if (!sh) return gridPage(title, list, emptyMsg);
  return `<div class="page slim"><h1>${esc(title)}</h1></div><div class="rows joined">${row('Dans ta bibliothèque', list)}</div>${sh}`;
}
function downloads(titles) {
  const rows = titles.map(t => {
    const f = nextFile(t);
    return `<div class="dl" data-row="${t.id}"><img src="${esc(cover(t, f))}" alt="" data-info="${t.id}"><div class="dl-main"><b>${esc(t.name)}</b><small><span data-live="${t.id}">${esc(status(t))}</span>${t.size ? ' · ' + fmtSize(t.size) : ''}</small><div class="dl-bar${t.done ? ' done' : ''}"><i data-live-bar="${t.id}" style="width:${pct(t.progress)}%"></i></div></div>
      <div class="dl-actions"><button class="rb primary" data-play="${t.id}" data-tip="Lecture" aria-label="Lecture" ${f ? '' : 'disabled'}>${I.play}</button>${t.done || t.mine === false ? '' : `<button class="rb" data-toggle="${t.id}" data-tip="${t.paused ? 'Reprendre le téléchargement' : 'Mettre en pause'}" aria-label="${t.paused ? 'Reprendre le téléchargement' : 'Mettre en pause'}">${t.paused ? I.download : I.pause}</button>`}${t.mine === false ? '' : `<button class="rb" data-del="${t.id}" data-tip="Supprimer" aria-label="Supprimer">${I.trash}</button>`}</div></div>`;
  }).join('');
  return `<div class="page"><h1>Téléchargements</h1>${store.lib.free != null ? `<div class="sub">${fmtSize(store.lib.free)} libres sur ${esc(place())}</div>` : ''}${titles.length ? `<div class="dl-list">${rows}</div>` : '<div class="nothing">Aucun torrent pour l\'instant. <button data-act="add">Ajouter un torrent</button></div>'}</div>`;
}

// ───────── rendu ─────────
function render() {
  const { titles } = store.lib, r = route();
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === r.name));
  hideHover();
  const add = '<button data-act="add">Ajouter un torrent</button>';
  if (r.name === 'series') app.innerHTML = kindPage('Séries', titles.filter(t => t.kind === 'series'), 'series', 'Aucune série dans ta bibliothèque. ' + add);
  else if (r.name === 'films') app.innerHTML = kindPage('Films', titles.filter(t => t.kind === 'movie'), 'films', 'Aucun film dans ta bibliothèque. ' + add);
  else if (r.name === 'liste') app.innerHTML = gridPage('Ma liste', titles.filter(t => t.myList), 'Ta liste est vide. Ajoute un titre avec le bouton + de sa fiche.');
  else if (r.name === 'telechargements') app.innerHTML = downloads(titles);
  else if (r.name === 'search') {
    app.innerHTML = searchPage(titles, r.a); webSearch(r.a);
  } else app.innerHTML = loaded ? home(titles) : '';
  $$('.track', app).forEach(syncArrows);
}
const signature = () => (store.lib.me?.id || '') + store.lib.canAdd + JSON.stringify(store.lib.titles.map(t => [t.id, t.name, t.myList, t.paused, t.done, t.ready, t.backdrop, t.kind, t.overview.length, t.files.map(f => [f.idx, f.thumb, Math.round(f.t / 20), f.at])]));
function live() {
  for (const t of store.lib.titles) {
    const st = status(t);
    $$(`[data-live="${t.id}"]`).forEach(el => { if (el.textContent !== st) el.textContent = st; });
    $$(`[data-live-bar="${t.id}"]`).forEach(el => { el.style.width = pct(t.progress) + '%'; });
    $$(`[data-live-tag="${t.id}"]`).forEach(el => { el.textContent = t.paused ? 'En pause' : pct(t.progress) + ' %'; });
  }
}
async function refresh(force) {
  try { store.lib = await call('GET', '/api/library'); } catch { return; }
  syncProfiles();
  const nt = store.lib.notice;
  if (nt && sessionStorage.getItem('vf-notice') !== String(nt.at)) { sessionStorage.setItem('vf-notice', nt.at); toast(nt.text); }
  loaded = true;
  const s = signature();
  if (s !== sig || force) {
    if (!hc.hidden && !force) return; // on attend la fin du survol pour ne pas faire sauter la page
    sig = s; render(); if (detail) renderDetail();
  }
  live();
}

// ───────── rangées : flèches ─────────
function syncArrows(track) {
  const r = track.parentElement;
  $('.arrow.l', r).disabled = track.scrollLeft < 8;
  $('.arrow.r', r).disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
}
app.addEventListener('scroll', e => { if (e.target.classList?.contains('track')) { syncArrows(e.target); hideHover(); } }, true);

// ───────── carte au survol ─────────
let hoverTimer = null, hoverId = null;
const canHover = matchMedia('(hover: hover)').matches;
function hideHover() { clearTimeout(hoverTimer); hoverTimer = null; if (!hc.hidden) { hc.hidden = true; hoverId = null; if (signature() !== sig) refresh(true); } }
function hoverHTML(t) {
  const f = nextFile(t);
  const meta = [kindLabel(t), t.quality ? `<span class="badge">${esc(t.quality)}</span>` : '', t.kind === 'series' ? `${t.files.length} épisodes` : f?.d ? fmtDur(f.d) : '', t.year || ''].filter(Boolean);
  const tags = t.genres?.length ? t.genres.map(esc) : [t.done ? 'Téléchargé' : `<span data-live-tag="${t.id}">${t.paused ? 'En pause' : pct(t.progress) + ' %'}</span>`, t.ready && !t.paused ? `${t.peers} source${t.peers > 1 ? 's' : ''}` : '', t.size ? fmtSize(t.size) : ''].filter(Boolean);
  return `<div class="hc-img" data-play="${t.id}"><img src="${esc(cover(t, f))}" alt=""><span class="card-name">${esc(t.name)}</span>${started(f) ? `<span class="bar"><i style="width:${Math.round((f.t / (f.d || f.t * 2)) * 100)}%"></i></span>` : ''}</div>
  <div class="hc-body"><div class="hc-actions">
    <button class="rb primary" data-play="${t.id}" data-tip="${started(f) ? 'Reprendre' : 'Lecture'}" aria-label="Lecture" ${f ? '' : 'disabled'}>${I.play}</button>
    <button class="rb" data-mylist="${t.id}" data-tip="${t.myList ? 'Retirer de Ma liste' : 'Ajouter à Ma liste'}" aria-label="Ma liste">${t.myList ? I.check : I.add}</button>
    ${t.mine === false ? '' : `<button class="rb" data-del="${t.id}" data-tip="Supprimer" aria-label="Supprimer">${I.trash}</button>`}
    <button class="rb" data-info="${t.id}" data-tip="Plus d'infos" aria-label="Plus d'infos">${I.down}</button>
  </div><div class="meta">${meta.map(m => `<span>${m}</span>`).join('')}</div><div class="tags">${tags.map(x => `<span>${x}</span>`).join(dot)}</div></div>`;
}
function showHover(el) {
  const x = el.dataset.cat ? catItems.get(el.dataset.cat) : null, t = x ? null : titleOf(el.dataset.id);
  if ((!t && !x) || !el.isConnected) return;
  const r = el.getBoundingClientRect(), pad = Math.max(16, Math.min(60, innerWidth * 0.0334));
  const W = Math.min(Math.round(r.width * 1.5), innerWidth - 2 * pad);
  let left = r.left + r.width / 2 - W / 2, origin = 'center';
  if (left < pad) { left = Math.max(pad, r.left); origin = 'left'; } else if (left + W > innerWidth - pad) { left = Math.min(innerWidth - pad - W, r.right - W); origin = 'right'; }
  hc.innerHTML = x ? catHoverHTML(x) : hoverHTML(t); hc.style.width = W + 'px'; hc.style.left = left + scrollX + 'px';
  hc.style.animation = 'none'; hc.hidden = false; hoverId = x ? 'cat:' + x.key : t.id;
  hc.style.top = r.top + scrollY + r.height / 2 - hc.offsetHeight / 2 + 'px';
  hc.style.transformOrigin = origin + ' center';
  void hc.offsetWidth; hc.style.animation = '';
}
if (canHover) {
  app.addEventListener('mouseover', e => {
    const c = e.target.closest('.card');
    if (!c || (c.dataset.id || 'cat:' + c.dataset.cat) === hoverId) return;
    clearTimeout(hoverTimer); hoverTimer = setTimeout(() => showHover(c), 480);
  });
  app.addEventListener('mouseout', e => { if (e.target.closest('.card') && !e.relatedTarget?.closest?.('.card, #hovercard')) clearTimeout(hoverTimer); });
  hc.addEventListener('mouseleave', hideHover);
  addEventListener('resize', hideHover);
}

// ───────── fiche titre ─────────
let season = null;
function detailHTML(t) {
  const f = nextFile(t), resume = started(f);
  const seasons = [...new Set(t.files.map(x => x.season ?? 1))];
  if (t.kind === 'series' && !seasons.includes(season)) season = f?.season ?? seasons[0];
  const eps = t.kind === 'series' ? t.files.filter(x => (x.season ?? 1) === season) : [];
  const meta = [t.rating ? `<span class="match">Note ${t.rating} %</span>` : '', t.year || '', t.kind === 'series' ? `${t.files.length} épisodes` : f?.d ? fmtDur(f.d) : '', t.quality ? `<span class="badge">${esc(t.quality)}</span>` : ''].filter(Boolean);
  const epsHTML = eps.length ? `<div class="ep-head"><h3>Épisodes</h3>${seasons.length > 1 ? `<select data-season aria-label="Saison">${seasons.map(s => `<option value="${s}"${s === season ? ' selected' : ''}>Saison ${s}</option>`).join('')}</select>` : `<span>${t.files.length} épisodes</span>`}</div>
    ${eps.map((e, i) => `<div class="ep${f && e.idx === f.idx ? ' current' : ''}" data-play="${t.id}" data-idx="${e.idx}" role="button" tabindex="0"><div class="ep-n">${e.episode ?? i + 1}</div><div class="ep-img"><img src="${thumb(t, e)}" alt="" loading="lazy"><div class="go"><span>${I.play}</span></div>${e.t > 10 ? `<div class="bar"><i style="width:${Math.min(100, Math.round((e.t / (e.d || e.t * 2)) * 100))}%"></i></div>` : ''}</div>
      <div class="ep-txt"><div class="ep-top"><b>${esc(e.label || 'Épisode ' + (e.episode ?? i + 1))}</b><span>${e.d ? fmtDur(e.d) : fmtSize(e.length)}</span></div><p>${e.progress >= 1 ? 'Téléchargé' : e.progress > 0 ? `Téléchargé à ${pct(e.progress)} %` : 'Pas encore téléchargé'} · ${esc(e.name)}</p></div></div>`).join('')}` : '';
  return `<div class="dm" role="dialog" aria-modal="true" aria-label="${esc(t.name)}">
    <button class="dm-close" data-close aria-label="Fermer">${I.close}</button>
    <div class="dm-hero"><img src="${esc(cover(t, f))}" alt=""><div class="dm-hero-in"><div class="treatment">${esc(t.name)}</div>
      ${resume ? `<div class="dm-prog"><span><i style="width:${Math.round((f.t / (f.d || f.t * 2)) * 100)}%"></i></span>${f.d ? `${Math.round(f.t / 60)} sur ${Math.round(f.d / 60)} min` : ''}</div>` : ''}
      <div class="dm-actions"><button class="btn-play" data-play="${t.id}" ${f ? '' : 'disabled'}>${I.play}${resume ? 'Reprendre' : 'Lecture'}</button>
        <button class="rb" data-mylist="${t.id}" data-tip="${t.myList ? 'Retirer de Ma liste' : 'Ajouter à Ma liste'}" aria-label="Ma liste">${t.myList ? I.check : I.add}</button>
        ${t.done || t.mine === false ? '' : `<button class="rb" data-toggle="${t.id}" data-tip="${t.paused ? 'Reprendre le téléchargement' : 'Mettre le téléchargement en pause'}" aria-label="Pause ou reprise du téléchargement">${t.paused ? I.download : I.pause}</button>`}
        ${t.mine === false ? '' : `<button class="rb" data-del="${t.id}" data-tip="Supprimer" aria-label="Supprimer">${I.trash}</button>`}</div></div></div>
    <div class="dm-body"><div class="dm-cols"><div><div class="meta">${meta.map(m => `<span>${m}</span>`).join('')}</div><p>${esc(t.overview || (t.ready ? 'Aucun résumé pour ce titre. Ajoute une clé TMDB dans les paramètres pour récupérer les affiches et les résumés.' : (WEB ? 'Le torrent cherche une source joignable depuis un navigateur. S\'il n\'en existe aucune, il ne démarrera pas sur ce site.' : 'Le torrent cherche ses sources. Dès qu\'il en trouve une, la lecture devient possible.')))}</p></div>
      <div class="facts"><div><span>Type : </span>${kindLabel(t)}</div>${t.genres?.length ? `<div><span>Genres : </span>${t.genres.map(esc).join(', ')}</div>` : ''}<div><span>État : </span><span data-live="${t.id}">${esc(status(t))}</span></div><div><span>Taille : </span>${t.size ? fmtSize(t.size) : 'inconnue'}</div></div></div>
      ${epsHTML}
      <h3>À propos de ${esc(t.name)}</h3><div class="about"><div><span>Nom du torrent : </span>${esc(t.rawName || 'inconnu')}</div>
      ${t.files.length === 1 ? `<div><span>Fichier : </span>${esc(t.files[0].name)}</div>` : ''}
      ${f ? `<div><a href="${esc(media.fileURL(t.id, f.idx))}" download="${esc(f.name.split('/').pop())}">Enregistrer ${t.kind === 'series' ? "l'épisode en cours" : 'le fichier'} sur cet appareil</a></div>` : ''}</div>
    </div></div>`;
}
function renderDetail() {
  const t = titleOf(detail);
  if (!t) return closeDetail();
  let ov = $('.overlay[data-detail]', modalRoot);
  if (!ov) { modalRoot.innerHTML = '<div class="overlay" data-detail></div>'; ov = modalRoot.firstChild; document.body.classList.add('locked'); }
  const top = ov.scrollTop, fresh = !ov.firstChild;
  ov.innerHTML = detailHTML(t); ov.scrollTop = top;
  if (!fresh) ov.firstChild.style.animation = 'none';
}
function openDetail(id) { hideHover(); detail = id; cat = null; season = null; closeDialog(true); renderDetail(); }
function closeDetail() { detail = null; cat = null; modalRoot.innerHTML = ''; document.body.classList.remove('locked'); }

// ───────── boîtes de dialogue ─────────
function dialog(html) { hideHover(); detail = null; cat = null; modalRoot.innerHTML = `<div class="overlay" data-dialog><div class="dialog" role="dialog" aria-modal="true">${html}</div></div>`; document.body.classList.add('locked'); $('input, button.red', modalRoot)?.focus(); }
function closeDialog(keepDetail) { if ($('.overlay[data-dialog]', modalRoot)) { modalRoot.innerHTML = ''; if (!keepDetail) document.body.classList.remove('locked'); } }
function openAdd() {
  dialog(`<button class="dm-close" data-close aria-label="Fermer">${I.close}</button><h2>Ajouter un torrent</h2><p>${WEB ? 'La lecture démarre dès les premières minutes reçues. Tout se passe dans cet onglet : garde-le ouvert.' : 'La lecture démarre dès les premières minutes reçues. Le fichier complet reste sur ' + place() + '.'}</p>
    <form data-form="magnet"><label for="mg">${canFind() ? 'Nom d\'un film ou d\'une série, ou lien magnet' : 'Lien magnet'}</label><input class="field" id="mg" name="magnet" placeholder="${canFind() ? 'Elysium 2013, ou magnet:?xt=urn:btih:…' : 'magnet:?xt=urn:btih:…'}" autocomplete="off">
    <button type="button" class="drop" data-act="pick">Ou choisis un fichier .torrent (tu peux aussi le déposer n'importe où sur la page)</button>
    <div class="err" role="alert"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn red">${canFind() ? 'Chercher ou ajouter' : 'Ajouter'}</button></div></form>`);
}
function openSettings() {
  dialog(`<button class="dm-close" data-close aria-label="Fermer">${I.close}</button><h2>Paramètres</h2><p>Affiches, résumés et genres viennent de TMDB (gratuit). Sans clé, VALFLIX utilise une image tirée de la vidéo.</p>
    <form data-form="settings"><label for="tk">Clé d'API TMDB (facultatif)</label><input class="field" id="tk" name="tmdbKey" placeholder="${store.lib.tmdb ? 'Clé enregistrée · colle-en une autre pour la remplacer' : 'Colle ta clé ici'}" autocomplete="off">
    <div class="err" role="alert"></div><div class="row-end"><button type="button" class="btn ghost" data-close>Fermer</button><button class="btn red">Enregistrer</button></div>
    <p class="note">${WEB ? 'Version site web : pas de conversion vidéo. Les .mp4 et .webm se lisent ; les autres formats dépendent du navigateur.<br>Bibliothèque et fichiers sont gardés dans ce navigateur, sur cet appareil seulement.' : `Conversion vidéo (ffmpeg) : ${store.lib.ffmpeg ? 'active, tous les formats sont lisibles.' : 'absente. Seuls les fichiers .mp4 et .webm se lisent. Installe ffmpeg puis relance VALFLIX.'}<br>Les fichiers téléchargés sont dans le dossier « data/downloads » de VALFLIX.`}</p></form>`);
}
function confirmDelete(id) {
  const t = titleOf(id); if (!t) return;
  dialog(`<h2>Supprimer « ${esc(t.name)} » ?</h2><p>Le titre quitte ta bibliothèque et ses fichiers sont effacés de ${WEB ? 'ce navigateur' : place()}. Ta progression de lecture est perdue aussi.</p><div class="row-end"><button class="btn ghost" data-close>Annuler</button><button class="btn red" data-del-ok="${id}">Supprimer</button></div>`);
}
async function addTorrent(src, errEl) {
  try {
    const { id } = src instanceof Blob ? await call('POST', '/api/torrents', src, 'application/x-bittorrent') : await call('POST', '/api/torrents', { magnet: src });
    closeDialog(); toast('Torrent ajouté. La lecture sera possible dès qu\'il aura trouvé ses sources.');
    if (route().name !== 'home') location.hash = '#/';
    await refresh(true); scrollTo({ top: 0 });
    return id;
  } catch (e) { if (errEl) errEl.textContent = e.message; else toast(e.message); }
}
const picker = Object.assign(document.createElement('input'), { type: 'file', className: 'file-hidden', accept: '.torrent,application/x-bittorrent', tabIndex: -1 });
picker.setAttribute('aria-hidden', 'true'); document.body.append(picker);
picker.addEventListener('change', () => { if (picker.files[0]) addTorrent(picker.files[0], $('.dialog .err')); picker.value = ''; });

// ───────── actions ─────────
function play(id, idx) {
  const t = titleOf(id); if (!t) return;
  const f = idx != null ? t.files.find(x => x.idx === +idx) : nextFile(t);
  if (!f) return toast('Ce torrent n\'a pas encore trouvé ses sources. Réessaie dans un instant.');
  location.hash = `#/watch/${id}/${f.idx}`;
}
document.addEventListener('click', async e => {
  if (isPlayerOpen()) return;
  const el = e.target.closest('[data-play],[data-info],[data-mylist],[data-toggle],[data-del],[data-del-ok],[data-close],[data-act],[data-web],[data-cat],.card,.arrow,.overlay');
  if (!$('.profile').contains(e.target)) { $('.profile').classList.remove('open'); $('.profile .menu').hidden = true; }
  if (!el) return;
  const d = el.dataset;
  if (el.matches('.overlay')) { if (e.target === el) { closeDetail(); closeDialog(); } return; }
  if (d.cat) { e.preventDefault(); return openCat(d.cat); }
  if (el.matches('.card')) { e.preventDefault(); return openDetail(d.id); }
  if (el.matches('.arrow')) { const tr = $('.track', el.parentElement); return tr.scrollBy({ left: (el.classList.contains('l') ? -1 : 1) * (tr.clientWidth - 2 * parseFloat(getComputedStyle(tr).paddingLeft) + 8), behavior: 'smooth' }); }
  if ('close' in d) { closeDetail(); return closeDialog(); }
  if (d.play) return play(d.play, d.idx);
  if (d.web) {
    const r = [...(cat?.results || []), ...web.results].find(x => x.hash === d.web); if (!r) return;
    el.disabled = true; el.textContent = 'Ajout…';
    if (await addTorrent(r.magnet)) { r.have = true; closeDetail(); sInput.value = ''; $('#search').classList.remove('open'); } else { paintWeb(); renderCat(); }
    return;
  }
  if (d.info) return openDetail(d.info);
  if (d.del) return confirmDelete(d.del);
  if (d.delOk) { try { await call('DELETE', '/api/torrents/' + d.delOk); toast('Titre supprimé.'); } catch (err) { toast(err.message); } closeDialog(); return refresh(true); }
  if (d.mylist) { try { await call('POST', `/api/torrents/${d.mylist}/mylist`); } catch (err) { toast(err.message); } await refresh(true); if (hoverId === d.mylist) hc.innerHTML = hoverHTML(titleOf(d.mylist)); return; }
  if (d.toggle) { const t = titleOf(d.toggle); try { await call('POST', `/api/torrents/${d.toggle}/${t?.paused ? 'resume' : 'pause'}`); } catch (err) { toast(err.message); } return refresh(true); }
  if (d.act === 'raw') return runRaw();
  if (d.act === 'add') return openAdd();
  if (d.act === 'settings') return openSettings();
  if (d.act === 'downloads') { location.hash = '#/telechargements'; return; }
  if (d.act === 'pick') return picker.click();
  if (d.act === 'sintel') return addTorrent(SINTEL);
});
document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form]'); if (!form) return;
  e.preventDefault();
  const err = $('.err', form), btn = $('button:not([type=button])', form);
  if (form.dataset.form === 'magnet') {
    const v = form.magnet.value.trim();
    if (!v) { const m = canFind() ? 'Écris le nom d\'un film ou colle un lien magnet.' : 'Colle d\'abord un lien magnet.'; if (err) err.textContent = m; else toast(m); return form.magnet.focus(); }
    if (canFind() && !isLink(v)) return goSearch(v);
    btn.disabled = true; await addTorrent(v, err); btn.disabled = false;
  } else if (form.dataset.form === 'settings') {
    try { await call('POST', '/api/config', { tmdbKey: form.tmdbKey.value }); closeDialog(); toast('Paramètres enregistrés.'); refresh(true); } catch (x) { err.textContent = x.message; }
  }
});
document.addEventListener('change', e => { if (e.target.matches('[data-season]')) { season = +e.target.value; renderDetail(); } if (e.target.matches('[data-cat-season]') && cat) { cat.season = e.target.value; renderCat(); } });
document.addEventListener('keydown', e => {
  if (isPlayerOpen()) return;
  if (e.key === 'Escape') { if ($('.overlay[data-dialog]', modalRoot)) closeDialog(); else if (detail || cat) closeDetail(); else if ($('#search').classList.contains('open')) closeSearch(); }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.ep')) { e.preventDefault(); e.target.click(); }
});
// Coller un lien magnet n'importe où sur la page l'ajoute directement.
document.addEventListener('paste', e => {
  if (e.target.matches('input, textarea') || isPlayerOpen()) return;
  const txt = (e.clipboardData?.getData('text') || '').trim();
  if (/^magnet:\?/i.test(txt)) addTorrent(txt);
});
// Glisser-déposer : .torrent partout, sous-titres dans le lecteur.
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; $('#dropzone div').textContent = isPlayerOpen() ? 'Dépose tes sous-titres (.srt, .vtt, .ass)' : 'Dépose ton fichier .torrent ici'; $('#dropzone').hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#dropzone').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $('#dropzone').hidden = true;
  const file = e.dataTransfer.files[0]; if (!file) return;
  if (isPlayerOpen()) return playerDrop(file);
  if (/\.torrent$/i.test(file.name)) addTorrent(file); else toast('Dépose un fichier .torrent. Pour des sous-titres, lance d\'abord la lecture.');
});

// ───────── barre du haut ─────────
$('#search-btn').innerHTML = I.search; $('#add-btn').innerHTML = I.add;
addEventListener('scroll', () => $('#top').classList.toggle('scrolled', scrollY > 10), { passive: true });
$('#add-btn').addEventListener('click', openAdd);
const sInput = $('#search-input');
function closeSearch() { $('#search').classList.remove('open'); sInput.value = ''; if (route().name === 'search') location.hash = lastView.startsWith('#/search') ? '#/' : lastView; }
$('#search-btn').addEventListener('click', () => { const s = $('#search'); if (s.classList.contains('open') && !sInput.value) return closeSearch(); s.classList.add('open'); sInput.focus(); });
sInput.addEventListener('input', () => { const q = sInput.value.trim(); if (q) history.replaceState(null, '', '#/search/' + encodeURIComponent(q)); else history.replaceState(null, '', lastView.startsWith('#/search') ? '#/' : lastView); onRoute(); });
sInput.addEventListener('blur', () => { if (!sInput.value) $('#search').classList.remove('open'); });
$('#search').addEventListener('submit', e => { e.preventDefault(); webSearch(sInput.value, true); });
$('.profile-btn').addEventListener('click', () => { const p = $('.profile'); const open = p.classList.toggle('open'); $('.menu', p).hidden = !open; });

// ───────── navigation ─────────
function onRoute() {
  const r = route();
  if (r.name === 'watch' && r.a) {
    closeDetail(); closeDialog(); hideHover();
    return openPlayer(r.a, +r.b || 0, {
      onClose: () => { location.hash = lastView; },
      onNav: idx => { location.replace(`#/watch/${r.a}/${idx}`); },
    });
  }
  if (isPlayerOpen()) { closePlayer(); refresh(true); }
  if (r.name !== 'search') lastView = location.hash || '#/';
  render(); scrollTo(0, 0);
}
addEventListener('hashchange', onRoute);
setInterval(() => { if (!document.hidden) refresh(); }, 2500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
await refresh(true);
if (canFind()) { sInput.placeholder = 'Chercher un film, une série'; sInput.setAttribute('aria-label', 'Chercher dans ta bibliothèque et sur internet'); }
onRoute();
initProfiles({ refresh, dialog, closeDialog });
