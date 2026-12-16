# Mobile Navigation

Navigation du module mobile eM@g : grille de tuiles sur l'Accueil et barre de header (retour, accueil, messagerie, avatar).

## Architecture

```
MobileApp
├── MobileHeader       (titre + back/home/messagerie/avatar)
└── <main>             (écrans, route via useMobileRouter)
```

Le routing reste **basé sur le hash** (`#/mobile/<screen>`) via [`useMobileRouter`](../../hooks/useMobileRouter.js) — pas de migration vers React Router pour préserver les QR codes existants (`#/mobile/equipment/EMAG-XXX`) et éviter d'imposer un fallback SPA serveur supplémentaire.

> Depuis Sprint C, la table de routes mobile (`MOBILE_ROUTES`, `MOBILE_TAB_SCREENS`, `MOBILE_BACK_TARGET`, `MOBILE_QR_PATTERN`, `MOBILE_ACTIVE_TAB_KEY`) est centralisée dans [`apps/web/src/router/routes.config.js`](../../router/routes.config.js). Toute nouvelle route mobile doit y être déclarée — `useMobileRouter` ne fait que la consommer.

## Accès aux écrans

- L'**Accueil** (`MobileHome`) affiche la grille des tuiles : Véhicules, Affaires, Tâches,
  Suivi, Personnel, Équipements, Plan, Sonos, Magtools, plus SAV, Commandes, Caméras,
  Photo furtive et TetriMag selon les droits du compte.
- Le **header** (`MobileHeader`) porte le retour, l'accueil, la messagerie et l'avatar.
  L'avatar ouvre le `BottomSheet` utilisateur (thème, palette, notifications, déconnexion,
  bascule desktop) géré par `showUserMenu` dans `MobileApp`.
- Les autres écrans s'ouvrent par la grille de l'Accueil ou par un lien hash direct.

## Écrans administrateur

Deux tuiles de l'Accueil sont visibles seulement pour un administrateur :

| Tuile         | Écran    | Composant           | Contenu                                    |
| ------------- | -------- | ------------------- | ------------------------------------------ |
| Caméras    | `video`  | `MobileVideo`       | Directs WebRTC et enregistrements du jour  |
| Photo furtive | `sneaky` | `MobileSneakyPhoto` | Envoi, statut et retrait de la photo furtive |

Les deux écrans sont refusés aux autres comptes par l'API. Les routes sont
déclarées dans `MOBILE_ROUTES` (`/mobile/video`, `/mobile/sneaky`).


## Persistance

- L'URL hash (`#/mobile/<screen>`) survit au refresh nativement.
- En complément, le dernier onglet principal visité est sauvegardé dans `localStorage` sous la clé `mobileActiveTab`.
- Au démarrage : si l'URL est `#/mobile` (racine) **et** qu'un onglet est mémorisé, on restaure cet onglet. Sinon l'URL gagne (cas d'un deep-link / QR code).

## Navigation interne

- `navigate(screen)` (push hash) → bouton "back" navigateur fonctionne.
- `goBack()` (replace hash) → utilise `BACK_TARGET` pour revenir au parent logique de l'écran courant. Le bouton "Accueil" du header force `navigate('home')`.
- Le swipe-back tactile (`useSwipeBack`) appelle `goBack`.

## TV client

Aucun impact : le module mobile n'est monté que dans `MobileApp`, mont uniquement quand `detectMobile()` retourne true dans `App.jsx`. Le `apps/tv-client/` reste totalement indépendant.
