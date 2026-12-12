# 🗺️ Plan de développement — IA vidéo

> Ce qui existe, ce qui manque, et dans quel ordre le faire.
> Mesures faites le 12/12/2026 sur le serveur de production.

---

## Mesures de départ

| Élément | Valeur mesurée |
| --- | --- |
| Archive des caméras | 352 × 288, 6 images/s, 162 kb/s |
| Volume de l'archive | 21 Go pour 14 jours, 16 caméras |
| Flux principal (direct) | 1920 × 1080, 25 images/s, environ 4,3 Mb/s |
| Coût du flux principal | environ 37 Go par caméra et par jour, soit 590 Go pour 16 caméras |
| Disque libre | 363 Go |
| Détection de personnes | modèle YOLOX-s local, analyse manuelle, environ 12 s par minute |
| Lecture des plaques | absente |

## Décision de conception

- On n'enregistre pas le flux principal en continu : 590 Go par jour ne tiennent pas
  sur le disque, et la conservation de 14 jours serait perdue.
- L'image haute définition se prend **à la demande**, ou **autour d'un événement**.
  Un extrait de 15 s en 1080p pèse environ 8 Mo.
- Le zoom sur une personne de l'archive reste limité par la définition de l'archive
  (352 × 288). On le dit dans l'interface, et on l'améliore sans fausse promesse.

## Étape 1 — Qualité du zoom (en cours)

**But** : un zoom net, sans réduction intermédiaire.

- Le recadrage se faisait dans le carré de 640 px du modèle, après réduction de
  l'image : un détail de 352 px était agrandi deux fois.
- Le recadrage se fait maintenant dans l'image d'origine, puis un seul agrandissement
  (lanczos) de 1 à 6 fois.
- `zoomCropBox` (`apps/api/videoDetections.js`) défait la réduction et les bandes du
  carré du modèle. `cropImage` sonde la taille réelle du fichier, une fois par fichier.
- Test : `tests/video-zoom.test.js`, 6 cas.

**Reste à faire** : montrer la définition d'origine dans l'interface, pour que
l'utilisateur sache ce qu'il regarde.

## Étape 2 — Image haute définition à la demande (fait)

**But** : une image 1080p nette, sans coût disque.

- `captureLiveFrame` (`apps/api/videoAiService.js`) lit le flux principal publié
  par MediaMTX et rend un JPEG 1920 × 1080. Coupure à 5 s si le flux est muet.
- `proxyRtspUrl` (`apps/api/videoProxyService.js`) construit l'adresse du flux,
  identifiants encodés.
- Route `GET /api/video/cameras/:id/frame` (administrateur), cache de 2 s borné à
  32 caméras, accès tracé dans le journal vidéo.
- Tests : `tests/video-live-frame.test.js` (5 cas).

**Mesure** : image produite en moins d'une seconde sur CAM 1 et Ext portail,
en 1920 × 1080. La route refuse une demande sans jeton.

**Bouton dans le direct (fait)** : le bouton « Image 1080p » de chaque vignette
ouvre une fenêtre. Elle montre l'image, sa définition réelle (« 1920 × 1080 px »),
l'heure de la prise, et un bouton de téléchargement. Le bouton n'est visible que
pour les administrateurs, comme la route.

**Reste à faire** : utiliser cette image comme source des plaques (étape 4).

## Étape 3 — Détection de personnes automatique (fait, désactivée par défaut)

**But** : ne plus lancer l'analyse à la main.

- `watchLiveStream` (`apps/api/videoAiService.js`) : un seul ffmpeg par caméra,
  une image par seconde, le modèle sur chaque image.
- `apps/api/videoLiveWatcher.js` : une boucle par caméra, relancée si le flux
  tombe. Quand une personne apparaît : extrait 1080p de 6 à 8 s (`-c copy`,
  sans réencodage), image fixe 1080p, ligne dans `video_live_events`.
- Anti-rafale : un seul extrait par caméra toutes les 30 s (réglable).
- Conservation des extraits : 7 jours, purge horaire des fichiers et des lignes.
- Routes : `GET /api/video/live-events`, `/:id/still`, `/:id/clip` (administrateur).
- Tests : `tests/video-live-events.test.js` (7 cas).

**Mesures du 12/12/2026**
- Flux analysé : environ 0,85 image par seconde et par caméra.
- Coût : environ 2,4 cœurs pour 4 caméras, 0,7 cœur pour une seule (voir le
  tableau « Charge du processeur » plus bas). 16 caméras demanderaient trop :
  le plafond par défaut est de 4.
- Chemin complet d'un événement essayé à la main : extrait MP4 de 4,0 Mo
  (6 s en 1080p) et image JPEG de 434 Ko, ligne en base écrite.
- Aucune personne détectée pendant les 4 minutes d'essai sur 4 caméras : les
  zones étaient vides. La détection sur une image du direct a rendu 0 personne,
  ce qui correspond à l'image.

**Activation** : `VIDEO_AI_LIVE=1`, puis `VIDEO_AI_LIVE_CAMERAS=1,4,5,6` pour
choisir les caméras. Sans ces variables, la surveillance ne démarre pas.

**Charge du processeur — 4 caméras contre 1 caméra (12/12/2026)**

| Surveillance | Processus Node du backend | Serveur entier (8 cœurs) |
| --- | --- | --- |
| 4 caméras (1, 4, 5, 6) | 237 % d'un cœur, soit 2,4 cœurs | 47 % occupé, 53 % libre |
| 1 caméra (4, Ext portail) | 67 % d'un cœur, soit 0,7 cœur | 22 % occupé, 78 % libre |
| 6 caméras (1, 4, 5, 6, 7, 8), 6 flux réels | 339 % d'un cœur, soit 3,4 cœurs | 60 % occupé, 40 % libre |

- Essai de 90 s par réglage, même heure, mêmes autres usages (flux vidéo,
  Caddy, base).
- Ces chiffres remplacent un premier relevé du 12/12 (« 65 % pour les ffmpeg,
  65 % pour Node »), fait sur un essai court en début de surveillance : il
  sous-estimait le coût réel une fois les 4 caméras stabilisées.
- La colonne « backend » est le processus Node seul : elle ne compte pas les
  processus ffmpeg qu'il lance. La colonne « serveur entier » les compte, avec
  le reste des programmes.
- La réduction divise la charge du backend par 3,5 environ. Le choix retenu est
  **une seule caméra**, la 4 (Ext portail), pour laisser de la marge au serveur.
- Pour élargir : bouton « Caméras surveillées » dans l'écran, 4 caméras par
  défaut (`VIDEO_AI_LIVE_MAX` pour changer le plafond, 1 à 16).
- Premier réglage à 6 caméras, le 12/12/2026 : 235 % d'un cœur, comme à 4.
  L'essai portait en fait sur 4 flux : les caméras 7 et 8 n'avaient pas encore
  leur chemin MediaMTX et échouaient en 400 (voir plus bas).
- Mesure refaite après le correctif, avec 6 flux réels : 339 % d'un cœur, soit
  3,4 cœurs, et 42 % du serveur pour le processus Node. Le serveur garde alors
  environ 40 % de processeur libre.
- Événements réels obtenus avec 4 caméras le 12/12/2026 : deux sur la caméra 4
  (14:25 et 14:39), image et extrait 1080p. Ils restent dans
  `archive/live-clips/` et sont purgés après 7 jours.

**Écran des événements (fait)** : vue « Détections du direct » du module Vidéo.
Une carte par personne (image fixe 1080p, caméra, heure, score), un clic ouvre
l'extrait dans la carte. Filtre par date, compteur, état vide, message d'erreur.

**Réglage des caméras depuis l'interface (fait)** : bouton « Caméras
surveillées » sur le même écran. Le choix est rangé dans la table
`video_ai_settings` (une seule ligne) et appliqué aussitôt : `applyWatchList`
arrête et démarre les boucles, sans redémarrer le backend. Deux routes
d'administrateur : `GET` et `PUT /api/video/live-watch`.

- Plafond : `VIDEO_AI_LIVE_MAX`, 4 par défaut, de 1 à 16. La fenêtre affiche ce
  plafond et grise les caméras en trop.
- `VIDEO_AI_LIVE_CAMERAS` ne sert plus qu'au premier démarrage, quand aucun
  choix n'est encore enregistré. Ensuite le choix en base passe avant.
- `VIDEO_AI_LIVE=1` reste nécessaire : sans elle, la surveillance ne démarre
  pas.
- Tests : `tests/video-live-settings.test.js`, `LiveWatchSettings.test.jsx`.

**Piège du 12/12 : le « 400 Bad Request » sur le direct**

- Les chemins MediaMTX ne sont pas écrits dans `mediamtx.yml` (liste vide). Ils
  naissent à la demande, par l'API, quand l'interface ouvre une caméra. Seules
  les caméras ouvertes avaient donc leur chemin `prod-cam-<id>`.
- Une caméra jamais ouverte rendait un flux en erreur 400 chez ffmpeg. Le
  journal MediaMTX donne la vraie cause : « path 'prod-cam-7' is not
  configured ».
- Correctif : `ensureMainStreamPath` (`apps/api/videoProxyService.js`) crée le
  chemin avant toute lecture. Elle est appelée par `watchCamera` (direct) et par
  la route de l'image 1080p.
- Vérifié le 12/12 sur la caméra 7 : chemin créé, lecture RTSP, images
  analysées, image 1920 × 1080 rendue.

**Chemins créés au démarrage**

- `warmMainStreamPaths` (`apps/api/videoLiveWatcher.js`) crée le chemin
  `prod-cam-<id>` de chaque caméra active au démarrage du serveur.
- Elle est appelée par `startLiveWatcher`, même si la surveillance IA est
  arrêtée. Le direct ne perd donc plus les premières secondes sur une caméra
  jamais ouverte.
- Coût nul : un chemin à la demande n'ouvre aucun flux tant que personne ne lit.
- Vérifié le 12/12 : « chemins prêts pour 16/16 caméra(s) » en 100 ms, caméra 9
  lue aussitôt.

**Reste à faire** : rien pour l'étape 3. La suite est l'étape 4 (plaques).

## Étape 4 — Détection et lecture des plaques

**But** : retrouver un véhicule par sa plaque.

- Deux modèles locaux : un qui trouve la plaque, un qui lit les caractères (OCR).
  Aucune image ne sort du réseau. Licence à vérifier avant installation.
- Source : image 1080p de l'étape 2, plus les extraits de l'étape 3. Une plaque lue
  sur l'archive en 352 × 288 n'est pas fiable.
- Table `video_plates` : caméra, heure, plaque, confiance, image, véhicule lié.
- Déduplication : une même plaque vue 10 fois en 30 s donne une seule ligne.
- Contrôle de forme des plaques françaises (AB-123-CD, et anciennes) pour écarter
  les lectures fausses.

**Plomberie (faite)** : rien ne lit encore une plaque, mais tout est prêt.

- Table `video_plates` : caméra, plaque normalisée (`AB123CD`), confiance, nom
  d'image, véhicule lié, heure de lecture, dernière vue, nombre de vues, source
  (`live`, `clip`, `manual`).
- `recordPlate` (`apps/api/videoPlates.js`) range une lecture. Une même plaque
  vue deux fois en 30 s sur la même caméra donne une seule ligne : `hits`
  augmente. Une autre caméra, ou plus de 30 s, donnent une nouvelle ligne.
- Contrôle de forme avant écriture : `AB-123-CD` (récent) et `1234 AB 75`
  (ancien). Toute autre forme est refusée, donc une lecture fausse ne rentre pas.
- Routes `GET /api/video/plates` (filtres date, caméra, plaque) et
  `POST /api/video/plates`, réservées aux administrateurs.
- Tests : `tests/video-plates.test.js`, 7 cas.

**Modèles installés (faits)** : licences vérifiées avant le téléchargement.

- Détection : `tinylens/license-plate-detector-base`, Apache-2.0 (poids et
  code), D-FINE affiné sur Open Images. `plate_detector_int8.onnx`, 30 Mo,
  entrée 640 × 640 RVB, 300 boîtes candidates.
- Lecture : `fast-plate-ocr` « european_mobile_vit_v2_ocr », MIT.
  `plate_ocr_eu.onnx`, 5 Mo, entrée 140 × 70 en niveaux de gris, 9 caractères.
- `npm run ai:plates` télécharge les trois fichiers (deux poids et le réglage)
  et vérifie leur empreinte. Rien ne sort du serveur.
- `videoPlateModels.js` : tuiles 2 × 2 de l'image (une plaque lointaine est
  trop petite sur l'image entière), seuil 0,4, fusion des doublons, découpe
  bilinéaire, lecture des caractères.
- `videoPlateReader.js` : décode l'image une fois, lit les plaques.
- Route `POST /api/video/cameras/:id/scan-plates` : image 1080p du flux
  principal, lecture, contrôle de forme, puis la même règle de fusion que
  `POST /api/video/plates`. 503 si les poids manquent.
- Tests : `tests/video-plate-models.test.js`, 9 cas.

**Mesure du 12/12** : deux photos de voitures, plaques lues correctement
(`GZ-741-HV`, `FY-881-ZN`), score de lecture environ 0,8, temps 0,7 à 1 s
par image 1920 px sur le serveur.

**Lecture seule sur un événement (faite)** : quand la surveillance du direct
écrit un événement, la lecture des plaques part sur l'image fixe 1080p, en fond.

- `queueEventPlates` (`apps/api/videoLiveWatcher.js`) : une lecture à la fois,
  l'événement n'attend jamais, une erreur ne casse pas le direct.
- Les plaques trouvées passent par `recordPlate` (source `live`), avec le nom
  de l'image de l'événement.
- `VIDEO_AI_PLATES=0` arrête cette lecture. `VIDEO_AI_PLATE_THREADS` borne les
  fils de calcul (2 par défaut, de 1 à 8).

**Coût mesuré le 12/12**, sur une image fixe d'événement en 1920 × 1080,
serveur à 8 cœurs, 8 passages :

| Fils | Temps par image | Processeur |
| --- | --- | --- |
| 1 | 1,56 s | 1,50 s (1 cœur) |
| 2 | 0,97 s | 1,68 s (1,7 cœur) |
| 4 | 0,72 s | 2,21 s (3,1 cœurs) |

- Retenu : 2 fils. Environ 1 s par événement, et 1,7 s de processeur.
- Délai de 30 s entre deux événements d'une caméra : au pire 4 lectures par
  30 s pour 4 caméras, soit 0,2 cœur en moyenne. Le direct consomme déjà
  0,7 cœur par caméra.
- Mémoire : +220 Mo dans le backend une fois les modèles chargés (657 Mo au
  démarrage, 879 Mo après une première lecture, mesuré le 12/12). La mémoire
  reste prise ensuite : le serveur a 16 Go, dont 2 Go libres.

**Décision** : lecture active par défaut, car le coût moyen reste sous le
quart d'un cœur et la lecture ne bloque jamais le direct.

**Écran des plaques lues (fait)** : chaque ligne montre l'image de l'image
fixe, en miniature ; un clic l'agrandit.

- La plaque est comparée aux immatriculations du parc (`vehicles.registration`,
  sans tiret ni espace). Si elle est reconnue, la ligne affiche le nom et la
  photo du véhicule.
- Si elle est inconnue, la fenêtre de détail propose trois actions, gardées
  dans la table `video_plate_marks` :
  1. enregistrer le véhicule dans le parc et l'attribuer à un utilisateur ;
  2. attribuer une fiche libre (« Livreur UPS », « VL 20m3 ») ;
  3. activer une alerte de suivi : la prochaine lecture crée une ligne dans
     `video_plate_alerts`, seulement dans les plages horaires des plaques
     suivies (par défaut 00:00–08:00, 12:00–14:00 et 18:00–00:00, réglables
     par leur bouton « Horaires » ; `video_ai_settings.plate_alert_windows`).
  4. une plaque absente du parc et sans fiche crée aussi une alerte, dans
     ses propres plages horaires (par défaut les mêmes, réglables par leur
     bouton « Horaires » ; `video_ai_settings.plate_unknown_windows`). Colonne
     `kind` : `watch` pour une plaque suivie, `unknown` pour une inconnue. Une plaque qui a déjà une fiche (nom, véhicule ou
     suivi) n'est jamais inconnue. Une même plaque inconnue ne crée qu'une
     alerte par délai, et les plaques inconnues sont plafonnées par heure.
     Le plafond (12 par heure par défaut) et le délai (30 minutes par défaut)
     se règlent avec les plages horaires des inconnues
     (`video_ai_settings.plate_unknown_max_per_hour` et
     `plate_unknown_cooldown_minutes`). Les lectures et les alertes sont purgées
     après un délai réglable (30 jours par défaut,
     `video_ai_settings.plate_retention_days`) : la purge passe chaque heure, et
     un changement de délai demande d'abord le nombre de lignes à effacer.
     Un bandeau s'affiche en haut du module vidéo
     (« Plaque suivie vue : … »), et l'écran des plaques liste les passages
     pas encore vus, avec l'image et un bouton « Vu ». Le journal garde aussi
     la ligne `Alerte plaque …`.
- Routes : `GET /api/video/plates/:id/image`, `POST /api/video/plates/:id/vehicle`,
  `POST /api/video/plates/:id/label`, `POST /api/video/plates/:id/alert`,
  `GET /api/video/plate-marks/:plate`.

**Valeur** : la plus forte pour l'entreprise. Entrée et sortie de véhicules,
rapprochement avec les réservations et les affaires.

## Étape 5 — Recherche et alertes

- Recherche par plaque, par caméra et par heure, avec la photo.
- Alerte quand un véhicule attendu passe devant une caméra.
- Rapport journalier : passages, plaques inconnues, caméras muettes.
- Lien avec la surveillance de l'archive : une caméra qui n'écrit plus ne lit plus
  de plaque.

## Ordre et raisons

1. Zoom : déjà là, correction courte, gain immédiat.
2. Image 1080p à la demande : petite brique, aucun coût disque, utile aux étapes 3 et 4.
3. Détection automatique : rend la fonction utilisable sans opérateur.
4. Plaques : dépend de la définition, donc après l'étape 2.
5. Recherche et alertes : ne sert à rien avant d'avoir des plaques fiables.
