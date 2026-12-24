module.exports = {
  apps: [
    {
      name: 'wopay-web',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3100',
      cwd: __dirname,
      env: {
        NODE_ENV: 'production'
      }
    },
    {
      name: 'wopay-worker',
      script: 'node_modules/.bin/tsx',
      args: '--env-file-if-exists=.env src/worker/index.ts',
      cwd: __dirname,
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
