-- Donnees de test Display v2 pour l'environnement DEV.
--
-- Usage :
--   sqlite3 apps/api/vehicules-dev.db < scripts/seed-display-v2-dev.sql
--
-- Le script est idempotent : il n'ajoute une ligne que si elle manque.
-- Relance sans risque. Ne pas executer sur la base PROD.

BEGIN;

-- ── 1. Messages du bandeau de droite ────────────────────────────────
INSERT INTO display_messages (title, body, priority, is_active)
SELECT 'Bienvenue en DEV', 'Ecran v2 de test : donnees de demonstration.', 'normal', 1
WHERE NOT EXISTS (SELECT 1 FROM display_messages WHERE title = 'Bienvenue en DEV');

INSERT INTO display_messages (title, body, priority, is_active)
SELECT 'Livraison Le Chambon', 'Chargement a 14h, quai 2.', 'high', 1
WHERE NOT EXISTS (SELECT 1 FROM display_messages WHERE title = 'Livraison Le Chambon');

INSERT INTO display_messages (title, body, priority, is_active)
SELECT 'Test alarme', 'Message urgent : la banniere doit passer en rouge.', 'urgent', 1
WHERE NOT EXISTS (SELECT 1 FROM display_messages WHERE title = 'Test alarme');

-- ── 2. Playlist ─────────────────────────────────────────────────────
INSERT INTO display_playlists (name, description, transition, default_duration, is_active)
SELECT 'DEV - Playlist test', 'Playlist de demonstration pour la TV v2', 'fade', 10, 1
WHERE NOT EXISTS (SELECT 1 FROM display_playlists WHERE name = 'DEV - Playlist test');

-- ── 3. Items de la playlist (3 messages, durees differentes) ────────
INSERT INTO display_playlist_items (playlist_id, item_type, item_id, duration, sort_order, is_active)
SELECT p.id, 'message', m.id, 12, 1, 1
FROM display_playlists p, display_messages m
WHERE p.name = 'DEV - Playlist test'
  AND m.title = 'Bienvenue en DEV'
  AND NOT EXISTS (
    SELECT 1 FROM display_playlist_items i
    WHERE i.playlist_id = p.id AND i.item_type = 'message' AND i.item_id = m.id
  );

INSERT INTO display_playlist_items (playlist_id, item_type, item_id, duration, sort_order, is_active)
SELECT p.id, 'message', m.id, 10, 2, 1
FROM display_playlists p, display_messages m
WHERE p.name = 'DEV - Playlist test'
  AND m.title = 'Livraison Le Chambon'
  AND NOT EXISTS (
    SELECT 1 FROM display_playlist_items i
    WHERE i.playlist_id = p.id AND i.item_type = 'message' AND i.item_id = m.id
  );

INSERT INTO display_playlist_items (playlist_id, item_type, item_id, duration, sort_order, is_active)
SELECT p.id, 'message', m.id, 8, 3, 1
FROM display_playlists p, display_messages m
WHERE p.name = 'DEV - Playlist test'
  AND m.title = 'Test alarme'
  AND NOT EXISTS (
    SELECT 1 FROM display_playlist_items i
    WHERE i.playlist_id = p.id AND i.item_type = 'message' AND i.item_id = m.id
  );

-- ── 4. Ecran TV, relie a la playlist ────────────────────────────────
-- Le premier ecran cree en DEV prend l'id 1, valeur par defaut du
-- client v2 (index.html sans ?screen_id=).
INSERT INTO display_screens (name, location, resolution, orientation, status, playlist_id, config, last_heartbeat, token, is_active)
SELECT 'TV DEV v2', 'Atelier', '1920x1080', 'landscape', 'online',
       (SELECT id FROM display_playlists WHERE name = 'DEV - Playlist test'),
       '{"showClock":true}', datetime('now'), 'dev-tv-v2-test', 1
WHERE NOT EXISTS (SELECT 1 FROM display_screens WHERE name = 'TV DEV v2');

-- ── 5. Messages d'accueil ───────────────────────────────────────────
-- L'API v2 cherche le couple (jour abrege, creneau anglais) : 'lun' + 'morning'.
-- Les lignes deja presentes en DEV utilisent les noms francais ('lundi',
-- 'matin'), donc sans ces lignes le message d'accueil reste vide.
INSERT INTO display_welcome_messages (day, slot, message)
SELECT d.day, d.slot, d.message FROM (
  SELECT 'lun' AS day, 'morning' AS slot, 'Bon lundi !' AS message
  UNION ALL SELECT 'lun', 'afternoon', 'Bon apres-midi !'
  UNION ALL SELECT 'lun', 'evening', 'Bonne soiree !'
  UNION ALL SELECT 'mar', 'morning', 'Bon mardi !'
  UNION ALL SELECT 'mar', 'afternoon', 'Bon apres-midi !'
  UNION ALL SELECT 'mar', 'evening', 'Bonne soiree !'
  UNION ALL SELECT 'mer', 'morning', 'Bon mercredi !'
  UNION ALL SELECT 'mer', 'afternoon', 'Bon apres-midi !'
  UNION ALL SELECT 'mer', 'evening', 'Bonne soiree !'
  UNION ALL SELECT 'jeu', 'morning', 'Bon jeudi !'
  UNION ALL SELECT 'jeu', 'afternoon', 'Bon apres-midi !'
  UNION ALL SELECT 'jeu', 'evening', 'Bonne soiree !'
  UNION ALL SELECT 'ven', 'morning', 'Bon vendredi !'
  UNION ALL SELECT 'ven', 'afternoon', 'Bon apres-midi !'
  UNION ALL SELECT 'ven', 'evening', 'Bon week-end !'
) AS d
WHERE NOT EXISTS (
  SELECT 1 FROM display_welcome_messages w WHERE w.day = d.day AND w.slot = d.slot
);

COMMIT;

-- Controle apres execution.
SELECT 'ecran'    AS objet, id, name  AS valeur FROM display_screens
UNION ALL SELECT 'playlist', id, name FROM display_playlists
UNION ALL SELECT 'message',  id, title FROM display_messages
UNION ALL SELECT 'item',     id, item_type FROM display_playlist_items;
