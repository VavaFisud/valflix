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

## Profils

Comme sur Netflix : un profil par personne, chacun avec sa progression de lecture et sa liste. La bibliothèque et les sous-titres importés sont communs.

- Menu en haut à droite → **Gérer les profils** → **Ajouter un profil** (un nom, une couleur).
- Chaque profil a son **lien d'invitation** : bouton « Copier le lien » dans la fiche du profil. La personne qui l'ouvre arrive directement sur son profil et ne peut pas en changer. À faire depuis l'adresse en ligne de VALFLIX, pas depuis l'ordinateur lui-même.
- Le premier profil est l'administrateur. Lui seul gère les profils et les paramètres, peut supprimer n'importe quel titre, et peut passer d'un profil à l'autre (écran « Qui est-ce ? » à l'ouverture).
- Un invité peut ajouter des titres (case à décocher dans sa fiche pour l'interdire) et ne peut supprimer ou mettre en pause que ceux qu'il a ajoutés.
- « Changer le lien » coupe l'ancien lien d'un profil ; « Supprimer le profil » coupe son accès et efface sa progression.

La version site web (sans serveur) n'a pas de profils : tout y reste dans le navigateur de chacun.

## Où sont les fichiers

- Vidéos téléchargées : `data/downloads`
- Sous-titres importés : `data/subs`
- Bibliothèque, progression, réglages : `data/library.json`

Supprimer un titre dans l'appli efface aussi ses fichiers.

## Chercher un film ou une série

Version serveur seulement. Écris un titre dans la loupe en haut, dans la fenêtre « Ajouter un torrent » ou sur l'accueil vide : VALFLIX montre ce qu'il y a déjà dans ta bibliothèque, puis les films et séries du catalogue sous forme de cartes avec leur image. Un clic sur une carte ouvre sa fiche : image, résumé, note, et les versions disponibles (torrents de l'index public The Pirate Bay ; Torrents-CSV prend le relais s'il ne répond pas), les plus partagées d'abord. Pour un film, le bouton « Ajouter » de la fiche prend la version conseillée (beaucoup de sources, 1080p de préférence) ; pour une série, on choisit la saison. Un torrent trop gros pour la place libre est grisé. « Voir tous les torrents » donne la liste brute quand le catalogue ne connaît pas le titre. Seuls les profils autorisés à ajouter des titres voient cette recherche.

L'accueil et les pages Films et Séries montrent aussi des rangées du catalogue sous ta bibliothèque : tendances de la semaine, populaires, mieux notés, puis par genre. Au survol d'une carte, une vignette donne la note et le début du résumé ; un clic ouvre la fiche.

Avec une clé TMDB (Paramètres), titres et résumés sont en français ; sans clé, ils viennent du catalogue public Cinemeta, en anglais. Dans les deux cas, chaque titre de la bibliothèque reçoit son image tout seul.

Tu es responsable de ce que tu télécharges : ne prends que des œuvres libres de droits ou que tu as le droit de copier.

## Sous-titres

Version serveur : dès qu'un titre est ajouté, VALFLIX cherche tout seul ses sous-titres français et anglais et les met dans les pistes du lecteur (marqués « internet »). Il prend d'abord ceux qui correspondent le mieux à la copie, puis, une fois le fichier entièrement reçu, vérifie sur le son lesquels tombent sur les dialogues et les recale. Une langue déjà fournie avec le torrent n'est pas cherchée en double. Si tu as déjà choisi une langue de sous-titres, elle est remise d'elle-même sur les titres suivants.

Dans le lecteur, bouton sous-titres : pistes du torrent, pistes intégrées au fichier, ou import d'un fichier .srt, .vtt ou .ass (on peut aussi le glisser sur la vidéo).

Version serveur : dans le lecteur, panneau des sous-titres, choisis une langue puis « Chercher sur internet ». VALFLIX récupère sur OpenSubtitles les sous-titres les plus proches de ta copie du film, garde ceux qui tombent le mieux sur les dialogues et les enregistre déjà calés. « Chercher une autre version » essaie les suivants. Si le film n'est pas encore assez téléchargé pour être écouté, les sous-titres sont ajoutés sans vérification : « Caler automatiquement » les corrige ensuite.

## Synchronisation du son et des sous-titres

Le serveur aligne le son sur l'image à chaque lancement, reprise ou avance rapide. Si un fichier reste décalé, le panneau des sous-titres du lecteur a un bloc « Synchronisation » :

- **Son** : − et + par pas de 50 ms (+ quand le son arrive avant l'image). Le flux repart au même endroit avec le son décalé.
- **Sous-titres** : − et + par pas de 0,1 s (Maj + clic : 1 s), ou « Caler automatiquement » : le serveur écoute les dialogues des 45 premières minutes et place les sous-titres dessus, y compris quand ils viennent d'une version à 25 images par seconde. S'il n'est pas assez sûr du résultat, il ne touche à rien et le dit.

Les réglages sont gardés par film, dans le navigateur de l'appareil. Le réglage du son et le calage automatique demandent la version serveur (ffmpeg).

## Affiches et résumés

Facultatif : une clé gratuite de themoviedb.org, à coller dans le menu du profil → Paramètres, ajoute affiches, résumés et genres. Sans clé, l'appli prend une image de la vidéo.

## Raccourcis du lecteur

Espace ou K : pause · ← → : 10 secondes · ↑ ↓ : volume · M : muet · F : plein écran · C : sous-titres · G H : sous-titres plus tôt, plus tard · B N : son plus tôt, plus tard · Échap : retour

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
