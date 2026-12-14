# LocMat — Accès REST en lecture seule

> Version : 1.0.0 — Date : 2026-12-14
> Statut : 🔒 Bloqué — droits et identifiant à obtenir de l'éditeur LocMat
> Script d'essai : `scripts/locmat-read-test.mjs`

## 1. But

Ce document note ce qui est **vérifié** sur l'accès REST de LocMat depuis eM@g.
Il évite de refaire les mêmes essais. La règle de base ne change pas : **lecture
seulement**, aucune écriture dans LocMat.

Contexte : LocMat est en 4D 20.10.0, sur `SRV-LOCMAT.local`. Ports ouverts :
8080 (REST), 19812 (SQL).

## 2. Connexion : mode forceLogin

La base est en mode `forceLogin` : `roles.json` contient `"forceLogin": true`.

| Route | Résultat |
|-------|----------|
| `POST /rest/$catalog/authentify`, corps `["identifiant", "mot de passe"]` | ✅ **Bonne route** |
| `POST /rest/$directory/login`, en-têtes `username` / `password` | ❌ Répond 200 et un cookie, mais la session reste **invitée** |

`/rest/$directory/login` ne convient pas. Il donne un cookie `4DSID_Locmat`,
puis chaque lecture de données renvoie 401. Ne pas l'utiliser.

Les requêtes descriptives restent lisibles en invité : `/rest/$catalog` et
`/rest/$catalog/$all` (102 classes de données, champs et types).

### Forme du corps

La fonction `authentify` reçoit **deux textes**. Un corps JSON avec un objet
donne l'erreur 54 « Il manque une expression alphanumérique ».

```
POST /rest/$catalog/authentify
Content-Type: application/json
["identifiant", "mot de passe"]
```

## 3. Droits : le rôle existe déjà

`roles.json`, dans la base compilée (`Project/Sources/roles.json` du `.4DZ`) :

- Rôle **« Lecture REST »** → privilège `LectureSeule`.
- Permission `read` sur `ds` (tout le modèle) = `LectureSeule`.
- Le rôle suffit. Aucune permission à ajouter.

Autre rôle qui donne la lecture : **« Le Portail »** (privilège `Connecte`, qui
inclut `LectureSeule`).

L'attribution se fait dans `ds.authentify`, après la vérification du mot de
passe :

```4d
Session.setPrivileges(New object("roles"; "Lecture REST"))
```

Cette fonction est **dans la base compilée**. Seul l'éditeur LocMat peut la
modifier, puis recompiler et redémarrer. Aucun écran de réglage de LocMat ne
permet de donner ce droit.

Le fichier des utilisateurs 4D est
`Locmat Server.app/Contents/Server Database/Settings/Directory.json`. Il liste
`designer`, `administrator`, `Utilisateur`, `Ecran Auto`, `SQL`. Aucun rôle REST
n'y figure : les rôles ne s'écrivent pas dans ce fichier.

## 4. Nom affiché ≠ identifiant

Le nom affiché dans LocMat n'est pas l'identifiant de connexion.

- Essai avec « Matthieu ALEX » : `{"result":"Identifiant incorrect"}`.
- Il faut demander l'identifiant exact attendu par `authentify`.

Un identifiant refusé revient en **HTTP 200** avec un message dans `result`.
Ce n'est pas une erreur HTTP : le script doit lire le corps.

## 5. Message d'erreur à connaître

```
HTTP 401 {"__ERROR":[{"message":"Vous ne pouvez pas exécuter cette requête en tant qu'invité.","errCode":1651}]}
```

Cette erreur 1651 veut dire : la session n'a **aucun privilège**. Ce n'est pas
un problème de route, ni de cookie. C'est le rôle qui manque.

## 6. Voie SQL : fermée sur macOS

- Le port 19812 écoute.
- Depuis 4D v19, 4D ne fournit plus de **pilote ODBC pour macOS** (Windows
  seulement). LocMat est en 4D 20.10.0 : pas de pilote, donc pas d'accès SQL.
- L'API REST n'a pas d'entrée SQL. La lecture passe par `$filter` et `$query`.

## 7. Vérifier l'accès

### Mot de passe : fichier, pas la ligne de commande

Ne mettez **jamais** le mot de passe dans la commande. Sinon il reste dans
l'historique du shell et dans la liste des processus (`ps`).

Méthode conseillée : un fichier lisible par le seul compte qui lance le script.

```bash
printf '%s' '<mot de passe>' > ~/.locmat-rest.pw
chmod 600 ~/.locmat-rest.pw
```

```bash
# Sur le serveur, depuis /Users/ladmin/eM@g
LOCMAT_REST_URL=http://127.0.0.1:8080 \
LOCMAT_REST_USER=<identifiant> \
LOCMAT_REST_PASSWORD_FILE=~/.locmat-rest.pw \
node scripts/locmat-read-test.mjs
```

Le script lit le fichier et retire le saut de ligne final. Si le fichier est
lisible par d'autres comptes, le script affiche un avertissement.

Autre méthode : une variable d'environnement **déjà exportée**, saisie sans écho.

```bash
read -rs LOCMAT_REST_PASSWORD && export LOCMAT_REST_PASSWORD
node scripts/locmat-read-test.mjs
```

Ordre de lecture : `LOCMAT_REST_PASSWORD_FILE` d'abord, puis
`LOCMAT_REST_PASSWORD`. Aucune des deux valeurs n'est affichée. Un fichier
absent arrête le script avec « Fichier de mot de passe illisible ».

Attendu quand tout est en place : `Affaires`, `Articles`, `Vehicules`,
`Interventions` en **HTTP 200**, code de sortie 0.

Le script n'écrit rien. Ses seuls POST sont la connexion
(`$catalog/authentify`) et la déconnexion (`$directory/logout`).

## 8. Historique des essais

| Date | Essai | Résultat |
|------|-------|----------|
| 2026-12-12 | `$directory/login` avec `alex` | 200, puis 401 sur les 4 classes |
| 2026-12-14 | Identifiant « Matthieu ALEX » | `{"result":"Identifiant incorrect"}` |

## 9. Ce qu'il reste à faire

1. Obtenir l'**identifiant de connexion** exact et le mot de passe.
2. Faire attribuer le rôle « Lecture REST » à ce compte dans `ds.authentify`
   (éditeur LocMat), puis recompiler et redémarrer.
3. Relancer le script. Il doit rendre le code 0.
