/**
 * moduleCache — cache mémoire partagé entre modules (audit P3, item 19).
 *
 * Problème visé : chaque retour sur un module déjà visité relançait tous ses
 * appels (Annuaire = 4 à 5 requêtes à chaque passage). Le cache mémoire de ce
 * fichier survit au démontage du panneau (il vit au niveau module ES), donc un
 * aller-retour réaffiche immédiatement les dernières données, sans attendre
 * le réseau.
 *
 * Revalidation en arrière-plan : servir du cache ne veut pas dire servir du
 * périmé. À chaque lecture servie depuis le cache, une requête de
 * rafraîchissement part en tâche de fond (une seule à la fois par clé) et les
 * abonnés de `subscribeModuleCache` reçoivent la version fraîche dès qu'elle
 * arrive — y compris un changement fait par un autre utilisateur. Le TTL ne
 * sert donc plus qu'à décider ce qui peut être peint sans attendre le réseau :
 * les données finissent toujours par être rafraîchies.
 *
 * Contrat :
 *   - mémoire seulement (pas d'IndexedDB) ; un reload repart à froid ;
 *   - partage des requêtes en vol (deux composants qui demandent la même clé
 *     en même temps ne déclenchent qu'un appel) ;
 *   - invalidation par préfixe de clé après une mutation (les clés sont
 *     conventionnellement préfixées par le module : `annuaire:…`) ;
 *   - une invalidation survenue pendant qu'une requête est en vol empêche
 *     cette requête de repeupler le cache et de notifier des données
 *     antérieures à la mutation (compteur de génération par clé).
 *
 * Pour la persistance hors ligne / inter-onglets, voir `utils/googleEventsCache.js`
 * (mémoire + IndexedDB) et les loaders dédiés (ex. `utils/affairesLoader.js`).
 */

/** TTL par défaut : 60 s, durée pendant laquelle une lecture est servie sans attendre. */
export const DEFAULT_MODULE_CACHE_TTL = 60_000;

/** @type {Map<string, { data: unknown, storedAt: number, ttl: number }>} */
const entries = new Map();
/** @type {Map<string, Promise<unknown>>} */
const inflight = new Map();
/** @type {Map<string, number>} */
const generations = new Map();
/** @type {Map<string, Set<(data: unknown, key: string) => void>>} */
const listeners = new Map();

function normalizeTtl(ttl) {
  return Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_MODULE_CACHE_TTL;
}

/** `pattern` est une clé exacte, ou un préfixe terminé par `:` (ex. `annuaire:`). */
function matchesPattern(pattern, key) {
  if (pattern === key) return true;
  return pattern.endsWith(':') && key.startsWith(pattern);
}

function notify(key, data) {
  if (listeners.size === 0) return;
  for (const [pattern, set] of listeners) {
    if (!matchesPattern(pattern, key)) continue;
    for (const listener of set) {
      try {
        listener(data, key);
      } catch {
        // Un abonné fautif ne doit pas casser la revalidation des autres.
      }
    }
  }
}

/**
 * S'abonne aux nouvelles valeurs d'une clé (ou d'un préfixe de clés).
 * Appelé aussi bien pour un premier chargement que pour une revalidation en
 * arrière-plan.
 * @param {string} keyPattern clé exacte ou préfixe terminé par `:`
 * @param {(data: unknown, key: string) => void} listener
 * @returns {() => void} désabonnement
 */
export function subscribeModuleCache(keyPattern, listener) {
  if (!keyPattern || typeof listener !== 'function') return () => {};
  let set = listeners.get(keyPattern);
  if (!set) {
    set = new Set();
    listeners.set(keyPattern, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && listeners.get(keyPattern) === set) listeners.delete(keyPattern);
  };
}

/**
 * Lit une entrée si elle est encore fraîche.
 * @param {string} key
 * @param {number} [ttl] TTL à appliquer (par défaut celui de l'écriture)
 * @returns {unknown|undefined} `undefined` si absent ou périmé
 */
export function readModuleCache(key, ttl) {
  const entry = entries.get(key);
  if (!entry) return undefined;
  const maxAge = normalizeTtl(ttl ?? entry.ttl);
  if (Date.now() - entry.storedAt > maxAge) {
    entries.delete(key);
    return undefined;
  }
  return entry.data;
}

/**
 * Écrit une entrée (sans notifier les abonnés).
 * @param {string} key
 * @param {unknown} data
 * @param {number} [ttl]
 * @returns {unknown} la donnée, pour enchaîner
 */
export function writeModuleCache(key, data, ttl = DEFAULT_MODULE_CACHE_TTL) {
  if (!key) return data;
  entries.set(key, { data, storedAt: Date.now(), ttl: normalizeTtl(ttl) });
  return data;
}

function startLoad(key, loader, ttl) {
  const generation = generations.get(key) || 0;
  const promise = Promise.resolve()
    .then(loader)
    .then((data) => {
      // Une invalidation survenue pendant le vol gagne : on ne cache pas et on
      // ne notifie pas des données antérieures à la mutation.
      if ((generations.get(key) || 0) === generation) {
        writeModuleCache(key, data, ttl);
        notify(key, data);
      }
      return data;
    })
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

/** Rafraîchissement silencieux : une seule requête à la fois par clé. */
function revalidateModuleResource(key, loader, ttl) {
  if (inflight.has(key)) return;
  startLoad(key, loader, ttl).catch(() => {
    // Échec réseau en arrière-plan : on garde la donnée du cache, sans erreur.
  });
}

/**
 * Charge une ressource en passant par le cache, puis revalide en arrière-plan.
 * @param {string} key
 * @param {() => Promise<unknown>} loader
 * @param {{ ttl?: number, force?: boolean, revalidate?: boolean }} [options]
 *   `force` ignore le cache (rafraîchissement explicite) ;
 *   `revalidate: false` sert le cache sans relancer de requête (utile pour un
 *   écran qui doit rester strictement hors réseau).
 */
export async function loadModuleResource(key, loader, options = {}) {
  const { ttl = DEFAULT_MODULE_CACHE_TTL, force = false, revalidate = true } = options;
  if (!key) return loader();

  if (!force) {
    const cached = readModuleCache(key, ttl);
    if (cached !== undefined) {
      // Peinture immédiate depuis le cache ; la fraîcheur arrive par
      // `subscribeModuleCache` dès que la requête de fond répond.
      if (revalidate) revalidateModuleResource(key, loader, ttl);
      return cached;
    }
    const pending = inflight.get(key);
    if (pending) return pending;
  }

  return startLoad(key, loader, ttl);
}

/**
 * Invalide les entrées d'un module (toutes les clés commençant par `prefix`).
 * @param {string} [prefix] préfixe, ex. `'annuaire:'` ; omis = tout vider
 */
export function invalidateModuleCache(prefix) {
  const matches = (key) => !prefix || key === prefix || key.startsWith(prefix);

  // Les clés en vol comptent aussi : leur réponse ne doit pas repeupler le cache.
  const keys = new Set([...entries.keys(), ...generations.keys(), ...inflight.keys()]);
  for (const key of keys) {
    if (!matches(key)) continue;
    entries.delete(key);
    generations.set(key, (generations.get(key) || 0) + 1);
  }

  if (!prefix) inflight.clear();
}

/** Vide entièrement le cache (logout, changement de compte…). */
export function clearModuleCache() {
  invalidateModuleCache();
  entries.clear();
}

/** Nombre d'entrées en cache (diagnostic / tests). */
export function getModuleCacheSize() {
  return entries.size;
}
