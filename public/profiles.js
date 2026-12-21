// Profils : écran « Qui est-ce ? », gestion des profils, menu en haut à droite.
// Chaque profil a son lien privé, sa progression de lecture et sa liste. Seul l'administrateur gère les profils.
import { I, $, $$, esc, store, call, toast, WEB } from './ui.js';

const who = $('#who');
const MAX = 12, COLORS = 8;
let app = {};          // { refresh, dialog, closeDialog } fournis par app.js
let mode = null;       // null (fermé) | 'pick' | 'manage'
let menuSig = '';

const me = () => store.lib?.me;
const boss = () => !!store.lib?.boss;
const list = () => store.lib?.profiles || [];
const byId = id => list().find(p => p.id === id) || (me()?.id === id ? me() : null);
const initial = n => (String(n || '').trim().charAt(0) || '?').toUpperCase();
export const avatar = (p, cls = '') => `<span class="avatar a${(p?.avatar || 0) % COLORS}${cls ? ' ' + cls : ''}">${esc(initial(p?.name))}</span>`;

// ───────── menu en haut à droite ─────────
export function syncProfiles() {
  const L = store.lib;
  if (WEB || !L?.me) return;
  const sig = JSON.stringify([L.me, L.boss, L.canAdd, L.profiles]);
  if (sig === menuSig) return;
  menuSig = sig;
  $('.profile-btn .avatar').outerHTML = avatar(L.me);
  $('#add-btn').hidden = !L.canAdd;
  const others = boss() ? list().filter(p => p.id !== L.me.id) : [];
  $('.profile .menu').innerHTML = [
    `<div class="menu-me">${avatar(L.me)}<b>${esc(L.me.name)}</b></div>`,
    ...others.map(p => `<button class="menu-p" data-pf="switch" data-id="${p.id}">${avatar(p)}${esc(p.name)}</button>`),
    boss() ? '<button data-pf="manage">Gérer les profils</button>' : `<button data-pf="edit" data-id="${L.me.id}">Modifier mon profil</button>`,
    '<hr>',
    boss() ? '<button data-act="settings">Paramètres</button>' : '',
    L.canAdd ? '<button data-act="add">Ajouter un torrent</button>' : '',
    '<button data-act="downloads">Téléchargements</button>',
  ].join('');
  if (mode) renderWho();
}

// ───────── écran « Qui est-ce ? » ─────────
function renderWho() {
  const manage = mode === 'manage';
  who.innerHTML = `<div class="who-in"><h1>${manage ? 'Gérer les profils' : 'Qui est-ce ?'}</h1>
    <div class="who-list">${list().map(p => `<button class="who-p${manage ? ' edit' : ''}" data-pf="${manage ? 'edit' : 'switch'}" data-id="${p.id}"><span class="who-a">${avatar(p, 'big')}${manage ? `<i>${I.edit}</i>` : ''}</span><span class="who-n">${esc(p.name)}</span></button>`).join('')}
    ${list().length < MAX ? `<button class="who-p add" data-pf="new"><span class="who-a"><span class="avatar big plus">${I.add}</span></span><span class="who-n">Ajouter un profil</span></button>` : ''}</div>
    <button class="who-btn${manage ? ' solid' : ''}" data-pf="${manage ? 'done' : 'manage'}">${manage ? 'Terminé' : 'Gérer les profils'}</button></div>`;
}
export function openWho(m) { mode = m; who.hidden = false; renderWho(); who.scrollTop = 0; }
function closeWho() { mode = null; who.hidden = true; who.innerHTML = ''; sessionStorage.setItem('vf-who', '1'); }
export const isWhoOpen = () => !!mode;

async function switchTo(id) {
  try { await call('POST', '/api/switch', { id }); } catch (e) { return toast(e.message); }
  closeWho();
  if (location.hash && location.hash !== '#/') location.hash = '#/';
  await app.refresh(true);
  scrollTo(0, 0);
}

// ───────── créer / modifier un profil ─────────
function openEdit(id) {
  const isNew = !id;
  const used = new Set(list().map(p => p.avatar));
  const p = isNew ? { name: '', avatar: [...Array(COLORS).keys()].find(i => !used.has(i)) ?? list().length % COLORS, canAdd: true } : byId(id);
  if (!p) return;
  const link = !isNew && boss() ? `<div class="pf-link"><b>Lien d'invitation</b>
      <p>${p.admin ? 'Ton lien personnel, pour tes autres appareils. Ne le donne à personne : il ouvre le profil administrateur.' : `Envoie ce lien à ${esc(p.name)} : il ouvre directement son profil, avec sa progression et sa liste à lui.`}</p>
      <div class="pf-row"><button type="button" class="btn ghost" data-pf="copy" data-id="${id}">Copier le lien</button>${p.admin ? '' : `<button type="button" class="btn ghost" data-pf="renew" data-id="${id}">Changer le lien</button>`}</div>
      <input class="field link-out" readonly hidden aria-label="Lien d'invitation"></div>` : '';
  app.dialog(`<button class="dm-close" data-close aria-label="Fermer">${I.close}</button><h2>${isNew ? 'Ajouter un profil' : 'Modifier le profil'}</h2>
    <form data-form="profile" data-id="${id || ''}">
      <div class="pf-head">${avatar(p, 'big')}<div class="pf-fields">
        <label for="pf-name">Nom</label><input class="field" id="pf-name" name="pname" maxlength="20" value="${esc(p.name)}" placeholder="Prénom" autocomplete="off">
        <label>Couleur</label><div class="swatches">${[...Array(COLORS).keys()].map(i => `<button type="button" class="avatar a${i}${i === p.avatar ? ' sel' : ''}" data-pf="color" data-i="${i}" aria-label="Couleur ${i + 1}"></button>`).join('')}</div>
      </div></div>
      <input type="hidden" name="pavatar" value="${p.avatar}">
      ${boss() && !p.admin ? `<label class="check"><input type="checkbox" name="canAdd" ${p.canAdd ? 'checked' : ''}><span>Peut ajouter des titres à la bibliothèque</span></label>` : ''}
      ${link}
      <div class="err" role="alert"></div>
      <div class="row-end">${!isNew && boss() && !p.admin ? `<button type="button" class="btn ghost danger" data-pf="delete" data-id="${id}">Supprimer le profil</button>` : ''}<span class="grow"></span><button type="button" class="btn ghost" data-close>Annuler</button><button class="btn red">${isNew ? 'Créer' : 'Enregistrer'}</button></div>
    </form>`);
  if (isNew) $('#pf-name')?.focus();
}

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form=profile]'); if (!form) return;
  e.preventDefault();
  const id = form.dataset.id, err = $('.err', form);
  const data = { name: form.elements.pname.value, avatar: +form.elements.pavatar.value };
  if (form.elements.canAdd) data.canAdd = form.elements.canAdd.checked;
  try {
    const p = await call('POST', id ? '/api/profiles/' + id : '/api/profiles', data);
    await app.refresh(true);
    if (id) { app.closeDialog(); toast('Profil enregistré.'); } else { openEdit(p.id); toast(`Profil « ${p.name} » créé. Copie son lien pour le partager.`); }
  } catch (x) { err.textContent = x.message; }
});

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-pf]'); if (!b) return;
  const { pf, id } = b.dataset;
  $('.profile').classList.remove('open'); $('.profile .menu').hidden = true;
  if (pf === 'switch') return switchTo(id);
  if (pf === 'manage') return openWho('manage');
  if (pf === 'done') return list().length > 1 ? openWho('pick') : closeWho();
  if (pf === 'new') return openEdit(null);
  if (pf === 'edit') return openEdit(id);
  const form = b.closest('form'), err = form && $('.err', form);
  if (pf === 'color') {
    form.elements.pavatar.value = b.dataset.i;
    $$('.swatches .avatar', form).forEach(x => x.classList.toggle('sel', x === b));
    $('.pf-head > .avatar', form).className = `avatar a${b.dataset.i} big`;
    return;
  }
  if (pf === 'copy') {
    try {
      const { link, local } = await call('GET', `/api/profiles/${id}/link`);
      if (local) { err.textContent = 'Tu es sur l\'ordinateur lui-même : ce lien ne marcherait que d\'ici. Ouvre VALFLIX par son adresse en ligne pour obtenir un lien à partager.'; return; }
      const out = $('.link-out', form);
      try { await navigator.clipboard.writeText(link); toast('Lien copié.'); } catch { out.value = link; out.hidden = false; out.focus(); out.select(); toast('Copie le lien affiché.'); }
    } catch (x) { err.textContent = x.message; }
    return;
  }
  // Les deux actions sans retour demandent un second clic.
  if (!b.dataset.sure) {
    b.dataset.sure = '1'; b.classList.add('danger');
    b.textContent = pf === 'renew' ? 'Confirmer : l\'ancien lien ne marchera plus' : 'Confirmer la suppression';
    return;
  }
  try {
    if (pf === 'renew') { await call('POST', `/api/profiles/${id}/renew`); delete b.dataset.sure; b.classList.remove('danger'); b.textContent = 'Changer le lien'; toast('Nouveau lien créé. L\'ancien ne marche plus : copie le nouveau.'); }
    if (pf === 'delete') { await call('DELETE', '/api/profiles/' + id); app.closeDialog(); await app.refresh(true); toast('Profil supprimé. Son lien ne marche plus.'); }
  } catch (x) { err.textContent = x.message; }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && mode && !$('#modal-root').firstChild) { if (mode === 'manage' && list().length > 1) openWho('pick'); else closeWho(); } });

// Au démarrage : comme sur Netflix, l'appareil de l'administrateur demande qui regarde (une fois par session).
export function initProfiles(hooks) {
  app = hooks;
  syncProfiles();
  if (!WEB && boss() && list().length > 1 && !sessionStorage.getItem('vf-who')) openWho('pick');
}
