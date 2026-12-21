# VALFLIX

Bibliothèque de films et séries personnelle : on colle un lien magnet (ou on dépose un fichier .torrent), la lecture démarre pendant que le fichier se télécharge sur l'ordinateur.

## Deux versions

- **Site web** : https://vavafisud.github.io/valflix/ — rien à installer, tout tourne dans l'onglet du navigateur. Un navigateur ne peut joindre que les sources WebTorrent (WebRTC) et les sources web : un torrent classique qui n'en a aucune ne démarre pas. Pas de conversion vidéo : les .mp4 et .webm se lisent, les autres formats dépendent du navigateur. Bibliothèque et fichiers restent dans le navigateur de l'appareil.
- **Serveur** : la même chose que la version ordinateur, installée sur une machine toujours allumée (un VPS). Lit tous les torrents, depuis n'importe quel appareil, par un lien privé. Voir « Installer sur un serveur » plus bas.
- **Ordinateur** (ci-dessous) : un petit serveur sur la machine. Il lit tous les torrents et tous les formats (.mkv, pistes audio, sous-titres intégrés).

Le site est le dossier `public/`, mis en ligne par GitHub Pages à chaque modification.

## Lancer la version ordinateur

- **Mac** : double-clic sur `Lancer VALFLIX.command`
- **Windows** : double-clic sur `Lancer VALFLIX.bat`
- ou dans un terminal : `npm install` (une fois), puis `npm start`

L'appli s'ouvre sur http://localhost:8765. Elle tourne tant que la fenêtre du terminal reste ouverte.

Il faut Node.js (https://nodejs.org) et, pour lire les fichiers .mkv ou .avi, changer de piste audio et afficher les sous-titres intégrés, ffmpeg (`brew install ffmpeg` sur Mac, `winget install Gyan.FFmpeg` sur Windows). Sans ffmpeg, seuls les .mp4 et .webm se lisent.

## Regarder depuis un autre appareil

- **N'importe où (téléphone en 4G, autre ordinateur)** : double-clic sur `Acces a distance.command` (ou `.bat`). Le script ouvre un tunnel Cloudflare gratuit et affiche un lien privé. Il demande `cloudflared` (`brew install cloudflared` sur Mac, `winget install --id Cloudflare.cloudflared` sur Windows). Le lien change à chaque lancement.
- **Même Wi-Fi** : lancer avec `HOST=0.0.0.0 npm start` ; le lien privé s'affiche dans le terminal.

Sur l'ordinateur lui-même, aucun compte ni mot de passe. Depuis l'extérieur, seul le lien privé (il contient une clé) ouvre l'appli ; la clé reste ensuite dans le navigateur.

## Où sont les fichiers

- Vidéos téléchargées : `data/downloads`
- Sous-titres importés : `data/subs`
- Bibliothèque, progression, réglages : `data/library.json`

Supprimer un titre dans l'appli efface aussi ses fichiers.

## Sous-titres

Dans le lecteur, bouton sous-titres : pistes du torrent, pistes intégrées au fichier, ou import d'un fichier .srt, .vtt ou .ass (on peut aussi le glisser sur la vidéo). Le décalage se règle par pas d'une demi-seconde.

## Affiches et résumés

Facultatif : une clé gratuite de themoviedb.org, à coller dans le menu du profil → Paramètres, ajoute affiches, résumés et genres. Sans clé, l'appli prend une image de la vidéo.

## Raccourcis du lecteur

Espace ou K : pause · ← → : 10 secondes · ↑ ↓ : volume · M : muet · F : plein écran · C : sous-titres · Échap : retour

## Installer sur un serveur

Sur une machine Linux avec ffmpeg : Node 22 ou plus récent, `npm ci --omit=dev`, puis `node server.js` derrière un serveur web en HTTPS (Caddy : `reverse_proxy 127.0.0.1:PORT`). Tout appareil qui ne vient pas de la machine elle-même doit ouvrir une première fois le lien privé `https://ton-adresse/?k=CLÉ` ; la clé est dans `library.json` (champ `config.key`) du dossier de données.

Réglages (variables d'environnement, toutes facultatives) :

| Variable | Rôle |
|---|---|
| `PORT`, `HOST` | port et adresse d'écoute (8765, 127.0.0.1) |
| `VALFLIX_DATA` | dossier des films, sous-titres et de la bibliothèque |
| `VALFLIX_PLACE` | mot affiché à la place de « cet ordinateur », par exemple `ton serveur` |
| `VALFLIX_MIN_FREE_GB` | place à garder libre sur le disque (3 Go) : au-delà, les nouveaux torrents sont refusés |
| `VALFLIX_UPLOAD_KBPS` | plafond d'envoi vers les autres, en ko/s (sans plafond par défaut) |
