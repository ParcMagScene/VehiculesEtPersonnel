/**
 * eM@g — Enregistrement Service Worker [PERF Phase 4.K]
 *
 * Remplace l'ancien sw-cleanup.js. Enregistre /sw.js, recheck les updates
 * au focus de l'onglet, et déclenche un reload contrôlé quand un nouveau SW
 * a pris le contrôle (évite de servir un HTML neuf avec d'anciens chunks).
 *
 * Kill switch : si on veut désactiver le SW sans redéployer, taper dans la
 * console : `navigator.serviceWorker.getRegistrations().then(rs=>rs.forEach(r=>r.unregister()))`
 * puis recharger.
 */
(function () {
  if (!('serviceWorker' in navigator)) return;

  var reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });

  // ─── Récupération après un déploiement (chunk périmé) ───────────────────
  // Un ancien index.html ou un cache SW périmé peut demander un fichier JS
  // supprimé par le nouveau build : la page reste alors figée (logo seul).
  // On vide les caches emag-* et on recharge, au maximum une fois par minute.
  function reloadAfterStaleChunk() {
    var KEY = 'emag-stale-chunk-reload';
    var last = 0;
    try {
      last = Number(sessionStorage.getItem(KEY) || 0);
    } catch (_e) {
      last = 0;
    }
    if (Date.now() - last < 60000) return;
    try {
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch (_e) {
      /* noop */
    }
    var purge =
      window.caches && caches.keys
        ? caches
            .keys()
            .then(function (keys) {
              return Promise.all(
                keys
                  .filter(function (k) {
                    return k.indexOf('emag-') === 0;
                  })
                  .map(function (k) {
                    return caches.delete(k);
                  })
              );
            })
            .catch(function () {})
        : Promise.resolve();
    purge.then(function () {
      window.location.reload();
    });
  }

  var STALE_CHUNK_RE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;
  window.addEventListener(
    'error',
    function (e) {
      if (STALE_CHUNK_RE.test((e && e.message) || '')) reloadAfterStaleChunk();
    },
    true
  );
  window.addEventListener('unhandledrejection', function (e) {
    var reason = e && e.reason;
    if (STALE_CHUNK_RE.test((reason && reason.message) || '')) reloadAfterStaleChunk();
  });

  function notifyUpdate() {
    try {
      window.dispatchEvent(new CustomEvent('emag-sw-update-available'));
    } catch (_) {
      /* noop */
    }
  }

  // Hors racine (DEV servi sous /dev/) : pas de service worker. Il
  // prendrait la portée de tout le site et servirait le cache de la PROD.
  var swSrc = document.currentScript && document.currentScript.src;
  if (swSrc && swSrc.indexOf('/sw-register.js') !== swSrc.length - '/sw-register.js'.length) {
    return;
  }

  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then(function (reg) {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') {
            reg.update().catch(function () {});
          }
        });
        if (reg.waiting) {
          // Un nouveau SW attend déjà : on prévient l'UI et on lance skipWaiting.
          notifyUpdate();
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', function () {
          var sw = reg.installing;
          if (!sw) return;
          sw.addEventListener('statechange', function () {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) {
              notifyUpdate();
              sw.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(function (err) {
        // eslint-disable-next-line no-console
        console.warn('[sw-register] échec enregistrement', err && err.message);
      });
  });
})();
