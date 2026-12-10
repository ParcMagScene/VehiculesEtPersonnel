function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

function projectDir(config, target) {
  return target === 'local' ? config.localProjectDir : config.serverProjectDir
}

/**
 * Actions autorisées. Rien d'autre ne peut être exécuté depuis la console :
 * chaque entrée produit une commande fixe, dérivée uniquement de la config.
 */
export const ACTIONS = {
  'prod:start': { label: 'Démarrer PROD', timeoutMs: 60_000 },
  'prod:stop': { label: 'Arrêter PROD', timeoutMs: 30_000 },
  'prod:restart': { label: 'Redémarrer PROD', timeoutMs: 60_000 },
  'prod:deploy': { label: 'Déployer en PROD', timeoutMs: 600_000, confirm: true },
  'dev:start': { label: 'Démarrer DEV', timeoutMs: 90_000 },
  'dev:stop': { label: 'Arrêter DEV', timeoutMs: 30_000 },
  'dev:restart': { label: 'Redémarrer DEV', timeoutMs: 120_000 },
  'media:restart': { label: 'Redémarrer mediamtx', timeoutMs: 45_000 },
  // Sauvegarde cohérente de la base (`sqlite3 .backup`) puis copie vers ce
  // poste. Le détail est dans lib/backup.js ; rien n'est arrêté côté serveur.
  'db:backup': { label: 'Sauvegarder la base en local', timeoutMs: 900_000 },
}

export function isAction(action) {
  return Object.hasOwn(ACTIONS, action)
}

export function buildCommand(config, action, target) {
  const dir = `cd ${quote(projectDir(config, target))}`
  const { api, web, media, bin } = config.pm2
  const names = `${quote(api)} ${quote(web)}`

  switch (action) {
    case 'prod:start':
      return `${dir} && { ${bin} restart ${names} --update-env || ${bin} start apps/api/ecosystem.config.cjs; }`
    case 'prod:stop':
      return `${dir} && ${bin} stop ${names}`
    case 'prod:restart':
      return `${dir} && ${bin} restart ${names} --update-env`
    case 'prod:deploy':
      return `${dir} && npm run deploy`
    case 'media:restart':
      return `${dir} && ${bin} restart ${quote(media)} --update-env`
    case 'dev:start':
      // Détachement complet : sous-shell + stdin /dev/null + stdout/stderr vers
      // un fichier. Sans `</dev/null`, `ssh host '…'` garde le canal ouvert et
      // tue le process (ou le laisse en zombie) à la déconnexion — le DEV ne
      // survivait pas à fermeture du terminal depuis le Mac personnel.
      // Les ports viennent de la configuration de la console : le script et
      // Vite les lisent via EMAG_DEV_API_PORT / EMAG_DEV_WEB_PORT.
      return (
        `${dir} && mkdir -p logs && ` +
        `( nohup env EMAG_DEV_API_PORT=${config.ports.devApi} EMAG_DEV_WEB_PORT=${config.ports.devWeb} npm run dev:start ` +
        `</dev/null >logs/dev-console.log 2>&1 & echo "DEV lancé (pid $!, log logs/dev-console.log)" )`
      )
    case 'dev:stop': {
      // Deux pièges d'lsof : `lsof -ti tcp:A tcp:B` ne garde que A (B est lu
      // comme un nom de fichier) — il faut répéter `-ti` ; et `-i` matche aussi
      // les connexions *clientes* vers ce port (la console elle-même sonde
      // 3003/5174 et se tuait donc en même temps). D'où `-sTCP:LISTEN`.
      const selector = `tcp:${config.ports.devApi} -ti tcp:${config.ports.devWeb} -sTCP:LISTEN`
      return (
        `${dir} && ` +
        `for p in $(lsof -ti ${selector} 2>/dev/null); do kill "$p" 2>/dev/null; done; sleep 2; ` +
        `for p in $(lsof -ti ${selector} 2>/dev/null); do kill -9 "$p" 2>/dev/null; done; ` +
        `left=$(lsof -ti ${selector} 2>/dev/null | tr '\\n' ' '); ` +
        `if [ -n "$left" ]; then echo "⚠️ processus restants sur ${config.ports.devApi}/${config.ports.devWeb} : $left"; ` +
        `else echo "DEV arrêté (ports ${config.ports.devApi}/${config.ports.devWeb} libérés)"; fi`
      )
    }
    case 'dev:restart':
      return `${buildCommand(config, 'dev:stop', target)}; sleep 2; ${buildCommand(config, 'dev:start', target)}`
    case 'db:backup':
      // Traitée par lib/backup.js (snapshot + scp + contrôle) : voir server.js.
      return 'db:backup'
    default:
      throw new Error(`Action inconnue : ${action}`)
  }
}

/** Commandes de statut/lecture (non mutantes). */
export function buildStatusCommand(config) {
  return `${config.pm2.bin} jlist`
}

export function buildLogsCommand(config, target, which, lines) {
  const dir = `cd ${quote(projectDir(config, target))}`
  if (which === 'dev') {
    return `${dir} && tail -n ${lines} logs/dev-console.log 2>/dev/null || echo "(aucun log DEV : npm run dev:start n'a pas encore été lancé depuis la console)"`
  }
  return `${dir} && ${config.pm2.bin} logs ${quote(config.pm2.api)} ${quote(config.pm2.web)} --nostream --lines ${lines} --raw`
}
