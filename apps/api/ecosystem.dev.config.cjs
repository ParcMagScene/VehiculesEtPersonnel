// ═══════════════════════════════════════════════════════════════
// ecosystem.dev.config.cjs — API DEV sous pm2
// La PROD utilise ecosystem.config.cjs (NODE_ENV=production, COOKIE_SECURE=true).
// Ici : meme surveillance, mais .env.development et port 3003.
//   pm2 start apps/api/ecosystem.dev.config.cjs
// ═══════════════════════════════════════════════════════════════
const path = require('path');

module.exports = {
  apps: [
    {
      name: "vehicules-backend-dev",
      script: "server.js",
      args: ["--dev"],
      // Chemin absolu : pm2 resout "cwd" depuis le dossier d appel, pas depuis ce fichier.
      cwd: path.resolve(__dirname),
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      kill_timeout: 5000,
      wait_ready: false,
      env: {
        NODE_ENV: "development",
        COOKIE_SECURE: "true",
        HSTS_ENABLED: "false",
      },
      error_file: "./logs/backend-dev-error.log",
      out_file: "./logs/backend-dev-out.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      shutdown_with_message: true,
    },
  ],
};
