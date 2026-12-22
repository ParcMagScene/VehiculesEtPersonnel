import react from '@vitejs/plugin-react'
import { existsSync } from 'fs'
import { join } from 'path'
import { defineConfig } from 'vite'

// Ports DEV surchargeables par la console d'administration (Configuration →
// Ports) ; valeurs historiques si les variables ne sont pas fournies.
const DEV_API_PORT = Number(process.env.EMAG_DEV_API_PORT) || 3003
const DEV_WEB_PORT = Number(process.env.EMAG_DEV_WEB_PORT) || 5174

/**
 * Erreur du proxy `/api` → réponse explicite.
 *
 * Par défaut, quand l'API est injoignable (redémarrage pm2, coupure), le proxy
 * du front renvoie un 500 « Internal Server Error » : le client TV et le front
 * lisent alors une panne de la route appelée (le kiosque affichait
 * `Erreur Sonos: HTTP 500` à chaque redéploiement) alors que l'API n'a jamais
 * répondu. On répond 503 (ou 502 si l'upstream a répondu de travers) avec un
 * corps JSON court.
 */
function onProxyError(error, _req, res) {
  const unavailable = ['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENOTFOUND', 'ETIMEDOUT'].includes(
    error?.code
  )
  if (!res || res.headersSent || res.writableEnded) return
  res.writeHead(unavailable ? 503 : 502, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(
    JSON.stringify({
      error: 'API indisponible',
      code: 'API_UNAVAILABLE',
      detail: error?.code || 'proxy'
    })
  )
}

/** Ajoute la gestion d'erreur ci-dessus à une entrée de proxy. */
function withProxyErrors(options) {
  return {
    ...options,
    configure: (proxy) => proxy.on('error', onProxyError)
  }
}

// Plugin : redirection auto quand le navigateur demande un asset périmé (ancien hash)
function staleAssetReload() {
  const distAssets = join(import.meta.dirname, 'dist', 'assets');
  return {
    name: 'stale-asset-reload',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        // Uniquement pour les fichiers /assets/ avec hash (ex: PlanningPanel-DYyH5a4J.js)
        if (req.url?.startsWith('/assets/') && /-[a-zA-Z0-9_]{6,}\.(js|css)$/.test(req.url)) {
          const filePath = join(distAssets, req.url.replace('/assets/', ''));
          if (!existsSync(filePath)) {
            if (req.url.endsWith('.js')) {
              // Forcer un rechargement complet de la page pour obtenir le nouveau index.html
              res.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' });
              res.end('window.location.reload();');
            } else {
              res.writeHead(404, { 'Content-Type': 'text/plain' });
              res.end('Asset outdated');
            }
            return;
          }
        }
        next();
      });
    },
  }
}

// Plugin : headers de cache intelligents (HTML = no-cache, assets hashés = immutable)
function smartCacheHeaders() {
  // Photo versionnée : même règle côté serveur de dev (Vite sert /Photos/).
  const versionedPhoto = (url) => /\/Photos\/[^?]*[?&]v=[^&]+/.test(url || '');
  const forceLongCache = (res) => {
    const origSetHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) => {
      if (String(name).toLowerCase() === 'cache-control') {
        return origSetHeader(name, 'public, max-age=31536000, immutable');
      }
      return origSetHeader(name, value);
    };
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  };
  return {
    name: 'smart-cache-headers',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!versionedPhoto(req.url)) return next();
        forceLongCache(res);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url || '';
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = (name, value) => {
          if (name.toLowerCase() === 'cache-control') {
            // Assets avec hash → cache longue durée (le hash change à chaque build)
            if (url.startsWith('/assets/') && /-[a-zA-Z0-9_]{6,}\.(js|css|woff2?|ttf|svg|png|jpg|webp)$/.test(url)) {
              return origSetHeader(name, 'public, max-age=31536000, immutable');
            }
            // Photo versionnée (?v=…) → cache long : l'URL change avec le fichier
            if (/\/Photos\/[^?]*[?&]v=[^&]+/.test(url)) {
              return origSetHeader(name, 'public, max-age=31536000, immutable');
            }
            // HTML et autres → pas de cache
            return origSetHeader(name, 'no-cache, no-store, must-revalidate');
          }
          return origSetHeader(name, value);
        };
        next();
      });
    },
  }
}

export default defineConfig(({ mode }) => ({
    // Cache de préoptimisation dans le node_modules racine du monorepo :
    // apps/web/node_modules/.vite peut appartenir à un autre utilisateur,
    // ce qui provoquait des 504 sur les dépendances découvertes à chaud.
    cacheDir: join(import.meta.dirname, '../../node_modules/.vite'),
    // DEV servi sous /dev/ : l'apercu mobile passe par le port 443 du nom
    // du serveur, sans numero de port. Le build PROD reste a la racine.
    base: mode === 'development' ? '/dev/' : '/',
  plugins: [react(), staleAssetReload(), smartCacheHeaders()],
  // Le dossier public est à la racine du monorepo
  publicDir: '../../public',
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.js',
    css: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/test/**', 'src/**/*.test.*', 'src/**/*.stories.*'],
    },
  },
  build: {
    // Supprimer console.log et debugger en production
    minify: 'terser',
    terserOptions: {
      compress: {
        passes: 2,
      },
      format: {
        comments: false,
      },
    },
    target: 'es2022',
    chunkSizeWarningLimit: 600,
    // Source maps pour le debugging production
    sourcemap: false, // [AUDIT FIX] Désactivé en production pour ne pas exposer le code source
    rollupOptions: {
      output: {
        manualChunks: {
          // Isoler les grosses librairies dans des chunks séparés
          'vendor-react': ['react', 'react-dom'],
          'vendor-pdf': ['pdfjs-dist'],
          'vendor-dates': ['date-fns'],
          'vendor-icons': ['lucide-react'],
          'vendor-qr': ['qrcode.react'],
        },
      },
    },
  },
  esbuild: {
    // [PHASE 5] Conditionné par le mode Vite (pas process.env.NODE_ENV)
    // vite build → mode='production', vite dev → mode='development'
    drop: mode === 'production' ? ['debugger'] : [],
    pure: mode === 'production' ? ['console.log', 'console.debug', 'console.info'] : [],
  },
  server: {
    // MODE DEV — proxy vers le backend DEV (port configurable)
    // Ecoute locale uniquement : acces LAN via Caddy DEV (8443) ou Tailscale.
    host: '127.0.0.1',
    port: DEV_WEB_PORT,
    open: true,
    allowedHosts: true,
    proxy: {
      // Le front vit sous /dev/ : une seule forme d'URL à traiter.
      '/dev/api': withProxyErrors({
        target: `http://localhost:${DEV_API_PORT}`,
        changeOrigin: true,
        rewrite: (chemin) => chemin.replace(/^\/dev/, '')
      }),
      '/dev/tv-client': withProxyErrors({
        target: `http://localhost:${DEV_API_PORT}`,
        changeOrigin: true,
        rewrite: (chemin) => chemin.replace(/^\/dev/, '')
      })
    }
  },
  preview: {
    // MODE PROD — boucle locale uniquement : Caddy publie le même build en HTTPS
    // (443 et 4173). Une écoute sur 0.0.0.0 exposerait l'app en HTTP clair.
    host: '127.0.0.1',
    port: 4273,
    allowedHosts: true,
    headers: {
      'Pragma': 'no-cache',
      'Expires': '0',
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self' https://accounts.google.com https://maps.googleapis.com",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
        "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net data:",
        // Tuiles OSM + Carto (subdomaines a/b/c ET domaine racine)
        "img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://*.basemaps.cartocdn.com https://basemaps.cartocdn.com",
        // Nominatim (géocodage) + OSRM (routing)
        "connect-src 'self' https://*.googleapis.com https://accounts.google.com https://nominatim.openstreetmap.org https://router.project-osrm.org",
        "frame-src 'self' blob: https://accounts.google.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; '),
    },
    proxy: {
      '/api': withProxyErrors({
        target: 'https://localhost:3443',
        changeOrigin: true,
        secure: false
      }),
      // Photo furtive : le fichier est écrit par le backend dans public/display-sneaky,
      // il doit être servi par l'API et non par le build figé du front.
      '/display-sneaky': withProxyErrors({
        target: 'https://localhost:3443',
        changeOrigin: true,
        secure: false
      }),
      '/tv-client': withProxyErrors({
        target: 'https://localhost:3443',
        changeOrigin: true,
        secure: false
      })
    }
  },
  resolve: {
    alias: {
      '@': join(import.meta.dirname, 'src'),
      'pdfjs-dist/build/pdf.worker.min.mjs': 'pdfjs-dist/build/pdf.worker.mjs'
    }
  }
}))
