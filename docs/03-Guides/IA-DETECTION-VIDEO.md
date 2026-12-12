# 🤖 Détection locale (IA) — Module Vidéo

> Détecter les personnes dans les enregistrements, sur le serveur, sans service en ligne.

---

## Ce que fait le service

- Un modèle YOLOX-s (licence Apache-2.0) tourne sur le serveur avec ONNX Runtime.
- Les images sont extraites des segments archivés par ffmpeg.
- Chaque personne reçoit un numéro de suivi tant qu'elle reste visible.
- Aucune image ne quitte le réseau : pas de compte, pas de quota, pas de cloud.

Fichiers :

| Fichier | Rôle |
| --- | --- |
| `apps/api/videoAiService.js` | lecture des images, détection, suivi, vignettes, zoom, export |
| `apps/api/models/yolox_s.onnx` | poids du modèle (34 Mo, non versionné) |
| `scripts/fetch-video-ai-model.mjs` | téléchargement du modèle |
| `apps/api/videoRoutes.js` | routes REST |
| `apps/api/migrations/video-v1.js` | tables `video_detections` et `video_ai_jobs` |

Réglages par variables d'environnement :

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `VIDEO_AI_MODEL` | `apps/api/models/yolox_s.onnx` | chemin du modèle |
| `VIDEO_AI_DIR` | `archive/detections` | dossier des vignettes |
| `VIDEO_AI_SCORE` | `0.35` | seuil de confiance |
| `VIDEO_AI_MODEL_URL` | dépôt officiel | autre source du modèle (miroir local) |

## Installation sur un serveur neuf

Les dépendances sont dans `apps/api/package.json` : ONNX Runtime et ffmpeg.

```bash
npm install                 # installe les dépendances, puis récupère le modèle
npm run ai:model            # ou seulement le modèle, à la demande
npm run ai:model -- --force # retélécharge même si le fichier est là
```

Le modèle vient de la version YOLOX officielle (Apache-2.0). Le script vérifie
son empreinte SHA-256 : un fichier incomplet est refusé et supprimé.

Le fichier de modèle n'est pas versionné. Sans lui, les routes d'analyse
répondent une erreur qui rappelle la commande `npm run ai:model`.

## Routes

Toutes les routes demandent un jeton et le rôle administrateur.

| Méthode | Route | Rôle |
| --- | --- | --- |
| `POST` | `/api/video/cameras/:id/analyze` | lance une analyse en fond (202) |
| `GET` | `/api/video/cameras/:id/analyze/:jobId` | état de l'analyse |
| `GET` | `/api/video/cameras/:id/detections?date=AAAA-MM-JJ` | liste les détections du jour |
| `GET` | `/api/video/detections/:id/thumbnail` | vignette de la personne |
| `GET` | `/api/video/detections/:id/zoom?scale=1..6` | recadrage agrandi |
| `GET` | `/api/video/detections/:id/clip?seconds=2..120` | séquence MP4 autour de la détection |
| `POST` | `/api/video/ai/detect` | détection sur une image fournie |

### Analyse d'un enregistrement

```http
POST /api/video/cameras/15/analyze
Content-Type: application/json

{ "start": "2026-12-11T18:06:00+01:00", "duration": 120 }
```

Réponse (202) : `{ "success": true, "job": { "id": "15-...", "status": "en_cours",
"frames": 0, "persons": 0 } }`.

L'analyse tourne en fond : la requête rend la main tout de suite. Le web lit
l'état jusqu'à la fin.

```http
GET /api/video/cameras/15/analyze/15-1765470000000
```

Réponse : `{ "success": true, "job": { "status": "termine", "frames": 640,
"persons": 1 } }`.

Les états sont `en_cours`, `termine` et `echec`. L'état est rangé dans la
table `video_ai_jobs` : un redémarrage de l'API ne le perd pas.

Une analyse en cours au moment d'un redémarrage **reprend seule** au
démarrage suivant : la tâche relit le fichier archivé et repart de zéro image.
Ses détections sont réécrites par la clé naturelle, donc rien ne double. Une
tâche qui échoue vraiment passe en `echec` avec son message d'erreur et n'est
pas relancée. Une tâche terminée reste lisible une journée.

Une deuxième analyse sur la même caméra est refusée (409) tant que la première
tourne.

L'analyse prend environ 0,2 s par image : deux minutes pour un segment de dix
minutes.

### Détection sur une image (autres modules)

```http
POST /api/video/ai/detect
Content-Type: application/json

{ "image": "data:image/jpeg;base64,..." }
```

Réponse : `{ "success": true, "detections": [{ "label": "person", "score": 0.89, "bbox": [x, y, w, h] }] }`.

Les coordonnées sont dans une image 640 × 640, avec bandes noires si le format
d'origine n'est pas carré. Taille maximale : 8 Mo.

## Utilisation depuis le web

```js
import api from '@/utils/api';

// Analyse d'un segment archivé, puis suivi de l'état
const job = await api.analyzeRecording(cameraId, segment.start, 120);
const etat = await api.getAnalysisJob(cameraId, job.id);

// Liste des personnes trouvées
const { detections } = await api.getVideoDetections(cameraId, '2026-12-11');

// Image agrandie et séquence exportable
const image = api.getDetectionZoomUrl(detections[0].id, 4);
const clip = api.getDetectionClipUrl(detections[0].id, 10);

// Détection sur une photo, pour un autre module
const result = await api.detectPersonsInImage(dataUrl);
```

## Rétention des vignettes

Les vignettes et leurs détections sont purgées après **14 jours**
(`DETECTION_RETENTION_DAYS`). La purge tourne au démarrage de l'API, puis
toutes les 6 heures. Elle supprime aussi les lignes `video_detections` de la
même période, pour éviter des vignettes sans image.

## Ré-analyse d'un segment

Une détection est une personne, à un instant, dans un fichier. Sa clé est la
caméra, le **nom** du fichier (`segment_file`, sans dossier), l'heure de
détection arrondie à la seconde et la boîte (arrondie au millième). Un index
unique en base refuse un doublon.

Conséquences :

- deux analyses du même fichier écrivent la même ligne, même si leur décalage
  de départ diffère, et même si l'archive a changé de dossier ;
- deux personnes dans la même image restent deux lignes : leurs boîtes sont
  différentes ;
- deux passages à des heures différentes restent deux lignes ;
- les détections du fichier situées hors de la fenêtre analysée ne sont pas
  effacées : une analyse qui rate une personne ne supprime plus l'ancienne
  ligne, et la purge de 14 jours fait le ménage.

Les lignes écrites avant la colonne `segment_file` n'ont pas de clé propre.
Une ré-analyse les efface quand leur heure de détection tombe dans la fenêtre
analysée (départ + durée).

## Zones de détection

Une caméra peut limiter l'analyse à une ou plusieurs zones. Une détection
n'est gardée que si le centre de sa boîte tombe dans une zone active.

- Table `video_zones` : `camera_id`, `name`, `x`, `y`, `w`, `h`, `enabled`.
- Coordonnées en **0..1** sur le carré 640 × 640 envoyé au modèle. La boîte
  d'une détection est dans cet espace : la comparaison est directe, sans
  conversion.
- Huit zones au plus par caméra.
- Sans zone active, tout est gardé : le comportement d'origine ne change pas.
- Le filtre s'applique à l'écriture. Les détections déjà en base ne bougent
  pas.
- `GET /api/video/cameras/:id/zones` lit la liste.
- `PUT /api/video/cameras/:id/zones` remplace la liste (`{ "zones": [] }`
  l'efface).
- Supprimer une caméra supprime ses zones et ses détections en même temps.
  Ses fichiers partent aussi du disque : vignettes de `archive/detections`
  et segments de `archive/<prefix>cam-<id>-sub`, plus l'ancien dossier
  `cam-<id>-sub`. Les chemins d'enregistrement sont retirés de MediaMTX avant,
  sinon les dossiers reviennent.

Le dessin se fait dans la fiche de la caméra (Paramètres → Caméras vidéo).
On trace un rectangle sur l'image, on nomme la zone, puis on l'enregistre.
Une zone tracée mais non enregistrée déclenche une alerte si l'on ferme la
fiche.

## Limites connues

- Seules les personnes sont détectées (classe `person` du modèle).
- L'analyse d'une minute prend une douzaine de secondes : elle reste manuelle.
- Le sous-flux (352 × 288) donne des personnes petites : le seuil de 0,35 évite
  les fausses détections, mais une personne très éloignée peut être manquée.
- Les plaques d'immatriculation ne sont pas encore lues : il faut un modèle
  dédié (détection + OCR), non installé sur ce serveur.
- L'analyse se fait sur l'archive du serveur, pas directement sur le NVR.
