import type { NextConfig } from 'next';

// Empty by default so local dev/start serves from the root (http://localhost:3100/).
// Production sets NEXT_PUBLIC_WOPAY_BASE_PATH=/wopay before `next build`
// (see .github/workflows/deploy.yml).
const basePath = (process.env.NEXT_PUBLIC_WOPAY_BASE_PATH ?? '').replace(/\/+$/, '');

const nextConfig: NextConfig = {
  ...(basePath && basePath !== '/' ? { basePath } : {}),
  experimental: {
    serverActions: { bodySizeLimit: '3mb' }
  }
};

export default nextConfig;
