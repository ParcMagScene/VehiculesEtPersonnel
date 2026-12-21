# Règles de travail — eM@g

## Environnements : DEV par défaut, PROD sur demande explicite

- **Travailler, tester et redémarrer uniquement en DEV**, sauf demande explicite de l'utilisateur :
  - front : `npm run dev` — Vite sur le port **5174**, proxy `/api` → **3003**
  - API : `npm run dev:backend` — port **3003**, base `apps/api/vehicules-dev.db`
  - les deux : `npm run dev:start` (copie la base prod vers `vehicules-dev.db` si absente)
- **Ne jamais déployer en PROD sans instruction explicite.** La prod, c'est :
  - pm2 `vehicules-backend` (ports 3002 / 3443) et `vehicules` (`vite preview` 4273, exposé par Caddy sur 4173/443)
  - base `apps/api/vehicules.db`
  - `npm run deploy` = `scripts/safe-deploy.sh` : build + `inject-sw-version` + `pm2 restart` + smoke `/api/health`. À ne lancer que si l'utilisateur le demande.
- Sont également considérés comme de la prod : `pm2 restart` des process ci-dessus, toute écriture dans `apps/api/vehicules.db`, les fichiers système (`/etc`, `/boot`, firmware), et le Raspberry Pi **DashTV** (`admin@dashtv.local`, kiosk TV) — modifications uniquement sur demande.

- **Builds de vérification en DEV** : ne jamais lancer `npm run build` ni `npx vite build` depuis `dev` pendant que la PROD tourne, car ils écrivent dans `apps/web/dist`, le dossier servi par la PROD. Utiliser `npm run build:check` : il construit le front dans un dossier temporaire, supprimé ensuite. `apps/web/dist` ne change qu'avec `npm run deploy`, sur demande explicite.

- **QR codes hébergés** : `public/Logos/qr-emag-mobile.png` (`https://emag.duckdns.org/#/mobile`) et `public/Logos/qr-magtools.png` (`https://magtools.duckdns.org/`) sont imprimés. Ne jamais changer leur contenu. `npm run qr:access` refuse d'écraser un QR différent sans `--force` ; `--check` vérifie sans écrire.

## Git

- Commit uniquement sur demande, messages en **français**.
- Footer obligatoire :
  `🤖 Generated with Codebuff` puis `Co-Authored-By: Codebuff <noreply@codebuff.com>`.
- Scopes commitlint en **kebab-case**, sans accent, sans chiffre, sans virgule (ex. `video`, `display`, `tv-client`, `settings`, `stock`).
- Push uniquement sur demande explicite.
- Vérifications avant push : `npm run lint`, `npm run check:syntax`, tests web (`npm run test:web:fast`), `npm run docs:check` si la doc bouge (compteurs `docs/docs-index.json` / `docs/API-INDEX.md` à régénérer via `npm run docs:fix`).
