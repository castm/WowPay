// The PM2 daemon on the server is shared with other projects (e.g. Travel).
// Deploys must only touch wopay-web / wopay-worker (`pm2 startOrReload ... --only`),
// never `pm2 kill`.
//
// Both processes read the same .env and the same SQLite database. The web
// process listens on 127.0.0.1:3100 only; Nginx is the sole public ingress
// (domain /wopay/ -> http://127.0.0.1:3100/wopay/...).
const path = require('path');

const APP_DIR = __dirname;
const LOG_DIR = path.join(APP_DIR, 'logs');

module.exports = {
  apps: [
    {
      name: 'wopay-web',
      script: path.join(APP_DIR, 'node_modules/next/dist/bin/next'),
      args: 'start -H 127.0.0.1 -p 3100',
      cwd: APP_DIR,
      interpreter: 'node',
      node_args: '--env-file-if-exists=.env',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      out_file: path.join(LOG_DIR, 'pm2-web-out.log'),
      error_file: path.join(LOG_DIR, 'pm2-web-err.log'),
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production',
        HOSTNAME: '127.0.0.1'
      }
    },
    {
      name: 'wopay-worker',
      script: path.join(APP_DIR, 'node_modules/tsx/dist/cli.mjs'),
      args: 'src/worker/index.ts',
      cwd: APP_DIR,
      interpreter: 'node',
      node_args: '--env-file-if-exists=.env',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '512M',
      kill_timeout: 10000,
      out_file: path.join(LOG_DIR, 'pm2-worker-out.log'),
      error_file: path.join(LOG_DIR, 'pm2-worker-err.log'),
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
